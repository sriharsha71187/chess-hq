"""Keeps every puzzle Nirvaan sees verified (the rules live in verify.py).

* New puzzles start unchecked (verify_status NULL) and are hidden until a real
  Stockfish has passed them. SHOWN / P_SHOWN are the SQL filters every query
  that serves puzzles uses.
* A background thread checks whatever is pending: new puzzles (the analysis
  worker and rival scouting kick it), puzzles checked by an older VERSION of
  the rules, and the Game detective's turning-point lines (cached in
  line_checks).
* No Stockfish -> nothing can be checked -> nothing new is shown. status()
  says so, so the parent dashboard can tell.

Academy drills are checked ahead of time instead: tools/verify_curriculum.py
writes app/learn/verified_drills.json, and app.learn serves only drills listed
there with a matching hash.
"""
from __future__ import annotations

import hashlib
import json
import re
import threading
import time
import traceback

import chess
import chess.engine

from .. import config, db, util
from . import strategies, verify

SHOWN = "verify_status IN ('ok','trimmed')"
P_SHOWN = "p.verify_status IN ('ok','trimmed')"
GAME_SOURCES = {"own_blunder", "missed_tactic", "repertoire", "rival_prep"}

# chip labels that make a claim about the answer, and what must be true
_CLAIMS_ATTACK = {"check_attack", "bishop_attack", "knight_attack"}


def current_tag() -> str:
    return f" v{verify.VERSION}"


# ------------------------------------------------------------------ labels

def truthful_themes(fen: str, result: verify.Result, themes: list[str]) -> list[str]:
    """Drop theme chips the verified line doesn't live up to ("Find the mate"
    without a mate, "Win material" without winning any, "A check wins" when
    the answer isn't a check, "Fork!" without a fork)."""
    board = chess.Board(fen)
    first = chess.Move.from_uci(result.solution[0])
    tags = set(strategies.classify(fen, result.solution))
    gain = verify.material_after(board, result.solution) - verify._material(board, board.turn)
    out = []
    for t in themes:
        if t == "missed_mate" and result.goal != "mate":
            continue
        if t == "missed_capture" and gain < 1:
            continue
        if t == "missed_check_tactic" and not board.gives_check(first):
            continue
        if t == "missed_fork" and "fork" not in tags:
            continue
        out.append(t)
    if result.goal == "mate" and "missed_mate" not in out and any(
            t.startswith("missed_") for t in themes):
        out.insert(0, "missed_mate")
    return out


def truthful_strategies(fen: str, result: verify.Result) -> list[str]:
    tags = strategies.classify(fen, result.solution)
    if result.goal != "mate" and (result.final_wp or 0) < 60:
        # "Bishop attack" / "Check attack" promise an attack that gets somewhere
        tags = [t for t in tags if t not in _CLAIMS_ATTACK]
    return tags


# ------------------------------------------------------------------ puzzles

def _played_move(p: dict) -> str | None:
    """The move he actually played in this position, if the puzzle says so."""
    if p["source"] in ("own_blunder", "missed_tactic") and p["game_id"] and p["ply"]:
        return db.scalar("SELECT uci FROM moves WHERE game_id=? AND ply=?",
                         (p["game_id"], p["ply"]))
    if p["source"] == "repertoire":
        m = re.search(r"usually play (\S+?)\.", p["explanation"] or "")
        if m:
            try:
                return chess.Board(p["fen"]).parse_san(m.group(1)).uci()
            except ValueError:
                return None
    return None


def verify_row(checker: verify.Checker, p: dict) -> verify.Result:
    original = json.loads(p["original_solution"] or p["solution"])
    result = checker.check(
        p["fen"], original,
        max_first=verify.MAX_FIRST if p["source"] in GAME_SOURCES else None,
        played=_played_move(p))
    fields = {
        "verify_status": result.status,
        "verify_note": result.note or None,
        "verified_with": checker.label,
        "steps": json.dumps(result.steps) if result.ok else None,
    }
    if result.ok:
        themes = json.loads(p["themes"] or "[]")
        fields.update(
            solution=json.dumps(result.solution),
            original_solution=json.dumps(original) if result.solution != original else None,
            themes=json.dumps(truthful_themes(p["fen"], result, themes)),
            strategies=json.dumps(truthful_strategies(p["fen"], result)))
    sets = ", ".join(f"{k}=?" for k in fields)
    with db.tx() as conn:
        conn.execute(f"UPDATE puzzles SET {sets} WHERE id=?", (*fields.values(), p["id"]))
    return result


def pending_count() -> int:
    return db.scalar(
        "SELECT COUNT(*) FROM puzzles WHERE verify_status IS NULL "
        "OR verified_with IS NULL OR verified_with NOT LIKE ?", (f"%{current_tag()}",)) or 0


def verify_pending(limit: int | None = None, stop: threading.Event | None = None) -> int:
    """Check every puzzle that is unchecked or was checked by older rules,
    newest first (those are the ones about to be served). Then the Game
    detective's lines. Returns how many puzzles were checked."""
    if not config.find_engine():
        _state["error"] = "Stockfish not found — new puzzles are paused until it is installed"
        return 0
    rows = db.rows(
        """SELECT * FROM puzzles WHERE verify_status IS NULL OR verified_with IS NULL
             OR verified_with NOT LIKE ?
           ORDER BY (verify_status IS NULL) DESC, created_at DESC LIMIT ?""",
        (f"%{current_tag()}", limit or -1))
    done = 0
    with verify.Checker() as checker:
        for p in rows:
            if stop is not None and stop.is_set():
                break
            try:
                verify_row(checker, p)
            except (chess.engine.EngineError, chess.engine.EngineTerminatedError,
                    TimeoutError, OSError):
                raise                        # engine trouble: leave it pending, retry later
            except Exception as e:           # a broken row must not stop the rest
                with db.tx() as conn:
                    conn.execute(
                        "UPDATE puzzles SET verify_status='rejected', verify_note=?, "
                        "verified_with=? WHERE id=?",
                        (f"check failed: {e}"[:300], checker.label, p["id"]))
            done += 1
            _state["checked"] += 1
        from ..coach import review
        for fen, solution, played in review.lines_to_check():
            if stop is not None and stop.is_set():
                break
            check_line(fen, solution, played=played, checker=checker)
    _state["error"] = None
    return done


# ------------------------------------------------------------------ lines checked on the fly

def _line_key(fen: str, solution: list[str], played: str | None) -> str:
    raw = f"{verify.VERSION}|{fen}|{' '.join(solution)}|{played or ''}"
    return hashlib.sha1(raw.encode()).hexdigest()


def cached_line(fen: str, solution: list[str], played: str | None = None) -> dict | None:
    r = db.row("SELECT result FROM line_checks WHERE key=?", (_line_key(fen, solution, played),))
    return json.loads(r["result"]) if r else None


def check_line(fen: str, solution: list[str], played: str | None = None,
               checker: verify.Checker | None = None) -> dict | None:
    """Verify (and cache) a line that isn't stored as a puzzle. None when
    there's no engine to check it with."""
    hit = cached_line(fen, solution, played)
    if hit is not None:
        return hit
    if checker is None:
        if not config.find_engine():
            return None
        with verify.Checker() as c:
            return check_line(fen, solution, played, c)
    result = checker.check(fen, solution, played=played).as_dict()
    with db.tx() as conn:
        conn.execute(
            "INSERT OR REPLACE INTO line_checks(key, result, checked_at) VALUES (?,?,?)",
            (_line_key(fen, solution, played), json.dumps(result), util.now_iso()))
    return result


# ------------------------------------------------------------------ background

_state = {"running": False, "checked": 0, "error": None, "started": False}
_kick = threading.Event()
_lock = threading.Lock()


def kick() -> None:
    """Something new to check (a game was analyzed, a rival scouted)."""
    _kick.set()


def start() -> None:
    with _lock:
        if _state["started"]:
            return
        _state["started"] = True
    threading.Thread(target=_loop, daemon=True, name="puzzle-verifier").start()


def _loop() -> None:
    time.sleep(3)
    while True:
        _kick.clear()
        try:
            _state["running"] = True
            verify_pending()
        except Exception as e:
            _state["error"] = f"verifier: {e}"
            traceback.print_exc()
        finally:
            _state["running"] = False
        _kick.wait(timeout=15 * 60)


def status() -> dict:
    counts = {r["s"]: r["n"] for r in db.rows(
        "SELECT COALESCE(verify_status, 'pending') AS s, COUNT(*) AS n FROM puzzles GROUP BY s")}
    return {
        "engine": bool(config.find_engine()),
        "running": _state["running"],
        "checked": counts.get("ok", 0) + counts.get("trimmed", 0) + counts.get("rejected", 0),
        "shown": counts.get("ok", 0) + counts.get("trimmed", 0),
        "shortened": counts.get("trimmed", 0),
        "removed": counts.get("rejected", 0),
        "pending": pending_count(),
        "error": _state["error"],
        "rules_version": verify.VERSION,
    }

"""Spaced-repetition scheduling (SM-2 lite) and daily-set assembly.

The daily set mixes due reviews with fresh puzzles, weighted toward the
motifs the insights engine currently flags as weaknesses — so practice
always points at what needs work (Woodpecker-style repetition included).
"""
from __future__ import annotations

import json
from datetime import datetime, timedelta, timezone

from .. import config, db, util
from .verified import P_SHOWN, SHOWN

AGAIN_MINUTES = 10
FIRST_INTERVALS = [1, 3]      # days after 1st and 2nd successful review


def record_attempt(puzzle_id: int, correct: bool, time_ms: int | None = None,
                   completed: bool | None = None) -> dict:
    """correct = clean first-try solve (drives spaced repetition).
    completed = the puzzle was finished at all (drives streaks / solved-today);
    defaults to `correct` for backwards compatibility."""
    if completed is None:
        completed = correct
    p = db.row("SELECT * FROM puzzles WHERE id=?", (puzzle_id,))
    if not p:
        raise ValueError("no such puzzle")
    now = datetime.now(timezone.utc)
    ease = p["ease"] or 2.5
    reps, lapses = p["reps"] or 0, p["lapses"] or 0
    interval = p["interval_days"] or 0

    if correct:
        reps += 1
        if reps <= len(FIRST_INTERVALS):
            interval = FIRST_INTERVALS[reps - 1]
        else:
            interval = max(1.0, interval * ease)
        ease = min(3.0, ease + 0.05)
        due = now + timedelta(days=interval)
        retired = 1 if reps >= 6 and lapses == 0 else 0
    else:
        lapses += 1
        reps = 0
        interval = 0
        ease = max(1.3, ease - 0.2)
        due = now + timedelta(minutes=AGAIN_MINUTES)
        retired = 0

    with db.tx() as conn:
        conn.execute(
            """UPDATE puzzles SET reps=?, lapses=?, interval_days=?, ease=?,
               due_at=?, retired=? WHERE id=?""",
            (reps, lapses, interval, ease,
             due.strftime("%Y-%m-%dT%H:%M:%SZ"), retired, puzzle_id))
        conn.execute(
            "INSERT INTO puzzle_attempts(puzzle_id, attempted_at, correct, time_ms, completed) "
            "VALUES (?,?,?,?,?)",
            (puzzle_id, util.now_iso(), 1 if correct else 0, time_ms,
             1 if completed else 0))
    return {"next_due": due.isoformat(), "interval_days": interval, "retired": retired}


def _weak_themes(limit: int = 4) -> list[str]:
    """Motifs ranked by how often they cost him points lately."""
    rows = db.rows(
        """SELECT m.motifs FROM moves m JOIN games g ON g.id = m.game_id
           WHERE m.mover='player' AND m.classification IN ('mistake','blunder')
           ORDER BY g.played_at DESC LIMIT 400""")
    counts: dict[str, int] = {}
    for r in rows:
        for t in json.loads(r["motifs"] or "[]"):
            counts[t] = counts.get(t, 0) + 1
    return [t for t, _ in sorted(counts.items(), key=lambda kv: -kv[1])[:limit]]


def daily_set(target: int | None = None, rival: str | None = None,
              theme: str | None = None) -> list[dict]:
    """Assemble today's puzzle set: due reviews first, then fresh, weakness-weighted."""
    target = target or config.get("puzzle_daily_target")
    now = util.now_iso()

    if rival:
        if theme:
            base = db.rows(
                f"""SELECT * FROM puzzles WHERE retired=0 AND rival=? AND themes LIKE ? AND {SHOWN}
                   ORDER BY due_at LIMIT ?""",
                (rival, f'%"{theme}"%', target))
        else:
            base = db.rows(
                f"SELECT * FROM puzzles WHERE retired=0 AND rival=? AND {SHOWN} ORDER BY due_at LIMIT ?",
                (rival, target))
        return _with_games([_public(p) for p in base])

    due = db.rows(
        f"""SELECT * FROM puzzles WHERE retired=0 AND rival IS NULL AND {SHOWN}
           AND due_at <= ? AND reps > 0 ORDER BY due_at LIMIT ?""",
        (now, target))
    chosen = list(due)

    if len(chosen) < target:
        weak = _weak_themes()
        fresh = db.rows(
            f"""SELECT * FROM puzzles WHERE retired=0 AND rival IS NULL AND reps=0 AND {SHOWN}
               AND due_at <= ? ORDER BY created_at DESC LIMIT 200""", (now,))
        # weakness-themed first, easiest first inside a theme
        def rank(p):
            themes = json.loads(p["themes"] or "[]")
            theme_hit = min((weak.index(t) for t in themes if t in weak), default=99)
            return (theme_hit, p["difficulty"] or 3)
        fresh.sort(key=rank)
        seen = {p["id"] for p in chosen}
        for p in fresh:
            if p["id"] not in seen:
                chosen.append(p)
            if len(chosen) >= target:
                break
    return _with_games([_public(p) for p in chosen])


def _with_games(puzzles: list[dict]) -> list[dict]:
    """Tag each own-game puzzle with the game it came from (opponent, date,
    result), so the player can say "from your game vs coolkid42"."""
    ids = sorted({p["game_id"] for p in puzzles if p.get("game_id")})
    games = {}
    if ids:
        ph = ",".join("?" * len(ids))
        games = {g["id"]: g for g in db.rows(
            f"SELECT id, opponent_name, played_at, result FROM games WHERE id IN ({ph})", ids)}
    for p in puzzles:
        g = games.get(p.get("game_id"))
        p["opponent"] = g["opponent_name"] if g else None
        p["played_at"] = g["played_at"] if g else None
        p["game_result"] = g["result"] if g else None
    return puzzles


# Puzzle room: everything built from his own games (never rival prep), so the
# kid page can offer practice by mistake pattern or by game, any time. These
# sets go through the same /puzzles/{id}/attempt call, so spaced repetition
# and the march count them exactly like the daily set.
OWN = f"rival IS NULL AND source != 'rival_prep' AND {SHOWN}"


def mine(recent_games: int = 8) -> dict:
    rows = db.rows(f"SELECT themes, retired FROM puzzles WHERE {OWN}")
    themes: dict[str, dict] = {}
    for r in rows:
        for t in json.loads(r["themes"] or "[]"):
            th = themes.setdefault(t, {"theme": t, "count": 0, "mastered": 0})
            th["count"] += 1
            th["mastered"] += 1 if r["retired"] else 0
    games = db.rows(
        f"""SELECT g.id AS game_id, g.opponent_name AS opponent, g.played_at,
                   g.result, COUNT(p.id) AS count, SUM(p.retired) AS mastered
            FROM puzzles p JOIN games g ON g.id = p.game_id
            WHERE p.rival IS NULL AND p.source != 'rival_prep' AND {P_SHOWN}
            GROUP BY g.id ORDER BY g.played_at DESC LIMIT ?""", (recent_games,))
    return {
        "total": len(rows),
        "mastered": sum(1 for r in rows if r["retired"]),
        "themes": sorted(themes.values(), key=lambda t: (-t["count"], t["theme"])),
        "games": [{**g, "mastered": g["mastered"] or 0} for g in games],
    }


def practice_set(theme: str | None = None, game_id: int | None = None,
                 limit: int | None = None) -> list[dict]:
    """Extra practice from his own games: one mistake pattern, or one game's
    puzzles in move order. Puzzles still being learned come before mastered
    ones, and the ones he has missed most come first."""
    limit = max(1, min(20, limit or config.get("puzzle_daily_target") or 5))
    if game_id is not None:
        rows = db.rows(f"SELECT * FROM puzzles WHERE {OWN} AND game_id=? ORDER BY ply LIMIT ?",
                       (game_id, limit))
    elif theme:
        rows = db.rows(
            f"""SELECT * FROM puzzles WHERE {OWN} AND themes LIKE ?
                ORDER BY retired, lapses DESC, due_at LIMIT ?""", (f'%"{theme}"%', limit))
    else:
        rows = db.rows(
            f"""SELECT * FROM puzzles WHERE {OWN}
                ORDER BY retired, lapses DESC, due_at LIMIT ?""", (limit,))
    return _with_games([_public(p) for p in rows])


def _public(p: dict) -> dict:
    return {
        "id": p["id"],
        "fen": p["fen"],
        "solution": json.loads(p["solution"]),
        "steps": json.loads(p["steps"]) if p.get("steps") else None,
        "themes": json.loads(p["themes"] or "[]"),
        "phase": p["phase"],
        "difficulty": p["difficulty"],
        "source": p["source"],
        "explanation": p["explanation"],
        "game_id": p["game_id"],
        "rival": p["rival"],
        "reps": p["reps"],
    }


def stats() -> dict:
    today = util.now_iso()[:10]
    total = db.scalar(f"SELECT COUNT(*) FROM puzzles WHERE rival IS NULL AND {SHOWN}") or 0
    solved_today = db.scalar(
        "SELECT COUNT(DISTINCT puzzle_id) FROM puzzle_attempts "
        "WHERE attempted_at LIKE ? AND completed=1", (today + "%",)) or 0
    attempts = db.rows(
        "SELECT attempted_at, correct, completed FROM puzzle_attempts "
        "ORDER BY attempted_at DESC LIMIT 2000")
    # streak: strictly consecutive days with >=1 completed puzzle,
    # anchored to today (or yesterday, so an evening solve isn't "broken" at breakfast)
    days = sorted({a["attempted_at"][:10] for a in attempts if a["completed"]}, reverse=True)
    streak = 0
    if days:
        latest = datetime.strptime(days[0], "%Y-%m-%d").date()
        today_d = datetime.now(timezone.utc).date()
        if (today_d - latest).days <= 1:
            streak = 1
            prev = latest
            for d in days[1:]:
                dd = datetime.strptime(d, "%Y-%m-%d").date()
                if (prev - dd).days == 1:
                    streak += 1
                    prev = dd
                else:
                    break
    done = [a for a in attempts if a["completed"]]
    first_try = sum(1 for a in done if a["correct"])
    accuracy = round(100 * first_try / len(done), 1) if done else None
    return {"total_puzzles": total, "solved_today": solved_today,
            "streak_days": streak, "accuracy_pct": accuracy,
            "attempts_total": len(attempts)}

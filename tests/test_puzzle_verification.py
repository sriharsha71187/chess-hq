"""Puzzle verification: nothing reaches him unless Stockfish agrees with it.

The rules (verify.py), the hiding of unchecked puzzles everywhere they are
served (verified.py), the Academy manifest, and, when Stockfish is installed,
real checks of positions including the wrong drills this caught.
"""
import json

import chess
import pytest
from chess.engine import Cp, Mate

from app import config, db, learn, util
from app.puzzles import scheduler, training, verified, verify

HAS_ENGINE = bool(config.find_engine())
needs_engine = pytest.mark.skipif(not HAS_ENGINE, reason="Stockfish not installed")


# ------------------------------------------------------------------ the rules

def test_equal_needs_win_chance_and_centipawns():
    assert verify.equal(Cp(110), Cp(130))
    assert not verify.equal(Cp(50), Cp(130))            # 80cp worse: not "just as good"
    # far ahead, win % flattens out: still not equal when centipawns differ a lot...
    assert not verify.equal(Cp(900), Cp(3000))
    # ...but the move is still sound enough to be taught as an answer
    assert verify.sound(Cp(900), Cp(3000))
    # hanging a bishop in a level position is never sound (the old Bb4 drill)
    assert not verify.sound(Cp(-300), Cp(-20))


def test_short_mates_must_be_as_fast_long_mates_get_slack():
    assert verify.equal(Mate(1), Mate(1))
    assert not verify.equal(Mate(2), Mate(1))           # missing a mate in 1 is wrong
    assert not verify.sound(Cp(3000), Mate(3))          # winning a lot still misses the mate
    # queen/rook technique: a slower forced mate, or a crushing score whose mate
    # is too deep to see, is still a correct move
    assert verify.sound(Mate(12), Mate(8))
    assert not verify.sound(Mate(13), Mate(8))
    assert verify.sound(Cp(3345), Mate(8))
    assert not verify.sound(Cp(400), Mate(8))


def test_defence_rules():
    assert verify.defends(Cp(-500), Cp(-480))
    assert not verify.defends(Cp(-900), Cp(-300))
    assert verify.defends(Mate(-3), Mate(-3))           # (scores for the defender)
    assert not verify.defends(Mate(-1), Mate(-3))       # walks into a faster mate


def test_material_after_resolves_hanging_captures():
    b = chess.Board("6k1/8/8/r7/8/8/3Q4/6K1 w - - 0 1")
    assert verify.material_after(b, ["d2a5"]) == 9
    assert verify.material_after(b, []) == 9            # the rook hangs: counted as taken
    # line from the side to move's point of view, captures on both sides
    b2 = chess.Board("4k3/8/8/3p4/4P3/8/8/4K3 w - - 0 1")
    assert verify.material_after(b2, ["e4d5"]) == 1


def test_truthful_themes():
    fen = "6k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 1"
    mate = verify.Result("ok", ["d1d8"], goal="mate", final_wp=100)
    assert "missed_mate" in verified.truthful_themes(fen, mate, ["missed_capture"])
    quiet = verify.Result("ok", ["g2g3"], goal="best", final_wp=50)
    assert verified.truthful_themes(fen, quiet, ["missed_mate", "missed_check_tactic",
                                                 "missed_capture", "back_rank"]) == ["back_rank"]


# ------------------------------------------------------------------ hidden until checked

def _puzzle(status, source="own_blunder", rival=None, fen="8/8/8/8/8/8/8/8 w - - 0 1",
            solution=("e2e4",), themes=("missed_capture",), tags=("fork",)):
    with db.tx() as conn:
        return conn.execute(
            """INSERT INTO puzzles (source, fen, solution, themes, difficulty, rival,
                 created_at, due_at, strategies, verify_status, steps)
               VALUES (?,?,?,?,3,?,?,?,?,?,?)""",
            (source, fen, json.dumps(list(solution)), json.dumps(list(themes)), rival,
             util.now_iso(), util.now_iso(), json.dumps(list(tags)), status,
             json.dumps([{"accept": [solution[0], "d2d4"], "good": []}]) if status else None)
        ).lastrowid


def test_only_verified_puzzles_are_ever_served():
    good = _puzzle("ok")
    cut = _puzzle("trimmed")
    _puzzle(None)                     # not checked yet
    _puzzle("rejected")               # Stockfish disagreed
    _puzzle("rejected", source="repertoire")
    _puzzle(None, source="rival_prep", rival="Kid")
    shown = {good, cut}
    assert {p["id"] for p in scheduler.daily_set(target=10)} == shown
    assert {p["id"] for p in scheduler.practice_set(limit=10)} == shown
    assert {p["id"] for p in scheduler.practice_set(theme="missed_capture", limit=10)} == shown
    assert scheduler.mine()["total"] == 2
    assert scheduler.stats()["total_puzzles"] == 2
    assert scheduler.daily_set(rival="Kid") == []
    from app.coach import repertoire
    assert repertoire.drill_queue() == []
    assert {p["id"] for p in training.training_set(["fork"], source="mine")} == shown
    assert {p["id"] for p in training.mistakes(["fork"])} <= shown
    assert next(c for c in training.catalog() if c["id"] == "fork")["mine"] == 2
    # the accepted moves travel with the puzzle to the board
    p = next(p for p in scheduler.daily_set(target=10) if p["id"] == good)
    assert p["steps"][0]["accept"] == ["e2e4", "d2d4"]


class _FakeChecker:
    label = f"fake d1 v{verify.VERSION}"

    def __init__(self, result):
        self.result, self.calls = result, []

    def check(self, fen, solution, goal=None, max_first=None, played=None):
        self.calls.append((fen, list(solution), max_first, played))
        return self.result


def test_verify_row_stores_the_verified_line_and_keeps_the_original():
    fen = "6k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 1"
    pid = _puzzle(None, fen=fen, solution=("d1d8", "g8h7", "d8d7"), themes=("missed_capture",))
    res = verify.Result("trimmed", ["d1d8"], steps=[{"accept": ["d1d8"], "good": []}],
                        goal="mate", final_wp=100.0, note="reply isn't best")
    fc = _FakeChecker(res)
    verified.verify_row(fc, db.row("SELECT * FROM puzzles WHERE id=?", (pid,)))
    p = db.row("SELECT * FROM puzzles WHERE id=?", (pid,))
    assert p["verify_status"] == "trimmed" and json.loads(p["solution"]) == ["d1d8"]
    assert json.loads(p["original_solution"]) == ["d1d8", "g8h7", "d8d7"]
    assert "missed_mate" in json.loads(p["themes"])
    assert "mate_in_1" in json.loads(p["strategies"])
    assert fc.calls[0][2] == verify.MAX_FIRST          # game puzzles must be real puzzles
    # a re-check (new rules) starts again from the original line
    verified.verify_row(fc, p)
    assert fc.calls[1][1] == ["d1d8", "g8h7", "d8d7"]


def test_rejected_puzzles_disappear_and_old_rules_get_rechecked(monkeypatch):
    pid = _puzzle(None)
    fc = _FakeChecker(verify.Result("rejected", ["e2e4"], note="hangs the queen"))
    verified.verify_row(fc, db.row("SELECT * FROM puzzles WHERE id=?", (pid,)))
    assert scheduler.daily_set(target=10) == []
    assert verified.status()["removed"] == 1
    assert verified.pending_count() == 0
    monkeypatch.setattr(verify, "VERSION", verify.VERSION + 1)
    assert verified.pending_count() == 1                # stricter rules: check again


def test_played_move_comes_from_the_game():
    with db.tx() as conn:
        gid = conn.execute(
            """INSERT INTO games (platform, platform_game_id, pgn, played_at, color, result)
               VALUES ('lichess','g1','',?, 'white','loss')""", (util.now_iso(),)).lastrowid
        conn.execute(
            """INSERT INTO moves (game_id, ply, san, uci, mover, fen_before)
               VALUES (?, 7, 'Qh5', 'd1h5', 'player', 'x')""", (gid,))
        pid = conn.execute(
            """INSERT INTO puzzles (source, game_id, ply, fen, solution, created_at)
               VALUES ('own_blunder', ?, 7, 'x', '["e2e4"]', ?)""", (gid, util.now_iso())).lastrowid
    assert verified._played_move(db.row("SELECT * FROM puzzles WHERE id=?", (pid,))) == "d1h5"


def test_no_stockfish_means_nothing_new_is_shown(monkeypatch):
    monkeypatch.setattr(config, "find_engine", lambda: "")
    _puzzle(None)
    assert verified.verify_pending() == 0
    assert scheduler.daily_set(target=10) == []
    st = verified.status()
    assert st["engine"] is False and "Stockfish" in st["error"] and st["pending"] == 1


def test_game_detective_offers_only_verified_turning_points(monkeypatch, analyzed_game):
    from app.coach import review
    monkeypatch.setattr(verified, "kick", lambda: None)   # background checker hasn't run
    db.connect().execute("UPDATE games SET result='loss', reviewed_at=NULL")
    db.connect().commit()
    cands = [c for c in review._candidates(5) if c[1]]
    if not cands:
        pytest.skip("fixture game has no turning point")
    g, tp, solution = cands[0]
    assert review.queue() == []                          # unchecked: not offered yet
    good = verify.Result("trimmed", solution[:1], steps=[{"accept": solution[:1], "good": []}],
                         goal="best", final_wp=80.0)
    verified.check_line(tp["fen_before"], solution, tp["uci"], checker=_FakeChecker(good))
    item = review.queue()[0]
    assert item["puzzle"]["solution"] == solution[:1] and item["puzzle"]["steps"]
    # a line Stockfish rejects: nothing reliable to learn, the case closes itself
    bad = verify.Result("rejected", solution, note="the move played was fine too")
    db.connect().execute("DELETE FROM line_checks")
    db.connect().commit()
    verified.check_line(tp["fen_before"], solution, tp["uci"], checker=_FakeChecker(bad))
    assert review.queue() == []
    assert db.scalar("SELECT reviewed_at FROM games WHERE id=?", (g["id"],))


# ------------------------------------------------------------------ Academy manifest

def _drills():
    for t in learn.curriculum():
        for l in t["lessons"]:
            for n, d in enumerate(l.get("drills", [])):
                yield f"{l['id']}#{n}", l, d


def test_every_academy_drill_is_verified_and_current():
    """Fails when a drill is added or edited without re-running
    `python -m tools.verify_curriculum --update` (the drill would be hidden)."""
    doc = json.loads(learn.MANIFEST_PATH.read_text())
    assert doc["rules_version"] == verify.VERSION
    missing = [k for k, _, d in _drills()
               if doc["drills"].get(k, {}).get("hash") != learn.drill_hash(d)]
    assert not missing, f"unverified or edited drills: {missing}"
    not_ok = [k for k, _, _ in _drills() if doc["drills"][k]["status"] != "ok"]
    assert not not_ok, f"drills whose line Stockfish had to shorten: {not_ok}"


def test_academy_serves_only_manifest_drills(monkeypatch):
    lesson_id = "tactics-pins"
    full = learn.lesson(lesson_id)
    assert full["drills"] and all(d["steps"] for d in full["drills"])
    assert learn.lesson(lesson_id)["drills"][0]["steps"][0]["accept"][0] == full["drills"][0]["solution"][0]
    # an edited (or brand-new) drill has no matching hash: it is not served
    manifest = dict(learn._verified())
    manifest[f"{lesson_id}#0"] = {**manifest[f"{lesson_id}#0"], "hash": "stale"}
    monkeypatch.setattr(learn, "_manifest", manifest)
    assert len(learn.lesson(lesson_id)["drills"]) == len(full["drills"]) - 1


# ------------------------------------------------------------------ real Stockfish

@pytest.fixture(scope="module")
def checker():
    if not HAS_ENGINE:
        pytest.skip("Stockfish not installed")
    with verify.Checker(depth=16) as c:
        yield c


# drills the original curriculum taught that were wrong
WRONG = [
    # ...Nd4?? allowed Qxf7 checkmate
    ("r1bqkbnr/pppp1p1p/2n3p1/4p3/2B1P3/5Q2/PPPP1PPP/RNB1K1NR b KQkq - 1 4", ["c6d4"], "best"),
    # Qa4+?? just hung the queen to Rxa4
    ("r3k3/5ppp/8/8/8/8/8/3Q2K1 w - - 0 1", ["d1a4", "e8d8", "a4a8"], "material"),
    # ...c6?? emptied c7 for the very fork it claimed to stop
    ("r3k3/2p2ppp/8/3N4/8/8/6PP/6K1 b - - 0 1", ["c7c6"], "best"),
    # a "waiting move" when Rh8 was mate in one
    ("k7/7R/1K6/8/8/8/8/8 w - - 0 1", ["h7g7", "a8b8", "g7g8"], "mate"),
    # "mate in two" with a mate in one on the board
    ("8/8/5K1k/8/8/8/6Q1/8 w - - 0 1", ["g2g7", "h6h5", "g7g5"], "mate"),
    # Bb4 hung the bishop
    ("5bk1/pp3ppp/4p3/3pP3/3P4/8/PP1B1PPP/6K1 w - - 0 1", ["d2b4"], "best"),
]


@needs_engine
@pytest.mark.parametrize("fen,solution,goal", WRONG)
def test_wrong_answers_are_rejected(checker, fen, solution, goal):
    assert checker.check(fen, solution, goal).status == "rejected"


@needs_engine
def test_every_equally_good_move_is_accepted(checker):
    # Rd8# and Ra8# both mate: either one is right
    r = checker.check("6k1/5ppp/8/8/8/8/5PPP/R2R2K1 w - - 0 1", ["d1d8"])
    assert r.status == "ok" and set(r.steps[0]["accept"]) == {"d1d8", "a1a8"}
    assert r.goal == "mate"
    assert r.steps[0]["good"] == []           # a quiet move is never "good" when mate is on


@needs_engine
def test_a_good_game_move_is_not_called_a_mistake(checker):
    # "you played Ra8, the strongest move was Rd8": both mate, so no puzzle
    r = checker.check("6k1/5ppp/8/8/8/8/5PPP/R2R2K1 w - - 0 1", ["d1d8"], played="a1a8")
    assert r.status == "rejected"
    # a real mistake is fine
    r = checker.check("6k1/5ppp/8/8/8/8/5PPP/R2R2K1 w - - 0 1", ["d1d8"], played="g1f1")
    assert r.ok


@needs_engine
def test_a_line_relying_on_a_weak_reply_is_cut_short(checker):
    # Rh5+ skewer: the old drill had the king walk to d4; ...g5 is the real defence
    r = checker.check("8/6p1/8/q3k3/6P1/8/8/6KR w - - 0 1", ["h1h5", "e5d4", "h5a5"])
    assert r.status == "trimmed" and r.solution == ["h1h5"]


@needs_engine
def test_ignoring_a_free_piece_is_not_just_as_good(checker):
    # far ahead the engine rates most moves alike; only taking the knight is the answer
    r = checker.check("6k1/1p3pp1/7p/n7/8/8/3Q1PPP/6K1 w - - 0 1", ["d2a5"])
    assert r.ok and r.steps[0]["accept"] == ["d2a5"]
    assert "g2g4" not in r.steps[0]["good"]              # not even "good"


@needs_engine
def test_underpromotion_answers_are_rejected(checker):
    r = checker.check("8/P7/8/8/8/k7/8/K7 w - - 0 1", ["a7a8n"])
    assert r.status == "rejected"


@needs_engine
def test_same_puzzle_same_verdict(checker):
    fen, sol = "r3k3/5ppp/8/8/8/8/5PPP/1Q4K1 w - - 0 1", ["b1e4", "e8d7", "e4a8"]
    a, b = checker.check(fen, sol), checker.check(fen, sol)
    assert a.as_dict() == b.as_dict() and a.status == "ok"


@needs_engine
def test_manifest_sample_rechecks_at_full_depth():
    """A few shipped drills, re-checked exactly as the manifest tool does."""
    doc = json.loads(learn.MANIFEST_PATH.read_text())["drills"]
    sample = ["mates-in-two#3", "tactics-pawn-queen-forks#1", "defense-f7#1"]
    drills = {k: d for k, _, d in _drills()}
    with verify.Checker() as c:
        for k in sample:
            d = drills[k]
            r = c.check(d["fen"], d["solution"], d.get("goal"))
            assert r.status == "ok", (k, r.note)
            assert r.solution == doc[k]["solution"]

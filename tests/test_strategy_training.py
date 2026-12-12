"""Strategy training: tags read off the solution line, and sets built from
his own recent mistakes first, Academy drills after."""
import json

from app import db, util
from app.puzzles import strategies, training
from app.puzzles.strategies import classify


# ------------------------------------------------------------- classifier

def test_knight_fork():
    # Nc7+ forks king e8 and rook a8
    assert {"fork", "knight_attack"} <= set(classify("r3k3/8/8/3N4/8/8/8/4K3 w - - 0 1", ["d5c7"]))


def test_absolute_pin_by_bishop():
    # Bb5 pins the c6 knight to the king on e8 (d7 is empty)
    tags = classify("4k3/8/2n5/8/8/8/8/4KB2 w - - 0 1", ["f1b5"])
    assert "pin" in tags and "bishop_attack" in tags


def test_skewer_king_then_queen():
    # Rh5+ checks the king on e5; the queen on a5 behind it falls next
    tags = classify("8/8/8/q3k3/8/8/8/6KR w - - 0 1", ["h1h5"])
    assert "skewer" in tags and "check_attack" in tags


def test_discovered_attack_and_double_check():
    # bishop on b2 behind the knight on d4; knight jumps with check, bishop hits the queen on h8
    tags = classify("4k2q/8/8/8/3N4/8/1B6/4K3 w - - 0 1", ["d4c6"])
    assert "discovered_attack" in tags
    # rook e1 behind the knight on e4: Nf6+ also opens the e-file, a double check
    dbl = classify("4k3/8/8/8/4N3/8/8/4RK2 w - - 0 1", ["e4f6"])
    assert "discovered_attack" in dbl


def test_back_rank_mate_needs_the_kings_own_pawns():
    assert "back_rank_mate" in classify("6k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 1", ["d1d8"])
    # ladder mate: the king is on its back rank but nothing of its own boxes it in
    tags = classify("1k6/8/R7/8/8/8/8/1R4K1 w - - 0 1", ["b1b7", "b8c8", "a6a8"])
    assert "back_rank_mate" not in tags


def test_mate_counts_and_promotion():
    assert "mate_in_1" in classify("6k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 1", ["d1d8"])
    assert "promotion" in classify("8/2P5/8/8/8/k7/8/K7 w - - 0 1", ["c7c8q"])


def test_free_piece_and_remove_defender():
    assert "free_piece" in classify("4k3/8/8/3q4/8/8/8/3RK3 w - - 0 1", ["d1d5"])
    # the Academy's remove-the-defender drill: Bxf6 gxf6, then Re8 wins
    drills = {d["key"]: d for d in strategies.academy_drills()}
    assert "remove_defender" in drills["tactics-remove-defender#0"]["strategies"]


def test_bad_input_is_untagged():
    assert classify("not a fen", ["e2e4"]) == []
    assert classify("4k3/8/8/8/8/8/8/4K3 w - - 0 1", ["e2e4"]) == []     # illegal move


def test_every_academy_tactics_lesson_is_trainable():
    by = {}
    for d in strategies.academy_drills():
        for k in d["strategies"]:
            by[k] = by.get(k, 0) + 1
    for k in ("fork", "pin", "skewer", "discovered_attack", "remove_defender",
              "mate_in_1", "mate_in_2", "back_rank_mate", "promotion", "bishop_attack"):
        assert by.get(k), k


# ------------------------------------------------------------- training sets

def _game(opponent, played_at, gid):
    from tests.conftest import insert_game, HANG_QUEEN_PGN
    return insert_game(HANG_QUEEN_PGN, opponent=opponent, game_id_str=gid, played_at=played_at)


def _puzzle(game_id, ply, fen, solution, retired=0, tags=None, source="own_blunder", rival=None):
    with db.tx() as conn:
        return conn.execute(
            """INSERT INTO puzzles (source, game_id, ply, fen, solution, themes, difficulty, rival,
                 created_at, due_at, retired, strategies, verify_status)
               VALUES (?, ?, ?, ?, ?, '[]', 3, ?, ?, ?, ?, ?, 'ok')""",
            (source, game_id, ply, fen, json.dumps(solution), rival, util.now_iso(), util.now_iso(),
             retired, None if tags is None else json.dumps(tags))).lastrowid


FORK = ("r3k3/8/8/3N4/8/8/8/4K3 w - - 0 1", ["d5c7"])
PIN = ("4k3/8/2n5/8/8/8/8/4KB2 w - - 0 1", ["f1b5"])


def test_untagged_puzzles_are_backfilled():
    g = _game("coolkid42", "2026-11-01T10:00:00Z", "a")
    pid = _puzzle(g, 10, *FORK)                    # strategies NULL, as for old databases
    cat = {c["id"]: c for c in training.catalog()}
    assert cat["fork"]["mine"] == 1 and cat["fork"]["open"] == 1
    assert "fork" in json.loads(db.scalar("SELECT strategies FROM puzzles WHERE id=?", (pid,)))


def test_set_puts_recent_unmastered_mistakes_first_then_academy():
    old = _game("coolkid42", "2026-10-01T10:00:00Z", "a")
    new = _game("rookroller", "2026-12-01T10:00:00Z", "b")
    a = _puzzle(old, 10, *FORK)
    b = _puzzle(new, 12, "r3k3/8/8/3N4/8/8/8/5K2 w - - 0 1", ["d5c7"])
    done = _puzzle(new, 14, "r3k3/8/8/3N4/8/8/8/6K1 w - - 0 1", ["d5c7"], retired=1)
    _puzzle(new, 16, *PIN)                          # other strategy: not in a fork set
    s = training.training_set("fork", limit=6)
    assert [p["id"] for p in s[:3]] == [b, a, done]
    assert s[0]["opponent"] == "rookroller" and s[0]["label"] == "Forks"
    assert len(s) == 6 and all(p["source"] == "academy" and p["id"] is None for p in s[3:])
    assert all("fork" in p["strategies"] for p in s)
    assert len(training.training_set("fork", limit=6, source="mine")) == 3


def test_several_strategies_and_unknown_keys():
    g = _game("coolkid42", "2026-11-01T10:00:00Z", "a")
    _puzzle(g, 10, *FORK)
    _puzzle(g, 12, *PIN)
    ids = training.training_set("fork,pin,nonsense", limit=2, source="mine")
    assert len(ids) == 2
    assert training.training_set("nonsense") == []


def test_mistakes_list_recent_moments_never_rival_prep():
    g = _game("coolkid42", "2026-11-01T10:00:00Z", "a")
    _puzzle(g, 10, *PIN)
    _puzzle(None, 4, *PIN, source="rival_prep", rival="bob")
    ms = training.mistakes("pin")
    assert len(ms) == 1 and ms[0]["opponent"] == "coolkid42"
    assert ms[0]["label"] == "Pins" and ms[0]["mastered"] is False and ms[0]["move_number"] == 1


def test_training_api():
    from fastapi.testclient import TestClient
    from app.main import app
    g = _game("coolkid42", "2026-11-01T10:00:00Z", "a")
    _puzzle(g, 10, *FORK)
    c = TestClient(app)
    cat = c.get("/api/training/strategies").json()
    assert [x["id"] for x in cat][:3] == ["fork", "pin", "skewer"]
    assert c.get("/api/training/set", params={"strategies": "fork", "limit": 3}).json()[0]["opponent"] == "coolkid42"
    assert len(c.get("/api/training/mistakes", params={"strategies": "fork"}).json()) == 1

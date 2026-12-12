"""Puzzle room: practice from his own game mistakes, by pattern or by game."""
import json

from app import db, util
from app.puzzles import scheduler


def _game(opponent, played_at, gid_str):
    from tests.conftest import insert_game, HANG_QUEEN_PGN
    return insert_game(HANG_QUEEN_PGN, opponent=opponent, game_id_str=gid_str,
                       played_at=played_at)


def _puzzle(game_id, ply, themes, source="own_blunder", rival=None, retired=0, lapses=0):
    with db.tx() as conn:
        return conn.execute(
            """INSERT INTO puzzles (source, game_id, ply, fen, solution, themes, difficulty,
                 rival, created_at, due_at, retired, lapses, verify_status)
               VALUES (?, ?, ?, ?, '["e2e4"]', ?, 3, ?, ?, ?, ?, ?, 'ok')""",
            (source, game_id, ply, f"8/8/8/8/8/8/{ply}/8 w - - 0 1", json.dumps(themes),
             rival, util.now_iso(), util.now_iso(), retired, lapses)).lastrowid


def test_mine_groups_own_puzzles_by_pattern_and_game():
    g1 = _game("coolkid42", "2026-11-01T10:00:00Z", "a")
    g2 = _game("rookroller", "2026-11-05T10:00:00Z", "b")
    _puzzle(g1, 10, ["left_piece_hanging"])
    _puzzle(g1, 20, ["left_piece_hanging", "allowed_fork"], retired=1)
    _puzzle(g2, 8, ["missed_mate"], source="missed_tactic")
    _puzzle(None, 4, ["missed_mate"], source="rival_prep", rival="bob")   # never shown

    m = scheduler.mine()
    assert m["total"] == 3 and m["mastered"] == 1
    assert m["themes"][0] == {"theme": "left_piece_hanging", "count": 2, "mastered": 1}
    assert {t["theme"] for t in m["themes"]} == {"left_piece_hanging", "allowed_fork", "missed_mate"}
    assert [g["opponent"] for g in m["games"]] == ["rookroller", "coolkid42"]   # newest first
    assert m["games"][1]["count"] == 2 and m["games"][1]["mastered"] == 1


def test_practice_by_theme_puts_unlearned_and_missed_first():
    g = _game("coolkid42", "2026-11-01T10:00:00Z", "a")
    done = _puzzle(g, 10, ["left_piece_hanging"], retired=1)
    easy = _puzzle(g, 20, ["left_piece_hanging"])
    hard = _puzzle(g, 30, ["left_piece_hanging"], lapses=3)
    _puzzle(g, 40, ["missed_mate"])
    ids = [p["id"] for p in scheduler.practice_set(theme="left_piece_hanging")]
    assert ids == [hard, easy, done]


def test_practice_by_game_is_in_move_order_and_tagged_with_the_game():
    g = _game("coolkid42", "2026-11-01T10:00:00Z", "a")
    later = _puzzle(g, 30, ["missed_mate"])
    first = _puzzle(g, 12, ["allowed_fork"])
    ps = scheduler.practice_set(game_id=g)
    assert [p["id"] for p in ps] == [first, later]
    assert ps[0]["opponent"] == "coolkid42" and ps[0]["played_at"].startswith("2026-11-01")


def test_daily_set_says_which_game_each_puzzle_came_from():
    g = _game("coolkid42", "2026-11-01T10:00:00Z", "a")
    _puzzle(g, 10, ["left_piece_hanging"])
    (p,) = scheduler.daily_set()
    assert p["opponent"] == "coolkid42" and p["game_result"] == "loss"


def test_puzzle_room_api():
    from fastapi.testclient import TestClient
    from app.main import app
    g = _game("coolkid42", "2026-11-01T10:00:00Z", "a")
    _puzzle(g, 10, ["left_piece_hanging"])
    c = TestClient(app)
    assert c.get("/api/puzzles/mine").json()["total"] == 1
    assert len(c.get("/api/puzzles/practice", params={"theme": "left_piece_hanging"}).json()) == 1
    assert len(c.get("/api/puzzles/practice", params={"game_id": g}).json()) == 1
    assert c.get("/api/puzzles/practice", params={"theme": "missed_mate"}).json() == []

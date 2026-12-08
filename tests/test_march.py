"""The Promotion march: steps come only from real practice records."""
from app import db, util
from app.coach import march, review


def _puzzle(n):
    with db.tx() as conn:
        for i in range(n):
            conn.execute(
                """INSERT INTO puzzles (fen, solution, themes, difficulty, source, created_at, due_at)
                   VALUES (?, '["e2e4"]', '[]', 3, 'game', ?, ?)""",
                (f"8/8/8/8/8/8/{i}/8 w - - 0 1", util.now_iso(), util.now_iso()))


def _attempts(day, n, completed=1):
    ids = [r["id"] for r in db.rows("SELECT id FROM puzzles ORDER BY id LIMIT ?", (n,))]
    with db.tx() as conn:
        for pid in ids:
            conn.execute("INSERT INTO puzzle_attempts (puzzle_id, attempted_at, correct, completed) VALUES (?, ?, 0, ?)",
                         (pid, f"{day}T10:00:00Z", completed))


def test_empty_march_starts_on_rank_two():
    m = march.summary()
    assert m["steps"] == 0 and m["rank"] == 2 and m["to_promotion"] == 6
    assert m["next_piece"] == "N" and m["promotions"] == 0
    assert m["today"] == {"puzzles": False, "lessons": 0, "reviews": 0}


def test_practice_days_need_enough_finished_puzzles():
    _puzzle(5)
    _attempts("2026-11-01", 3)                 # counts: 3 finished
    _attempts("2026-11-02", 2)                 # too few
    _attempts("2026-11-03", 5, completed=0)    # "Show me" only: not finished
    assert march.summary()["sources"]["puzzle_days"] == 1


def test_lessons_and_kid_reviews_step_and_promote(monkeypatch):
    with db.tx() as conn:
        for i in range(7):
            conn.execute("INSERT INTO learn_progress (lesson_id, completed_at) VALUES (?, ?)",
                         (f"l{i}", util.now_iso()))
    m = march.summary()
    assert m["steps"] == 7 and m["promotions"] == 1 and m["collected"]["N"] == 1
    assert m["rank"] == 3 and m["next_piece"] == "B" and m["today"]["lessons"] == 7


def test_only_kid_closed_cases_count():
    from tests.conftest import insert_game, HANG_QUEEN_PGN
    gid = insert_game(HANG_QUEEN_PGN)
    review.mark(gid)                           # auto-marked: nothing to learn
    assert march.summary()["sources"]["reviews"] == 0
    review.mark(gid, by_kid=True)
    m = march.summary()
    assert m["sources"]["reviews"] == 1 and m["today"]["reviews"] == 1

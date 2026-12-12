import pathlib
import sys
import tempfile

import pytest

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent.parent))

from app import db  # noqa: E402


@pytest.fixture(autouse=True)
def isolated_config(tmp_path, monkeypatch):
    """Tests must never write the real config.json or leak config changes."""
    from app import config
    monkeypatch.setattr(config, "CONFIG_PATH", tmp_path / "config.json")
    snapshot = dict(config._config)
    yield
    config._config.clear()
    config._config.update(snapshot)


@pytest.fixture(autouse=True)
def stand_in_verifier(monkeypatch):
    """Stockfish verification is tested for real in test_puzzle_verification.py.
    Everywhere else, when the app asks for new puzzles to be checked, a
    stand-in passes each line as it is (ending in mate if it does), so the
    pipeline tests can see the puzzles they build."""
    import chess
    from app.puzzles import verified, verify

    class PassChecker:
        label = f"stand-in d0 v{verify.VERSION}"

        def check(self, fen, solution, goal=None, max_first=None, played=None):
            b, kept = chess.Board(fen), []
            for u in solution:                  # like the real check: legal moves only,
                m = chess.Move.from_uci(u)      # ending on the solver's move
                if m not in b.legal_moves:
                    break
                b.push(m)
                kept.append(u)
            if len(kept) % 2 == 0:
                kept = kept[:-1]
                if kept or b.move_stack:
                    b.pop()
            if not kept:
                return verify.Result("rejected", list(solution), note="illegal")
            solution = kept
            return verify.Result(
                "ok" if kept == list(solution) else "trimmed", list(solution),
                steps=[{"accept": [solution[i]], "good": []} for i in range(0, len(solution), 2)],
                goal="mate" if b.is_checkmate() else "best", final_wp=90.0)

    def kick():
        c = PassChecker()
        for p in db.rows("SELECT * FROM puzzles WHERE verify_status IS NULL"):
            verified.verify_row(c, p)
        from app.coach import review
        for fen, sol, played in review.lines_to_check():
            verified.check_line(fen, sol, played, checker=c)

    monkeypatch.setattr(verified, "kick", kick)
    monkeypatch.setattr(verified, "start", lambda: None)
    yield


@pytest.fixture(autouse=True)
def fresh_db(tmp_path, monkeypatch):
    """Every test gets an isolated database."""
    monkeypatch.setattr(db, "DB_PATH", tmp_path / "test.db")
    # drop any cached per-thread connection
    if hasattr(db._local, "conn"):
        del db._local.conn
    db.connect()
    yield
    # a test that started background analysis (e.g. via /api/analyze/reset)
    # must not leave it running into the next test's database and counters
    from app.analysis import worker
    t = worker._thread
    if t is not None and t.is_alive():
        t.join(timeout=60)
    worker._state.update(running=False, done_this_run=0, errors=0, last_error=None)
    if hasattr(db._local, "conn"):
        db._local.conn.close()
        del db._local.conn


HANG_QUEEN_PGN = """[Event "Test"]
[White "nirvaan0421"]
[Black "opponent1"]
[Result "0-1"]

1. e4 e5 2. Qh5 Nc6 3. Qxe5+ Nxe5 4. Nf3 Nxf3+ 5. gxf3 d5 6. exd5 Qxd5 7. Nc3 Qe5+ 8. Be2 Bh3 0-1
"""

MISSED_TACTIC_PGN = """[Event "Test2"]
[White "nirvaan0421"]
[Black "opponent2"]
[Result "0-1"]

1. e4 e5 2. Nf3 Qg5 3. Bc4 Qxg2 4. Rg1 Qxf3 5. Qxf3 Nc6 0-1
"""


def insert_game(pgn, opponent="opponent1", game_id_str="g1", result="loss",
                color="white", played_at="2026-08-01T10:00:00Z",
                opponent_rating=600, player_rating=550):
    with db.tx() as conn:
        cur = conn.execute(
            """INSERT INTO games (platform, platform_game_id, url, pgn, color,
                 opponent_name, opponent_rating, player_rating, result, termination,
                 time_class, time_control, rated, eco, opening_name, moves_count, played_at)
               VALUES ('lichess', ?, 'http://x', ?, ?, ?, ?, ?, ?, 'resign',
                 'rapid', '600+5', 1, 'C20', 'Kings Pawn Game', 16, ?)""",
            (game_id_str, pgn, color, opponent, opponent_rating, player_rating,
             result, played_at))
        return cur.lastrowid


@pytest.fixture
def analyzed_game():
    from app.analysis import annotate
    from app.analysis.engine import FakeEngine

    gid = insert_game(HANG_QUEEN_PGN)
    game = db.row("SELECT * FROM games WHERE id=?", (gid,))
    annotate.annotate_game(game, FakeEngine())
    return gid


@pytest.fixture
def missed_tactic_game():
    from app.analysis import annotate
    from app.analysis.engine import FakeEngine

    gid = insert_game(MISSED_TACTIC_PGN, opponent="opponent2", game_id_str="g2",
                      played_at="2026-08-02T10:00:00Z")
    game = db.row("SELECT * FROM games WHERE id=?", (gid,))
    annotate.annotate_game(game, FakeEngine())
    return gid

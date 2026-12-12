"""Guided loss review — the five-minute ritual that matters most at his level.

For each analyzed loss, find the turning point (the player move that threw
away the most win probability) and turn it into a find-the-better-move
exercise on the board. Completing it marks the game reviewed.
"""
from __future__ import annotations

import json

import chess

from .. import db, util


def _candidates(limit: int):
    """(game, turning-point move, solution line) for unreviewed analyzed losses."""
    losses = db.rows(
        """SELECT * FROM games WHERE result='loss' AND analyzed_at IS NOT NULL
           AND reviewed_at IS NULL ORDER BY played_at DESC LIMIT ?""", (limit,))
    for g in losses:
        tp = db.row(
            """SELECT *, (winprob_before - winprob_after) AS wp_drop FROM moves
               WHERE game_id=? AND mover='player' AND best_uci IS NOT NULL
               ORDER BY (winprob_before - winprob_after) DESC LIMIT 1""",
            (g["id"],))
        if not tp or (tp["wp_drop"] or 0) < 10:
            yield g, None, None
            continue
        pv = (tp["pv"] or "").split()
        solution = pv[:3] if pv else [tp["best_uci"]]
        if len(solution) % 2 == 0:
            solution = solution[:-1] or [tp["best_uci"]]
        yield g, tp, solution


def lines_to_check(limit: int = 10):
    """Turning-point lines the background verifier should check ahead of time."""
    for g, tp, solution in _candidates(limit):
        if tp:
            yield tp["fen_before"], solution, tp["uci"]


def queue(limit: int = 5) -> list[dict]:
    """Only turning points whose line Stockfish has verified are offered
    (puzzles/verify.py). Unchecked ones wait for the background verifier;
    if the check finds nothing reliable to learn, the game counts reviewed."""
    from ..puzzles import verified
    out = []
    for g, tp, solution in list(_candidates(limit)):
        if tp is None:
            # nothing decisive to learn from — count it reviewed
            mark(g["id"])
            continue
        check = verified.cached_line(tp["fen_before"], solution, tp["uci"])
        if check is None:
            verified.kick()                  # checks it in the background
            check = verified.cached_line(tp["fen_before"], solution, tp["uci"])
            if check is None:
                continue
        if check["status"] not in ("ok", "trimmed"):
            mark(g["id"])
            continue
        solution = check["solution"]
        board = chess.Board(tp["fen_before"])
        better = board.san(chess.Move.from_uci(solution[0]))
        out.append({
            "game_id": g["id"],
            "opponent": g["opponent_name"],
            "played_at": g["played_at"],
            "platform": g["platform"],
            "move_number": (tp["ply"] + 1) // 2,
            "played": tp["san"],
            "better": better,
            "drop_pct": round(tp["wp_drop"]),
            "motifs": json.loads(tp["motifs"] or "[]"),
            "puzzle": {
                "id": None,
                "fen": tp["fen_before"],
                "solution": solution,
                "steps": check["steps"],
                "themes": [],
                "difficulty": 2,
                "source": "loss_review",
                "explanation": f"In the game you played {tp['san']}. "
                               f"{better} was the move — "
                               "this is the moment the game turned.",
                "rival": None, "reps": 0,
            },
        })
    return out


def mark(game_id: int, by_kid: bool = False) -> None:
    now = util.now_iso()
    with db.tx() as conn:
        conn.execute("UPDATE games SET reviewed_at=? WHERE id=?", (now, game_id))
        if by_kid:
            conn.execute("UPDATE games SET kid_reviewed_at=? WHERE id=?", (now, game_id))

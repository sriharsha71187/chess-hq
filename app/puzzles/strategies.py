"""Strategy tags: what idea a puzzle's solution uses (fork, pin, skewer...).

Motif tags (analysis/motifs.py) describe the MISTAKE he made. Strategy tags
describe the WINNING IDEA in the solution line, so he can pick "pins" or
"discovered attacks" and train on exactly that. They are read off the board
with python-chess, no engine needed, and only claim what the line shows:
a fork is tagged only when the solver's move really attacks two targets.

Used for his own-game puzzles (stored in puzzles.strategies) and for the
Academy's engine-verified drills (computed once per process).
"""
from __future__ import annotations

import json

import chess

from .. import db
from ..analysis.motifs import hanging_pieces, is_back_rank_mate, is_fork
from ..util import PIECE_VALUES

# Order = order shown in the picker. Labels are for an early reader.
CATALOG = [
    ("fork", "Forks", "🍴", "One piece attacks two at once"),
    ("pin", "Pins", "📌", "Freeze a piece in front of a bigger one"),
    ("skewer", "Skewers", "🍢", "Attack the big piece, win the one behind"),
    ("discovered_attack", "Discovered attacks", "💥", "Move one piece to unleash another"),
    ("remove_defender", "Remove the defender", "🛡️", "Take the guard, then grab what it guarded"),
    ("bishop_attack", "Bishop attack", "♗", "Bishop checks, wins or traps something"),
    ("knight_attack", "Knight attack", "♘", "Knight checks, forks or wins something"),
    ("free_piece", "Free pieces", "🎁", "Take the piece nobody is guarding"),
    ("check_attack", "Checks that win", "⚡", "A check that wins material"),
    ("mate_in_1", "Mate in 1", "🎯", "Find the checkmate in one move"),
    ("mate_in_2", "Mate in 2+", "🏁", "Checkmate in two or more moves"),
    ("back_rank_mate", "Back-rank mate", "🧱", "Mate the king stuck behind its pawns"),
    ("promotion", "Promote a pawn", "👑", "March a pawn to the last rank"),
]
LABELS = {k: label for k, label, _, _ in CATALOG}

# Academy lessons whose drills teach a strategy by design (added to whatever
# the board itself shows).
LESSON_STRATEGIES = {
    "tactics-knight-forks": ["fork", "knight_attack"],
    "tactics-pawn-queen-forks": ["fork"],
    "tactics-pins": ["pin"],
    "tactics-skewers": ["skewer"],
    "tactics-discovered-attacks": ["discovered_attack"],
    "tactics-remove-defender": ["remove_defender"],
    "mates-back-rank": ["back_rank_mate"],
    "mates-in-one-gallery": ["mate_in_1"],
    "mates-in-two": ["mate_in_2"],
    "vision-en-prise": ["free_piece"],
    "vision-loose-pieces": ["free_piece"],
}
DRILL_TRACKS = {"vision", "mates", "tactics", "defense", "endgames"}

KING_VALUE = 100
SLIDE_DIRS = {
    chess.BISHOP: [(1, 1), (1, -1), (-1, 1), (-1, -1)],
    chess.ROOK: [(1, 0), (-1, 0), (0, 1), (0, -1)],
}
SLIDE_DIRS[chess.QUEEN] = SLIDE_DIRS[chess.BISHOP] + SLIDE_DIRS[chess.ROOK]


def _val(piece: chess.Piece | None) -> int:
    if piece is None:
        return 0
    return KING_VALUE if piece.piece_type == chess.KING else PIECE_VALUES[piece.piece_type]


def _ray_pieces(board: chess.Board, sq: int, df: int, dr: int) -> list[int]:
    """The first two occupied squares from `sq` in direction (df, dr)."""
    out = []
    f, r = chess.square_file(sq) + df, chess.square_rank(sq) + dr
    while 0 <= f < 8 and 0 <= r < 8 and len(out) < 2:
        s = chess.square(f, r)
        if board.piece_at(s):
            out.append(s)
        f, r = f + df, r + dr
    return out


def _line_tactics(after: chess.Board, to_sq: int, me: bool) -> set[str]:
    """Pins and skewers made by the slider that just landed on `to_sq`."""
    tags: set[str] = set()
    piece = after.piece_at(to_sq)
    if not piece or piece.piece_type not in SLIDE_DIRS:
        return tags
    for df, dr in SLIDE_DIRS[piece.piece_type]:
        ray = _ray_pieces(after, to_sq, df, dr)
        if len(ray) < 2:
            continue
        front, back = (after.piece_at(s) for s in ray)
        if front.color == me or back.color == me:
            continue
        vf, vb = _val(front), _val(back)
        # pin: a smaller piece stuck in front of the king or a bigger piece
        if front.piece_type != chess.KING and (back.piece_type == chess.KING
                                               or (vb >= 5 and vb > vf)):
            tags.add("pin")
        # skewer: the bigger piece (or the king) in front, a real piece behind
        if vf > vb and vb >= 3 and (front.piece_type == chess.KING or vf > _val(piece)
                                    or not after.attackers(not me, to_sq)):
            tags.add("skewer")
    return tags


def _discovered(before: chess.Board, after: chess.Board, move: chess.Move, me: bool) -> bool:
    """Did moving this piece open a line for ANOTHER of his pieces to hit a
    king or a valuable/undefended target?"""
    for s in after.pieces(chess.BISHOP, me) | after.pieces(chess.ROOK, me) | after.pieces(chess.QUEEN, me):
        if s == move.to_square:
            continue
        new = after.attacks(s) & ~before.attacks(s)
        for t in new:
            target = after.piece_at(t)
            if not target or target.color == me:
                continue
            if move.from_square not in chess.SquareSet(chess.between(s, t)):
                continue
            if (target.piece_type == chess.KING or _val(target) >= 3
                    or not after.attackers(not me, t)):
                return True
    return False


def _wins_something(before: chess.Board, after: chess.Board, move: chess.Move, me: bool) -> bool:
    """A capture of a guarded-badly/valuable piece, or a fresh attack on one."""
    cap = before.piece_at(move.to_square) if before.is_capture(move) else None
    mover = before.piece_at(move.from_square)
    if cap and (_val(cap) >= 3 and (_val(cap) > _val(mover)
                                    or not before.attackers(not me, move.to_square))):
        return True
    for t in after.attacks(move.to_square):
        target = after.piece_at(t)
        if target and target.color != me and target.piece_type != chess.KING:
            if _val(target) > _val(mover) or (_val(target) >= 3 and not after.attackers(not me, t)):
                return True
    return False


def _attacks_pinned(after: chess.Board, to_sq: int, me: bool) -> bool:
    """The moved piece hits an enemy piece that is pinned to its king and
    worth more than the attacker: it can't run away."""
    mover = after.piece_at(to_sq)
    for t in after.attacks(to_sq):
        p = after.piece_at(t)
        if p and p.color != me and p.piece_type != chess.KING and after.is_pinned(not me, t) \
                and _val(p) > _val(mover):
            return True
    return False


def _back_rank(board: chess.Board, mating_sq: int) -> bool:
    """The classic back-rank mate: a rook or queen mates along the king's
    first rank, and the king's own pieces block every square in front of it."""
    if not is_back_rank_mate(board):
        return False
    ksq = board.king(board.turn)
    back = chess.square_rank(ksq)
    if chess.square_rank(mating_sq) != back:
        return False
    fwd = back + (1 if back == 0 else -1)
    kf = chess.square_file(ksq)
    front = [chess.square(f, fwd) for f in (kf - 1, kf, kf + 1) if 0 <= f < 8]
    return all((p := board.piece_at(s)) is not None and p.color == board.turn for s in front)


def _smothered(board: chess.Board) -> bool:
    ksq = board.king(board.turn)
    return ksq is not None and all(
        (p := board.piece_at(s)) is not None and p.color == board.turn
        for s in chess.SquareSet(chess.BB_KING_ATTACKS[ksq]))


def classify(fen: str, solution: list[str]) -> list[str]:
    """Strategy tags for a puzzle: position + [solver, opponent, solver...]."""
    try:
        board = chess.Board(fen)
        moves = [chess.Move.from_uci(u) for u in solution]
    except ValueError:
        return []
    me = board.turn
    tags: set[str] = set()
    solver_moves = 0
    guards: dict[int, set[int]] = {}       # captured guard square -> squares it guarded
    for i, move in enumerate(moves):
        if move not in board.legal_moves:
            break
        if i % 2:                          # opponent's reply
            board.push(move)
            continue
        solver_moves += 1
        before = board.copy(stack=False)
        mover = before.piece_at(move.from_square)
        after = before.copy(stack=False)
        after.push(move)

        captured = before.piece_at(move.to_square) if before.is_capture(move) else None
        # remove the defender: an earlier capture took a guard; now we take what it guarded
        if captured and any(move.to_square in g for g in guards.values()):
            if _val(captured) >= 3:
                tags.add("remove_defender")
        if captured:
            guards[move.to_square] = {t for t in before.attacks(move.to_square)
                                      if (p := before.piece_at(t)) and p.color != me
                                      and _val(p) >= 3}

        fork = is_fork(before, move)
        line = _line_tactics(after, move.to_square, me)
        disc = _discovered(before, after, move, me)
        if _attacks_pinned(after, move.to_square, me):
            line = line | {"pin"}
        tags |= line
        if fork:
            tags.add("fork")
        if disc or len(after.checkers()) >= 2:
            tags.add("discovered_attack")
        if captured and i == 0 and (not before.attackers(not me, move.to_square)
                                    or _val(captured) > _val(mover)) and _val(captured) >= 3:
            tags.add("free_piece")
        if move.promotion:
            tags.add("promotion")
        if after.is_check() and not after.is_checkmate() and i == 0 and (
                fork or line or _wins_something(before, after, move, me) or len(moves) > 1):
            tags.add("check_attack")
        strong = (after.is_check() or fork or line or captured and _val(captured) >= 3
                  or _wins_something(before, after, move, me))
        if mover.piece_type == chess.BISHOP and strong:
            tags.add("bishop_attack")
        if mover.piece_type == chess.KNIGHT and strong:
            tags.add("knight_attack")
        if after.is_checkmate():
            tags.add("mate_in_1" if solver_moves == 1 else "mate_in_2")
            if mover.piece_type in (chess.ROOK, chess.QUEEN) and _back_rank(after, move.to_square):
                tags.add("back_rank_mate")
            if mover.piece_type == chess.KNIGHT and _smothered(after):
                tags.add("knight_attack")
            tags.discard("check_attack")   # the mate is the idea
        board = after
    return [k for k, *_ in CATALOG if k in tags]


# ------------------------------------------------------------------ storage

def backfill(batch: int = 500) -> int:
    """Tag own puzzles that don't have strategies yet (new rows are tagged by
    the generator; this covers puzzles made before strategies existed)."""
    rows = db.rows("SELECT id, fen, solution FROM puzzles WHERE strategies IS NULL LIMIT ?", (batch,))
    if not rows:
        return 0
    with db.tx() as conn:
        for r in rows:
            tags = classify(r["fen"], json.loads(r["solution"]))
            conn.execute("UPDATE puzzles SET strategies=? WHERE id=?", (json.dumps(tags), r["id"]))
    return len(rows) + (backfill(batch) if len(rows) == batch else 0)


_drills: list[dict] | None = None


def academy_drills() -> list[dict]:
    """Every Academy drill shaped like a puzzle, with its strategy tags."""
    global _drills
    if _drills is None:
        from ..learn import curriculum, verified_drills
        out = []
        for t in curriculum():
            if t["id"] not in DRILL_TRACKS:
                continue
            for l in t["lessons"]:
                for d in verified_drills(l):      # Stockfish-checked drills only
                    n = d["n"]
                    tags = set(classify(d["fen"], d["solution"])) | set(LESSON_STRATEGIES.get(l["id"], []))
                    if not tags:
                        continue
                    out.append({
                        "id": None, "key": f"{l['id']}#{n}", "fen": d["fen"],
                        "solution": d["solution"], "steps": d["steps"],
                        "themes": [], "phase": None,
                        "difficulty": l.get("level", 1) + 1, "source": "academy",
                        "explanation": d.get("explain"), "hint": d.get("hint"),
                        "game_id": None, "rival": None, "reps": 0,
                        "lesson_id": l["id"], "lesson_title": l["title"],
                        "level": l.get("level", 1),
                        "strategies": [k for k, *_ in CATALOG if k in tags],
                    })
        _drills = out
    return _drills

"""Puzzle verification: no puzzle reaches Nirvaan until Stockfish agrees with it.

Every puzzle (from his games, Game detective, rival prep, Academy drills)
goes through `Checker.check()` before it can be shown. The rules, at a fixed
search depth on a fresh hash and one thread (so the same puzzle always gets
the same answer):

1. The position is legal, the line is legal, and it ends on his move.
2. Each of his moves in the answer must be sound: as good as the engine's best
   move in expected score (win %). When there is a short forced mate, only an
   equally fast mate counts; in long technique mates (queen or rook mates),
   any move that keeps a forced mate not much slower counts. A move that fails
   is never taught: at move 1 the puzzle is rejected, later the line is cut
   short before it.
3. Other moves that are just as good (within EQUAL_WP win-% points and
   EQUAL_CP centipawns, or an equally fast mate) are accepted too: he is never
   told a move is wrong when it is just as good. If he plays one, the puzzle
   counts as solved ("that works too").
   An alternative must also win at least as much material as the puzzle's own
   line (along the engine's line for it, captures resolved), because when one
   side is far ahead the engine calls almost every move equal, and "that works
   too" for a move that ignores a free piece would teach the wrong thing.
4. Moves that keep a clearly good position (within GOOD_WP, and not much less
   material; when there is a short forced mate, only other mates) are "good": the board says "good move, but not the one we're
   looking for" instead of "not that one".
5. Each opponent reply in the line must be the opponent's best defence (or
   very close). A line that relies on a weak reply is cut before that reply.
6. For puzzles from his games, the move he actually played must be clearly
   worse than the answer (by PLAYED_WP win-% points, or it missed a forced
   mate); otherwise "you played X, the strongest move was Y" would scold a
   good move.
7. A first move that is an underpromotion (the board can't ask which piece)
   rejects the puzzle. Puzzles from games must not have more than MAX_FIRST
   equally good first moves, or they aren't really puzzles.

Results are stored with VERSION; raising VERSION re-checks everything.
"""
from __future__ import annotations

import math
from dataclasses import dataclass, field

import chess
import chess.engine

from .. import config

VERSION = 1
DEPTH = 20             # search depth for every check
TIME_CAP = 8.0         # seconds per search, a safety cap on slow machines
MULTIPV = 6
EQUAL_WP = 4.0         # win-% points: within this of the best move = equally good...
EQUAL_CP = 50          # ...and within this many centipawns, for the "also correct" set
                       # (win % flattens out when one side is far ahead, so on its own
                       # it would call nearly every move "best")
GOOD_WP = 15.0         # within this (but not equal): "good, but not the one we want"
DEFENSE_WP = 4.0       # an opponent reply is fine within this of the best defence...
DEFENSE_CP = 100       # ...or within this many centipawns
LONG_MATE = 5          # a forced mate this long is technique (queen/rook mates)
DECISIVE_CP = 1000     # ...where a non-mate score this big also still wins
PLAYED_WP = 10.0       # his game move must be this much worse to call it a mistake
MAX_FIRST = 3          # game puzzles: at most this many equally good first moves
MATE_KEY = 100000


class NoEngine(RuntimeError):
    """Stockfish isn't installed: nothing can be verified, so nothing is shown."""


def wp(score: chess.engine.Score) -> float:
    """Expected score 0-100 for the side the score belongs to (lichess curve)."""
    m = score.mate()
    if m is not None:
        return 100.0 if m > 0 else 0.0
    cp = max(-1000, min(1000, score.score()))
    return 50 + 50 * (2 / (1 + math.exp(-0.00368208 * cp)) - 1)


def key(score: chess.engine.Score) -> int:
    """Total order: faster mates best, being mated later better than sooner."""
    return score.score(mate_score=MATE_KEY)


def mate_slack(n: int) -> int:
    return max(3, n // 2)


def _mate_ok(s: chess.engine.Score, best: chess.engine.Score) -> bool:
    """Compare against a best score that is a forced mate (either way)."""
    bm, sm = best.mate(), s.mate()
    if bm > 0:
        if bm >= LONG_MATE:                 # technique: any forced mate not much slower,
            if sm is None:                  # or a crushing score whose mate is just too
                return s.score() >= DECISIVE_CP     # deep to see at this depth
            return 0 < sm <= bm + mate_slack(bm)
        return sm == bm                     # short mate: only an equally fast mate
    # every move gets mated: the longest resistance (with slack when it's long)
    if sm is None or sm > 0:
        return True
    return -sm >= -bm - (mate_slack(-bm) if -bm >= LONG_MATE else 0)


def equal(s: chess.engine.Score, best: chess.engine.Score) -> bool:
    """Strict: is s just as good as best (accept it as correct too)?"""
    if best.mate() is not None:
        return _mate_ok(s, best)
    if s.mate() is not None:
        return s.mate() > 0
    return wp(s) >= wp(best) - EQUAL_WP and s.score() >= best.score() - EQUAL_CP


def sound(s: chess.engine.Score, best: chess.engine.Score) -> bool:
    """Can this be taught as the answer? Same expected result as the best move
    (win %), and the mate rules when there is a forced mate."""
    if best.mate() is not None:
        return _mate_ok(s, best)
    return wp(s) >= wp(best) - EQUAL_WP


def defends(r: chess.engine.Score, best: chess.engine.Score) -> bool:
    """Is the opponent's reply r as good a defence as his best one?"""
    if best.mate() is not None or r.mate() is not None:
        return equal(r, best)
    return wp(r) >= wp(best) - DEFENSE_WP or r.score() >= best.score() - DEFENSE_CP


@dataclass
class Result:
    status: str                         # ok | trimmed | rejected
    solution: list[str]
    steps: list[dict] = field(default_factory=list)   # per solver move: {accept, good}
    goal: str | None = None             # "mate" if the line ends in checkmate, else "best"
    final_wp: float | None = None       # his expected score after the last move (0-100)
    note: str = ""

    @property
    def ok(self) -> bool:
        return self.status in ("ok", "trimmed")

    def as_dict(self) -> dict:
        return {"status": self.status, "solution": self.solution, "steps": self.steps,
                "goal": self.goal, "final_wp": self.final_wp, "note": self.note}


def _reject(solution, note) -> Result:
    return Result(status="rejected", solution=list(solution), note=note)


def _queenish(u: str) -> bool:
    """The board can't ask which piece to promote to: it always makes a queen."""
    return len(u) == 4 or u.endswith("q")


class Checker:
    """One Stockfish process; use as a context manager."""

    def __init__(self, path: str | None = None, depth: int = DEPTH, threads: int = 1):
        path = path or config.find_engine()
        if not path:
            raise NoEngine("Stockfish not found")
        self.depth = depth
        self._e = chess.engine.SimpleEngine.popen_uci(path)
        try:
            self._e.configure({"Threads": threads, "Hash": 64})
        except chess.engine.EngineError:
            pass
        self.name = self._e.id.get("name", "stockfish")

    def close(self):
        try:
            self._e.quit()
        except Exception:
            pass

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        self.close()

    @property
    def label(self) -> str:
        return f"{self.name} d{self.depth} v{VERSION}"

    # ------------------------------------------------------------ engine
    def _limit(self):
        return chess.engine.Limit(depth=self.depth, time=TIME_CAP)

    def _lines(self, board: chess.Board, n: int) -> dict[str, chess.engine.Score]:
        """Scores (for the side to move) of its n best moves. A fresh game each
        time (clears the hash), so a position always gets the same answer."""
        n = max(1, min(n, board.legal_moves.count()))
        infos = self._e.analyse(board, self._limit(), multipv=n, game=object())
        if isinstance(infos, dict):
            infos = [infos]
        out = {}
        self._pvs = {}
        for info in infos:
            if info.get("pv") and "score" in info:
                out[info["pv"][0].uci()] = info["score"].pov(board.turn)
                self._pvs[info["pv"][0].uci()] = info["pv"]
        return out

    def _score_of(self, board: chess.Board, move: chess.Move) -> chess.engine.Score:
        info = self._e.analyse(board, self._limit(), root_moves=[move], game=object())
        return info["score"].pov(board.turn)

    def _best_set(self, board: chess.Board):
        """(lines, best, accept, good). accept = moves just as good as the best,
        widening the search until that set is complete."""
        n = MULTIPV
        total = board.legal_moves.count()
        while True:
            lines = self._lines(board, n)
            best = max(lines.values(), key=key)
            accept = [u for u, s in lines.items() if equal(s, best)]
            if len(accept) < len(lines) or len(lines) >= total:
                break
            n = min(total, n * 3)
        if best.mate() is not None and 0 < best.mate() < LONG_MATE:
            # a short forced mate: only a (slower) mate is "good", never a quiet move
            good = [u for u, s in lines.items() if u not in accept and (s.mate() or 0) > 0]
        else:
            good = [u for u, s in lines.items()
                    if u not in accept and wp(s) >= wp(best) - GOOD_WP]
        return lines, dict(self._pvs), best, accept, good

    def _clearly_worse(self, board: chess.Board, played: chess.Move, answer: chess.Move) -> bool:
        p, a = self._score_of(board, played), self._score_of(board, answer)
        if a.mate() is not None and a.mate() > 0:
            return not _mate_ok(p, a)            # missing a forced mate is a real miss
        return wp(p) < wp(a) - PLAYED_WP

    # ------------------------------------------------------------ the check
    def check(self, fen: str, solution: list[str], goal: str | None = None,
              max_first: int | None = None, played: str | None = None) -> Result:
        """Verify one puzzle. goal="mate" requires the line to end in checkmate.
        max_first: reject if more than this many first moves are equally good.
        played: the move he played in the game here, which must be a real mistake."""
        try:
            board = chess.Board(fen)
        except ValueError as e:
            return _reject(solution, f"bad FEN: {e}")
        if not board.is_valid():
            return _reject(solution, f"illegal position ({board.status()!r})")
        if board.is_game_over():
            return _reject(solution, "position is already over")
        if not solution:
            return _reject(solution, "empty solution")
        try:
            moves = [chess.Move.from_uci(u) for u in solution]
        except ValueError:
            return _reject(solution, "solution is not UCI")

        kept: list[str] = []
        steps: list[dict] = []
        trimmed = ""
        i = 0
        while i < len(moves):
            move = moves[i]
            u = move.uci()
            if move not in board.legal_moves:
                if i == 0:
                    return _reject(solution, f"move 1 ({u}) is illegal")
                trimmed = f"move {i + 1} is illegal"
                break
            if not _queenish(u):
                if i == 0:
                    return _reject(solution, "needs an underpromotion the board can't ask for")
                trimmed = "underpromotion"
                break

            # --- his move: must be sound; collect what else is just as good
            mates = [m.uci() for m in board.legal_moves if _mates(board, m)]
            if mates:
                lines = self._lines(board, MULTIPV)
                accept = mates
                good = []                   # missing a mate in one is never "good"
                ok = u in mates
            else:
                lines, pvs, best, accept, good = self._best_set(board)
                ok = u in accept
                if not ok:
                    # double-check with dedicated searches of both moves before
                    # judging (multi-line scores can be off for lower lines)
                    best_move = chess.Move.from_uci(max(lines, key=lambda x: key(lines[x])))
                    ok = sound(self._score_of(board, move), self._score_of(board, best_move))
                    if ok:
                        accept.append(u)
                        if u in good:
                            good.remove(u)
            if not ok:
                if i == 0:
                    return _reject(solution, f"{u} isn't the best move (engine prefers {accept[0]})")
                trimmed = f"move {i + 1} ({u}) isn't best"
                break
            accept = [x for x in accept if _queenish(x)]
            accept.remove(u)
            if not mates:
                # alternatives must win as much material as the puzzle's line
                # within the same number of moves; "good" ones get two plies
                # more (a check first, then the capture) and a pawn of slack
                rest = len(moves) - i
                target = material_after(board, moves[i:])
                for x in list(accept):
                    if material_after(board, pvs.get(x, [chess.Move.from_uci(x)])[:rest]) < target:
                        accept.remove(x)
                        good.insert(0, x)
                good = [x for x in good
                        if material_after(board, pvs.get(x, [chess.Move.from_uci(x)])[:rest + 2]) >= target - 1]
            accept.insert(0, u)
            good = [x for x in good if _queenish(x)]
            if i == 0 and max_first and len(accept) > max_first:
                return _reject(solution, f"not a real puzzle: {len(accept)} moves are equally good")
            if i == 0 and played and played != u:
                pm = chess.Move.from_uci(played) if len(played) in (4, 5) else None
                if pm in board.legal_moves and not self._clearly_worse(board, pm, move):
                    return _reject(solution, f"the move played in the game ({played}) was fine too")
            elif i == 0 and played == u:
                return _reject(solution, "the move played in the game was the answer")
            if i == 0 and played:
                good = [x for x in good if x != played]   # his game move was the mistake
            kept.append(u)
            steps.append({"accept": accept, "good": good})
            board.push(move)
            if i == len(moves) - 1 or board.is_game_over():
                break

            # --- the opponent's reply: must be (close to) his best defence
            reply = moves[i + 1]
            if reply not in board.legal_moves:
                trimmed = f"reply {reply.uci()} is illegal"
                break
            dlines = self._lines(board, MULTIPV)
            best_d = max(dlines.values(), key=key)
            r = dlines.get(reply.uci()) or self._score_of(board, reply)
            if not defends(r, best_d):
                trimmed = f"reply {reply.uci()} isn't the best defence"
                break
            if i + 2 >= len(moves):
                break                       # line ended on a reply: dropped below
            kept.append(reply.uci())
            board.push(reply)
            i += 2

        if len(kept) % 2 == 0:              # must end on his move
            kept = kept[:-1]
        steps = steps[:(len(kept) + 1) // 2]
        if not kept:
            return _reject(solution, trimmed or "nothing left after checking")

        end = chess.Board(fen)
        for x in kept:
            end.push(chess.Move.from_uci(x))
        if end.is_checkmate():
            final, reached = 100.0, "mate"
        else:
            s = self._lines(end, 1)
            final = 100 - wp(next(iter(s.values()))) if s else 50.0
            reached = "best"
        if goal == "mate" and reached != "mate":
            return _reject(solution, f"should end in mate but doesn't ({trimmed or 'no mate'})")
        status = "trimmed" if kept != list(solution) else "ok"
        return Result(status=status, solution=kept, steps=steps, goal=reached,
                      final_wp=round(final, 1), note=trimmed)


VALUES = {chess.PAWN: 1, chess.KNIGHT: 3, chess.BISHOP: 3, chess.ROOK: 5, chess.QUEEN: 9}


def _material(board: chess.Board, color: bool) -> int:
    return sum(v * (len(board.pieces(p, color)) - len(board.pieces(p, not color)))
               for p, v in VALUES.items())


def _qsearch(board: chess.Board, alpha: int, beta: int, depth: int = 6) -> int:
    """Material for the side to move once the captures on the board play out."""
    if board.is_checkmate():
        return -100
    stand = _material(board, board.turn)
    if depth == 0 or stand >= beta:
        return stand
    alpha = max(alpha, stand)
    for m in board.generate_legal_captures():
        board.push(m)
        score = -_qsearch(board, -beta, -alpha, depth - 1)
        board.pop()
        if score >= beta:
            return score
        alpha = max(alpha, score)
    return alpha


def material_after(board: chess.Board, line) -> int:
    """Material for the side to move on `board` after playing `line` (legal
    prefix only) and resolving the captures left hanging."""
    b = board.copy(stack=False)
    me = b.turn
    for m in line:
        if isinstance(m, str):
            m = chess.Move.from_uci(m)
        if m not in b.legal_moves:
            break
        b.push(m)
    q = _qsearch(b, -1000, 1000)
    return q if b.turn == me else -q


def _mates(board: chess.Board, move: chess.Move) -> bool:
    if not board.gives_check(move):
        return False
    board.push(move)
    try:
        return board.is_checkmate()
    finally:
        board.pop()

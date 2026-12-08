"""The kid page's Promotion march: effort turned into a pawn's walk.

His pawn steps forward one rank for each piece of real practice, and at the
eighth rank it promotes; the promoted piece joins his collection and a new
pawn starts. Steps are derived from records the app already keeps, never
stored separately, so the march survives a new device or a cleared browser:

- a practice day: a day with at least PUZZLE_DAY_MIN puzzles finished
  (finished counts, with or without help: effort, not accuracy)
- a lesson: each Academy lesson completed
- a detective case: each lost game he reviewed himself (kid_reviewed_at)

Speed and rating never move the pawn.
"""
from __future__ import annotations

from .. import config, db, util

STEPS_PER_MARCH = 6                       # rank 2 to rank 8
LADDER = ["N", "B", "R", "Q"]             # what each promotion becomes, in turn
PUZZLE_DAY_MIN = 3


def _puzzle_day_min() -> int:
    return max(1, min(PUZZLE_DAY_MIN, int(config.get("puzzle_daily_target") or PUZZLE_DAY_MIN)))


def summary() -> dict:
    need = _puzzle_day_min()
    today = util.now_iso()[:10]
    day_rows = db.rows(
        """SELECT substr(attempted_at, 1, 10) AS day, COUNT(DISTINCT puzzle_id) AS n
           FROM puzzle_attempts WHERE completed=1 GROUP BY day""")
    puzzle_days = sum(1 for r in day_rows if r["n"] >= need)
    lessons = db.scalar("SELECT COUNT(*) FROM learn_progress") or 0
    reviews = db.scalar("SELECT COUNT(*) FROM games WHERE kid_reviewed_at IS NOT NULL") or 0
    steps = puzzle_days + lessons + reviews

    promotions = steps // STEPS_PER_MARCH
    collected = {p: 0 for p in LADDER}
    for i in range(promotions):
        collected[LADDER[i % len(LADDER)]] += 1
    into_march = steps % STEPS_PER_MARCH
    puzzles_today = next((r["n"] for r in day_rows if r["day"] == today), 0)
    return {
        "steps": steps,
        "per_march": STEPS_PER_MARCH,
        "rank": 2 + into_march,                      # where the pawn stands now
        "to_promotion": STEPS_PER_MARCH - into_march,
        "promotions": promotions,
        "next_piece": LADDER[promotions % len(LADDER)],
        "collected": collected,
        "sources": {"puzzle_days": puzzle_days, "lessons": lessons, "reviews": reviews},
        "puzzle_day_min": need,
        "today": {
            "puzzles": puzzles_today >= need,
            "lessons": db.scalar(
                "SELECT COUNT(*) FROM learn_progress WHERE completed_at LIKE ?", (today + "%",)) or 0,
            "reviews": db.scalar(
                "SELECT COUNT(*) FROM games WHERE kid_reviewed_at LIKE ?", (today + "%",)) or 0,
        },
    }

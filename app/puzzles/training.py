"""Strategy training: pick ideas (forks, pins, discovered attacks...) and get
puzzles that use them, his own recent mistakes first, Academy drills after.

His own-game puzzles keep their ids, so attempts go through the normal
/puzzles/{id}/attempt call (spaced repetition, the march, badges). Academy
drills have no id: they are extra practice and are not scored.
"""
from __future__ import annotations

import json
import random

from .. import db
from . import scheduler, strategies
from .verified import P_SHOWN

OWN = f"p.rival IS NULL AND p.source != 'rival_prep' AND {P_SHOWN}"   # his games, verified


def _clean(keys) -> list[str]:
    if isinstance(keys, str):
        keys = keys.split(",")
    return [k for k in (x.strip() for x in keys or []) if k in strategies.LABELS]


def _own_rows(keys: list[str]) -> list[dict]:
    strategies.backfill()
    where = " OR ".join("p.strategies LIKE ?" for _ in keys)
    return db.rows(
        f"""SELECT p.* FROM puzzles p LEFT JOIN games g ON g.id = p.game_id
            WHERE {OWN} AND ({where})
            ORDER BY p.retired, g.played_at DESC, p.lapses DESC, p.ply""",
        [f'%"{k}"%' for k in keys])


def _label(tags: list[str], keys: list[str]) -> str | None:
    hit = next((k for k in keys if k in tags), None) or next(iter(tags), None)
    return strategies.LABELS.get(hit) if hit else None


def catalog() -> list[dict]:
    """Every strategy with how many puzzles he can train on: from his own
    games (and how many of those he hasn't mastered yet) and from the Academy."""
    strategies.backfill()
    mine: dict[str, dict] = {}
    for r in db.rows(
            f"""SELECT p.strategies, p.retired, g.played_at FROM puzzles p
                LEFT JOIN games g ON g.id = p.game_id WHERE {OWN}"""):
        for k in json.loads(r["strategies"] or "[]"):
            m = mine.setdefault(k, {"mine": 0, "open": 0, "last_played": None})
            m["mine"] += 1
            m["open"] += 0 if r["retired"] else 1
            if r["played_at"] and (m["last_played"] or "") < r["played_at"]:
                m["last_played"] = r["played_at"]
    academy: dict[str, int] = {}
    for d in strategies.academy_drills():
        for k in d["strategies"]:
            academy[k] = academy.get(k, 0) + 1
    out = []
    for key, label, emoji, blurb in strategies.CATALOG:
        m = mine.get(key, {"mine": 0, "open": 0, "last_played": None})
        out.append({"id": key, "label": label, "emoji": emoji, "blurb": blurb,
                    **m, "academy": academy.get(key, 0)})
    return out


def training_set(keys, limit: int = 8, source: str = "all") -> list[dict]:
    """Puzzles for the chosen strategies (any of them): his own unmastered
    mistakes from the most recent games first, then mastered ones, then
    Academy drills (easiest level first) to fill the set."""
    keys = _clean(keys)
    if not keys:
        return []
    limit = max(1, min(20, int(limit or 8)))
    own = [scheduler._public(p) | {"strategies": json.loads(p["strategies"] or "[]")}
           for p in _own_rows(keys)]
    chosen = own[:limit]
    if source != "mine" and len(chosen) < limit:
        drills = [d for d in strategies.academy_drills() if set(keys) & set(d["strategies"])]
        random.shuffle(drills)
        drills.sort(key=lambda d: d["level"])
        chosen += [dict(d) for d in drills[: limit - len(chosen)]]
    for p in chosen:
        p["label"] = _label(p["strategies"], keys)
    return scheduler._with_games(chosen)


def mistakes(keys, limit: int = 10) -> list[dict]:
    """His recent game moments where the chosen strategy was the winning
    idea, newest game first, each playable on its own."""
    keys = _clean(keys)
    if not keys:
        return []
    strategies.backfill()
    rows = db.rows(
        f"""SELECT p.* FROM puzzles p JOIN games g ON g.id = p.game_id
            WHERE {OWN}
              AND ({" OR ".join("p.strategies LIKE ?" for _ in keys)})
            ORDER BY g.played_at DESC, p.ply LIMIT ?""",
        [f'%"{k}"%' for k in keys] + [max(1, min(30, int(limit or 10)))])
    out = []
    for p in scheduler._with_games(
            [scheduler._public(r) | {"strategies": json.loads(r["strategies"] or "[]"),
                                     "retired": r["retired"]} for r in rows]):
        p["label"] = _label(p["strategies"], keys)
        p["move_number"] = int(p["fen"].split()[5]) if len(p["fen"].split()) > 5 else None
        p["mastered"] = bool(p.pop("retired"))
        out.append(p)
    return out

"""Check every Academy drill with Stockfish and write app/learn/verified_drills.json.

The Academy serves only drills listed in that manifest with a matching hash
(app/learn/__init__.py), so a drill that is added or edited stays hidden until
this has been run again and it passes. The test suite fails if the manifest is
missing a drill or out of date.

    python -m tools.verify_curriculum            # check all drills, write the manifest
    python -m tools.verify_curriculum --check    # exit 1 if any drill fails or is unlisted
    python -m tools.verify_curriculum --update   # re-check only new or edited drills
    python -m tools.verify_curriculum vision-en-prise#3 ...   # just these (no write)
"""
from __future__ import annotations

import json
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from app.learn import MANIFEST_PATH, curriculum, drill_hash  # noqa: E402
from app.puzzles import verify  # noqa: E402


def all_drills():
    for t in curriculum():
        for l in t["lessons"]:
            for n, d in enumerate(l.get("drills", [])):
                yield f"{l['id']}#{n}", d


def main(argv: list[str]) -> int:
    check_only = "--check" in argv
    only = {a for a in argv if not a.startswith("--")}
    drills = [(k, d) for k, d in all_drills() if not only or k in only]
    out, bad = {}, []
    if "--update" in argv and MANIFEST_PATH.exists():
        old = json.loads(MANIFEST_PATH.read_text())
        if old.get("rules_version") == verify.VERSION:
            keep = old.get("drills", {})
            out = {k: keep[k] for k, d in drills if k in keep and keep[k]["hash"] == drill_hash(d)}
            drills = [(k, d) for k, d in drills if k not in out]
    t0 = time.time()
    with verify.Checker() as c:
        for k, d in drills:
            r = c.check(d["fen"], d["solution"], d.get("goal"))
            line = f"{k:40} {r.status:9} {' '.join(r.solution)}"
            if r.note:
                line += f"   ({r.note})"
            print(line, flush=True)
            if not r.ok:
                bad.append(k)
                continue
            if r.status == "trimmed":
                bad.append(k)          # the curriculum should hold the verified line
            out[k] = {"hash": drill_hash(d), **r.as_dict()}
        label = c.label
    print(f"\n{len(drills)} drills in {time.time() - t0:.0f}s; problems: {bad or 'none'}")
    if only or check_only:
        return 1 if bad else 0
    MANIFEST_PATH.write_text(json.dumps(
        {"rules_version": verify.VERSION, "engine": label, "drills": out},
        indent=1, sort_keys=True) + "\n")
    print(f"wrote {MANIFEST_PATH.relative_to(ROOT)} ({len(out)} verified drills)")
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))

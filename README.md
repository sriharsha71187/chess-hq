# ♞ Nirvaan Chess Central

A complete chess coaching hub for Nirvaan — game memory, engine analysis,
personalized puzzles, rival preparation, tournament finder, and a road map
that works backwards from Grandmaster.

Everything runs locally on your Mac. His games are pulled from public APIs;
nothing is uploaded anywhere.

## Quick start (Mac)

```bash
brew install stockfish        # the analysis engine (one time)
cd chess-central
./run.sh                      # installs deps on first run, then serves
```

Then open:

- **http://localhost:8425** — parent/coach dashboard
- **http://localhost:8425/kid** — Nirvaan's view (bookmark on his device)

First session: hit **Sync games** on the Overview tab. Games download from
Lichess (`nirvaan0421`) and Chess.com (`flyingspider9211`), analysis starts
automatically, and the
dashboard fills in as the engine works through his games. Several Stockfish
workers run in parallel (auto-sized to your CPU; `analysis_workers` in config
overrides), the Overview button shows live progress with a time estimate, and
if the server restarts mid-backlog it picks up where it left off on its own —
the backlog only has to happen once, after which each new game is analyzed
within moments of syncing.

## What's inside

| Area | What it does |
|---|---|
| **Overview** | Ratings across NWSRS / USCF / Lichess / Chess.com, rating-progress chart, top insights |
| **Progress dashboard** | On Overview: 27 tracked areas (board vision, tactics, game phases, openings, time & temperament, results, effort & habits), each with a 12-month trend, last-90-days value vs the 90 days before, an improving/slipping arrow, "See games" drill-down and the Academy lesson that fixes it. Plus "Did the lessons work?" — mistake rate before vs after each finished lesson |
| **Insights** | Engine-derived strengths, weaknesses, and opportunities with the evidence behind each — phase leaks, motif patterns (hanging pieces, missed forks), conversion problems, time trouble, tilt sessions, color gaps. Windowed to recent form by default (last 90 days, selectable) so last year's habits don't dilute this month's coaching |
| **Games** | Every synced game with per-move analysis; click one for its key moments and what should have been played |
| **Openings** | Score by opening family for each color — plus his real repertoire mined from his own games: the lines he actually plays, plain-English "left book" findings (where he runs out of known moves and what it costs), and a repertoire trainer that drills the repeated positions where his habitual move leaks |
| **Puzzles** | Generated from his own mistakes and missed tactics, with spaced repetition weighted toward current weaknesses. Every puzzle is checked by Stockfish before he can see it (see *Puzzle accuracy* below) |
| **Academy** 🎓 | A complete curriculum — 8 tracks, 44 lessons, 119 drills covering board vision, checkmates, tactics, defense, openings, endgames, strategy, and tournament habits. Every drill has been checked by Stockfish and only drills that pass are shown (see *Puzzle accuracy*); lessons pair concept text with animated example boards and interactive drills, track progress, and link to matching chess.com Premium practice areas. Every mistake the engine flags links straight to the lesson that fixes it — from game details, insights, and the kid-mode Game detective |
| **Rival prep** | Add a regular opponent → head-to-head record, their opening repertoire, their habitual mistakes, and prep puzzles that drill the punishments |
| **Tournaments** | NWSRS/NW Chess + US Chess events near Seattle/Eastside, national scholastic championships, rating-capped online arenas; track interested → registered → played |
| **AI Coach** ✨ | Claude-powered coaching layer (see below): per-game commentary, weekly reports, ask-the-coach chat, rival pep talks |
| **GM Roadmap** | Seven-stage ladder from today's rating to the title chase, with a study plan and weekly rhythm for the current stage |
| **Journal** | Coach's notes that persist — tournament observations, goals, lessons |
| **OTB games** ♟ | Type or paste any over-the-board game (full PGN or just the moves) on the Games tab — or **snap a photo of the scoresheet** and the AI coach reads the handwriting into moves (python-chess verifies every move; you review before saving). Either way it flows through the exact same engine analysis, puzzles, and insights as online games |
| **Weekly rhythm** | The roadmap's weekly plan is now a live checklist on Overview — several items check themselves off from real data (puzzle days, losses reviewed, games played, OTB play) |
| **Game detective** 🕵️ | Guided loss review in kid mode: after each analyzed loss, he's taken to the exact moment the game turned and asked to find the better move — completing it marks the game reviewed |
| **Kid mode** | Puzzle-first, effort-based praise, days-practiced tracking, "My chess powers" — 14 kid-friendly skills from the progress dashboard (lines always go up when he improves; a dip shows as "your next mission" with a Practice button, never "slipping"; parent-only numbers like tilt stay off his screen), badges — encouraging, zero jargon |
| **Pawn march** ♟ | The default kid-page look. His buddy Pip is a pawn on his own board: every day of puzzles (3 or more finished), every lesson and every Game-detective case moves it one rank up the e-file. On the eighth rank it promotes (knight, bishop, rook, queen, then round again) and the new piece joins his army on the back rank. Steps are counted on the server from records the app already keeps (`app/coach/march.py`), so they survive a new device; ratings and speed never count. "Switch to the classic look" at the bottom of *My army* brings back the original page (per device), and a button on the classic page switches back. See `DESIGN.md` |
| **Coach packet** 🖨 | One button on Overview → a clean printable page (save as PDF) with ratings, recent form, the engine's read, his repertoire and where it leaks, rivals, and journal notes — everything a human coach wants before a lesson |
| **Backups** | A dated copy of the database lands in `data/backups/` automatically each day the app starts (2 weeks kept, manual "Back up now" in Settings) |

## The AI Coach (Claude integration)

The deterministic layer (Stockfish + the database) is the source of truth about
chess facts; Claude turns those facts into coaching language. It only ever sees
structured data the app computed and is instructed never to invent moves or
numbers.

**Setup:** put your Anthropic API key in **Settings → Anthropic API key** (it is
stored only in local `config.json`, which is gitignored) or export
`ANTHROPIC_API_KEY`. Get a key at [platform.claude.com](https://platform.claude.com).

**What it does:**

- **Game commentary** — on any analyzed game: a candid section for the coach and
  a warm, simple section for Nirvaan (his section also appears in kid mode).
  Turn on `llm_auto_commentary` in config to write it automatically after each
  analysis run.
- **Weekly report** (AI Coach tab) — a one-page readout: headline, what
  happened, what's working, the one thing to fix and how to train it, tournament
  readiness, and a note to read aloud.
- **Ask the coach** (AI Coach tab) — chat grounded in a live snapshot of his
  games, insights, motif counts, ratings, and puzzle stats.
- **Rival pep talk** — turns a scout report into a game plan + a pre-game pep
  talk (never trash-talk).
- **Scoresheet scanner** — photograph a handwritten tournament scoresheet and
  Claude transcribes it into moves. Nothing is trusted blindly: python-chess
  replays every move, keeps only the legal prefix, flags anything doubtful,
  and you review the movetext before the game is saved.

**Model & cost:** defaults to `claude-opus-5` (changeable in Settings). Server-side
refusal fallbacks are enabled, so rare safety-classifier declines transparently
retry on Anthropic's recommended fallback model. Rough cost at Opus pricing: a
few cents per game commentary, ~5-10¢ per weekly report or chat exchange.
Results are cached in the database (regenerate with the ⟳ links / `force=true`).

## Configuration

`app/config.py` holds defaults (player names, usernames, NWSRS ID `TBKBF05U`,
USCF ID `33201208`, Seattle/Eastside city list). Anything you change in
**Settings** is saved to `config.json`. The database lives at `data/chess.db`
(SQLite) — copy that one file to back up all history, notes, and puzzle
progress.

## Always on — use it like a website (recommended)

One command makes the app permanently available at home, GeoBee-Quest-style —
no terminal, ever again:

```bash
cd chess-central
./install-always-on.sh
```

That registers it with macOS (launchd): the server starts when the Mac starts,
restarts itself if it ever crashes, and is reachable from **every device on
your home wifi** at `http://<your-mac's-name>.local:8425` (the installer
prints your exact URLs). Don't also run `./run.sh` manually while it's
installed — the port is already taken. Undo anytime with
`./install-always-on.sh off`.

**Make it an app icon.** Both views are installable web apps: open the URL in
Safari on the iPad/iPhone → Share → **Add to Home Screen**. Nirvaan's page
(`/kid`) installs as "Chess HQ" with a rocket icon and opens full-screen like
a native app; the parent dashboard installs as "Chess Central" with a knight.

**Set a Parent PIN first** in Settings — with a PIN set, the parent dashboard
shows a lock screen and the kid view stays open. Secrets (the API key, the PIN
itself) are never sent back to the browser after saving.

The PIN is a courtesy gate for a shared family network, not real security —
don't expose the port beyond your home wifi. (Unlike GeoBee Quest, this app
can't live on GitHub Pages: it has a server side — Stockfish, his game
database, your API key — that belongs on your own Mac, not on a public site.
If you ever want access *away* from home, install [Tailscale](https://tailscale.com)
free on the Mac and the iPad and the same URLs work from anywhere, privately.)

## Keeping it fresh automatically (optional)

Sync on a schedule with launchd, same pattern as your other agents — or just
press Sync when he's played. A minimal cron alternative:

```bash
# crontab -e — sync every evening at 8pm (server must be running)
0 20 * * * curl -s -X POST http://localhost:8425/api/sync > /dev/null
```

## Puzzle accuracy

The app should never teach a wrong move, so **no puzzle reaches him until Stockfish
agrees with it** — puzzles from his games, rival prep, repertoire drills, the Game
detective and every Academy drill. The rules are in `app/puzzles/verify.py`:

- each move of the answer must be as good as Stockfish's best move (a forced mate
  must be the fastest one; long queen/rook mates may be a little slower);
- every other move that is just as good is accepted too ("That works too!"), and
  moves that are good but not the answer get "Good move, but not the one we're
  looking for" — never "wrong";
- the opponent's replies in the line must be his best defence, or the line is cut
  short before the weak reply;
- for puzzles from his games, the move he actually played must really have been a
  mistake;
- chip labels ("Find the mate", "Win material", "Fork!") are dropped when the
  checked answer doesn't live up to them.

New puzzles stay hidden until a background checker has passed them (`app/puzzles/verified.py`;
the parent Puzzles page says how many were checked, shortened or removed). Without
Stockfish nothing new is shown. The Academy is checked ahead of time:
`python -m tools.verify_curriculum --update` re-checks new or edited drills and writes
`app/learn/verified_drills.json`; a drill not in that file (or edited since) isn't shown,
and the test suite fails until the file is current. Raising `VERSION` in `verify.py`
re-checks every stored puzzle with the new rules.

## Tests

```bash
cd chess-central && ./.venv/bin/python -m pytest tests/ -q
```

76 offline tests cover the annotation pipeline, motif detection, puzzle
generation/uniqueness, spaced repetition, badges, sync record mapping, the
API surface, engine provenance and re-analysis, OTB game entry, the weekly
rhythm, loss review, secrets redaction, the PIN gate, and the full Academy
curriculum. No network or Stockfish needed (a built-in 2-ply engine stands in);
when Stockfish is installed, `tests/test_puzzle_verification.py` also re-checks real
positions, including the wrong drills the checker caught.

## Moving this to its own repository

The app is fully self-contained in this directory:

```bash
# on github.com: create an empty private repo "nirvaan-chess-central", then
git clone --no-checkout https://github.com/sriharsha71187/autotrade-v2.git tmp
cd tmp && git checkout claude/nirvaan-chess-central-gvfbbg -- chess-central
cd chess-central && git init && git add -A && git commit -m "Nirvaan Chess Central"
git remote add origin git@github.com:sriharsha71187/nirvaan-chess-central.git
git push -u origin main
```

(or simply copy the `chess-central/` folder into a fresh clone of the new repo)

## Notes & limitations

- **OTB rating scrapers** (NWSRS, US Chess) and the tournament scrapers are
  best-effort HTML parsing — sites change. When a scrape fails the app keeps
  the last-known values and the seeded PNW tournament calendar, and you can
  add events manually.
- **Engine settings**: `engine_movetime_ms` (default 350ms/position) trades
  speed for depth. For a scholastic player's games it is already far stronger
  than needed to find every real mistake.
- **Rival scouting** analyzes up to ~12 of the rival's recent games with a
  quick engine pass; re-scout before a big event for fresh data.

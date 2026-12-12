# Design

Chess HQ (`/kid`) has two looks. **Pawn march** is the default; **Classic** is the original kid page. The switch is at the bottom of *My army* ("Switch to the classic look"), and the classic page has a button that switches back. The choice is per device (`localStorage["chq.look"]`) and never touches progress. The parent dashboard (`/`) shares the palette and type; see *Parent & coach* below.

## Pawn march (`static/css/kidquest.css`, `static/js/kidquest.js`)

**Thesis.** Effort you can see on a chessboard. His buddy Pip, a gold pawn with a face, stands on the e-file of his own board. Every real piece of practice moves Pip one rank. On the eighth rank Pip promotes and the new piece joins his army on the back rank. Rating, speed and win/loss never move him.

**Where the steps come from** (`app/coach/march.py`, returned as `march` in `/kid/home`):
- a day with at least 3 finished puzzles (or the daily target, if lower);
- every lesson completed;
- every Game-detective case closed from the kid page (`games.kid_reviewed_at`).

Six steps make one march: e2 to e8. Promotions go knight, bishop, rook, queen, then round again. The pieces fill b1, c1, a1, d1, g1, f1, h1; after seven, the rest are shown as reserves. Everything is computed from records the app already keeps, so a new device shows the same march. The browser remembers only which steps it has already animated (`chq.march.seen`) and the day's plan (`chq.questday`).

**Structure**
- **March (home).** The HUD shows his name, days practiced this week as seven squares (a soft streak, not a chain) and total wins. Next to it are the board and a panel:
  - Pip's speech bubble, holding the one big **Start** button;
  - a six-pip "To promotion" meter;
  - "Today's moves": Puzzles, then Game detective (when a case is waiting), then today's lesson. The lesson is the current mission's lesson if there is one. Each move carries a "+1 step" tag and turns "Stepped" when it is done.
  - the coach's note sheet and the coach line.
- **A move is a level.** It runs the same puzzle player, detective and lesson views as the classic page. It ends on a level-clear card where Pip cheers, then "Back to my march". Stars are for habits: one for finishing, one for solving every position without "Show me", and one for getting at least half right on the first try.
- **Academy.** Shows lessons done, the track rooms, and today's pick tagged. It opens the same track and lesson views.
- **Puzzles.** A dock tab (March, Puzzles, Academy, My army). Every puzzle here comes from his own games (never rival prep). It shows how many are mastered, a big button for today's set (or "Play more from my games" once today's step is done), "Practice a pattern" cards for each mistake type (hanging piece, forks, mates…) with a mastered bar, and "Replay a game", which plays one game's puzzles in move order. Sets come from `/puzzles/mine` and `/puzzles/practice`, and attempts use the same `/puzzles/{id}/attempt`, so spaced repetition and the march count them like the daily set. The Puzzles move on the march is always listed once he has any own-game puzzles; after it's stepped it stays tappable and opens this room. Each puzzle names its game: "From your game vs coolkid42 · Nov 28" or "A chance you missed vs …".
- **Train a strategy** (in Puzzles, `static/js/training.js`). Thirteen ideas he can tap to pick, one or several: forks, pins, skewers, discovered attacks, remove the defender, bishop attack, knight attack, free pieces, checks that win, mate in 1, mate in 2+, back-rank mate, promote a pawn. Each card says how many puzzles come from his own games, or "Academy puzzles" if he hasn't missed one in a game yet. "Start training" plays up to 8: his own unmastered mistakes from the most recent games first, then mastered ones, then Academy drills, easiest level first. "Your recent mistakes" lists the moments from his games for the chosen ideas, each playable on its own. The choice is remembered per device (`chq.train.pick`). The parent dashboard's Puzzles page has the same picker, plus "Only puzzles from his games".
  - Tags come from `app/puzzles/strategies.py`, which reads the solution line with python-chess: it tags a fork only if the move attacks two targets, a pin only if a piece is stuck in front of the king or a bigger piece (or a pinned piece is attacked), a back-rank mate only if his own pieces block the king's escape squares. They're stored in `puzzles.strategies`, set by the generator for new puzzles and backfilled on first use for old ones. Academy drills get the same tags plus their lesson's topic.
  - His own puzzles go through `/puzzles/{id}/attempt`, so they count for spaced repetition and the march. Academy drills are extra practice and aren't scored.
- **My army.** Shows the back rank, where each step came from, missions with Practice buttons, "My chess powers" sparklines, the trophy shelf, and the switch to Classic.

**Signature moment.** Back on the march after a level, Pip hops up the file one rank per new step. When a step reaches e8, he walks to the goal square and glows. The **Promotion!** card shows the new piece. "Into my army" drops the piece onto its back-rank square, and a new Pip rises on e2.

**Palette**
- Warm tournament-hall paper `#f7f3ea` with warm ink `#23201a`.
- The board: tournament green and cream, `#7fa66a` and `#f4f1e4`, with a1 dark. Violet `#7c3aed` (the Chess HQ icon) is used only for the one thing to press: Start, the next move, and the current dock tab.
- Gold `#ffc928` for Pip, footprints, promotion and the goal square.
- A correct answer is green with a check, and "Getting stronger" is green. Right and wrong are never shown by colour alone.
- Shared tokens (`--page`, `--accent`, `--board-light`…) are remapped under `body.ui-quest`, so reused views join the look.

**Type.** Lilita One for game lettering. Andika, designed for early readers, for anything he reads. Chess pieces use the system chess glyphs: white pieces have an ink outline, and the next piece waits as a faint gold glyph on e8.

**Controls.** A 2.5px ink outline and a solid lower edge (`0 4px 0 ink`) that sinks 3px on press. Tap targets are at least 48px. Hover effects apply only on fine pointers.

**Motion**
- Strong ease-out `cubic-bezier(.23,1,.32,1)` for entrances; ease-in-out for Pip's walk, about 520ms per hop.
- Stars stagger at 160ms. The sheet uses the iOS drawer curve.
- Screens fade (opacity only), because a transform would capture the fixed dock.
- Under `prefers-reduced-motion`, the walk and all loops stop and only the promotion card appears.

**Art.** Pip is inline SVG. There are no image assets. Emoji appear only as content (track icons, badges, missions).

## Classic (`static/css/style.css`, `static/js/kid.js`)
The original page is unchanged, apart from a button at the bottom that switches back to the pawn march.

## Parent & coach (`static/css/hq.css`, `overview()` in `static/js/app.js`)

**Thesis.** A weekly brief, not a stats wall. It answers what parents and coaches ask, in this order: is he practicing, is he improving beyond wins and rating, what to work on next, which games to go over, and what's coming up. That follows ChessKid's parent report card (activity first), coach dashboards (rating trend, games analysed, recurring error tags) and parent guidance that warns against judging only by wins and rating points.

**This week (home)**
- *Practice*: days practiced in the last 7 days, puzzles today against the target, a mirror of his pawn march (same `march` data as the kid page), and the weekly rhythm checklist.
- *Improving?*: four headline ratings with their 90-day change, then the habits that predict results (blunders, hanging pieces, tactics found, converting wins, losses on time) with a trend and sparkline, and the improving/slipping/steady tally.
- *Work on next*: up to two slipping areas (biggest change first), then the engine's recurring mistakes, each linked to its Academy lesson.
- *Games to go over*: the Game-detective queue, with the turning move, the better move and the motif.
- *Coming up*: the next four tournaments that aren't skipped.
- *Everything we track*: the full progress dashboard and the rating history, loaded when the drawer opens.

**Navigation.** Grouped as Progress, Training, Competition and Coaching under "This week".

**Look.** The kid page's paper, ink, board green, gold and violet, with Lilita One for headings and scoreboard numbers. Body text stays in the system UI face for density. Buttons have a 2px ink outline and a 3px lower edge (lighter than the kid page). Violet marks only the primary action and the active section. A dark theme (tournament hall at night) follows the system setting or the Light / dark toggle.

## Puzzle feedback (`static/js/puzzles.js`, every look)

Every puzzle arrives with `steps` from the Stockfish check (`app/puzzles/verify.py`): for each of his moves, the moves that are just as good (`accept`) and the ones that are good but not the answer (`good`). The board answers honestly:
- the answer, or any move just as good: solved ("That works too — just as strong!" for an alternative);
- a good move that isn't the answer: "Good move! But it's not the one we're looking for — try again", with no shake-the-head wording;
- anything else: the usual gentle nudge ("Not that one — look again").

He is never told a move is wrong when it is as good as the answer. The parent Puzzles page carries one line under the tiles: how many puzzles Stockfish has checked, is checking, shortened and removed, or a warning that new puzzles are paused because Stockfish isn't installed.

# Product
<!-- impeccable:product-schema 1 -->

## Platform
web

## Users
- **Primary:** Nirvaan, a 7-year-old (2nd grade) tournament chess player (NWSRS / USCF scholastic events, rated online on Lichess and Chess.com). He uses "Chess HQ" (`/kid`) on an iPad, installed to the home screen, in short daily sessions. Early reader, fast tapper, loves the game itself.
- **Secondary:** his parent, who runs the parent dashboard (`/`) on the same home server: insights, rival prep, tournaments, AI coach. The parent decides what the kid page asks of him; the kid page never shows parent-only numbers.

## Product Purpose
Daily chess practice that comes from his own games. Puzzles are generated from his real mistakes and missed tactics and scheduled with spaced repetition; the Game detective walks him back to the moment a lost game turned; the Academy (8 tracks, 44 lessons, 119 engine-verified drills) teaches the pattern behind each recurring mistake. Success: he practices most days because he wants to, his engine-measured habits improve (fewer hanging pieces, more tactics found), and he walks into tournaments calm.

## Positioning
A private coach built on one child's games, not a generic puzzle feed. Every puzzle has a reason ("from your game vs coolkid42"), every mistake links to the lesson that fixes it, and the motivation model is effort-based by design.

## Operating Context
- Daily set: `puzzle_daily_target` puzzles (5 by default), due reviews first, then fresh ones weighted to current weaknesses.
- Game detective: analyzed losses with a decisive turning point; finishing one marks the game reviewed.
- Academy lessons: concept text, animated examples, drills; completion is tracked per lesson.
- "My chess powers": 14 kid-friendly skills with 12-month trends (growing / next mission / steady / locked), plus 15 badges.
- Runs on a Mac on the home network (FastAPI + SQLite + Stockfish); the kid page is static ES modules served with no-cache.

## Capabilities and Constraints
- Plain HTML/CSS/vanilla ES modules, no build step. Shared modules (`board.js`, `puzzles.js`, `academy.js`) also serve the parent dashboard; changes there must be additive.
- The API is product truth: `/kid/home`, `/kid/progress`, `/puzzles/daily`, `/puzzles/{id}/attempt`, `/review/queue`, `/learn`, `/learn/lesson/{id}/complete`. A UI redesign must not change scoring or scheduling.
- The classic kid page must stay one tap away.

## Brand Commitments
- Name: **Chess HQ** (installed icon is a rocket on violet `#7c3aed`).
- Effort praise, never talent praise ("You checked the whole board!"). Dips are "your next mission", never "slipping". No rating rocket, no leaderboard against other kids, softer streaks (days practiced this week, not an all-or-nothing chain), rival prep stays off his screen (Chess Central review, Aug 2026).

## Evidence on Hand
- Chess Central Review artifact (Aug 15 2026): motivation advice above; kid_pin unused; iPad reachability fixed by the always-on installer.
- Reference capture (Dec 2026, unslop snapshot): ChessKid home and puzzle screens. Observed: a mascot pawn in a speech bubble ("Your Move as White"), two currency counters (stars, gems) in the sidebar, captured-material bars per side, a single big Skip button, green board-world palette, characters made of chess pieces.
- Lichess, Chess.com and Chessable refused automated capture (403 / Cloudflare); their public mechanics are known but were not observed this session: Lichess Learn (stages per piece, 1–3 stars per exercise), Puzzle Storm (timed run, combo bonus), Puzzle Streak (one miss ends the run), Chess.com Puzzle Rush (3 strikes, timed or survival), daily puzzle streaks, Chessable MoveTrainer (spaced-repetition review counts).
- No usage statistics beyond one child; none may be invented.

## Product Principles
1. One clear next thing: a fast tapper should land on today's practice in one tap.
2. Every puzzle is his: show where it came from.
3. Effort is the score: reward finishing, trying again and not guessing, never raw talent or speed.
4. Gamify the habit, not the rating.
5. Never lose progress: the UI only reads and writes through the existing API.

## Accessibility & Inclusion
Early reader: big type, short words, 48px+ targets, drag or tap to move, reduced motion respected, right/wrong never shown by colour alone.

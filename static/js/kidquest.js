// Chess HQ — the "Promotion" look (default for Nirvaan's page).
//
// His buddy is a pawn on his own board. Every piece of real practice (a day
// of puzzles, a lesson, a game-detective case) moves it one rank up the
// e-file; on the eighth rank it promotes, and the new piece takes its place
// in his army on the back rank. The march is computed by the server from
// records the app already keeps (/kid/home → march), so it can't be lost
// with a browser; only "which steps have I already watched" is device-local.
//
// It owns no chess logic: puzzles, reviews and lessons go through the same
// API calls and players as the classic page, which stays one tap away.
import { get, post, el, fmtDate } from "./api.js";
import { openLesson, trackView } from "./academy.js";
import { PuzzlePlayer, THEME_LABELS } from "./puzzles.js";
import { sparkline } from "./charts.js";

const LOOK_KEY = "chq.look";
const DAY_KEY = "chq.questday";
const SEEN_KEY = "chq.march.seen";
let main = null, classic = null, navigate = null;
const reduced = () => window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
const plural = (n, w) => `${n} ${w}${n === 1 ? "" : "s"}`;
const wait = (ms) => new Promise(r => setTimeout(r, ms));

const PIECE = {
  N: { name: "Knight", glyph: "♞" }, B: { name: "Bishop", glyph: "♝" },
  R: { name: "Rook", glyph: "♜" }, Q: { name: "Queen", glyph: "♛" }, K: { name: "King", glyph: "♚" },
};
// where each promoted piece stands in his army, in the order they arrive
const ARMY_SLOTS = ["b1", "c1", "a1", "d1", "g1", "f1", "h1"];
const LADDER = ["N", "B", "R", "Q"];

export function on() {
  try { return localStorage.getItem(LOOK_KEY) !== "classic"; } catch (e) { return true; }
}
function applyBody() { document.body.classList.toggle("ui-quest", on()); }
export function setLook(look) {
  try { localStorage.setItem(LOOK_KEY, look === "classic" ? "classic" : "quest"); } catch (e) { /* private mode */ }
  applyBody();
  if (look === "classic") setDock(null);
}
export function init(o) { ({ main, classic, navigate } = o); applyBody(); }

function screen(name, dockKey = null) {
  document.body.dataset.screen = name;
  main.innerHTML = "";
  main.classList.remove("q-enter"); void main.offsetWidth; main.classList.add("q-enter");
  window.scrollTo(0, 0);
  setDock(dockKey);
}

// ---------------------------------------------------------------- today's plan
// Which lesson to suggest and whether a detective case exists are fixed at the
// day's first visit (device-local); whether each is DONE comes from the server.
function dayKey() { const d = new Date(); return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`; }
function loadDay() {
  let d = null;
  try { d = JSON.parse(localStorage.getItem(DAY_KEY) || "null"); } catch (e) { d = null; }
  if (!d || d.day !== dayKey() || !d.v2) d = { day: dayKey(), v2: 1, plan: null };
  return d;
}
function saveDay(d) { try { localStorage.setItem(DAY_KEY, JSON.stringify(d)); } catch (e) { /* ignore */ } }
function makePlan(home, learn, prog, daily) {
  const all = learn.tracks.flatMap(t => t.lessons.map(l => ({ ...l, track: t })));
  const byId = (id) => all.find(l => l.id === id);
  const mission = (prog?.missions || []).find(m => m.lesson && byId(m.lesson.lesson_id) && !byId(m.lesson.lesson_id).done);
  let pick = mission ? byId(mission.lesson.lesson_id) : null;
  if (!pick) pick = all.find(l => !l.done && l.level === learn.recommended_level) || all.find(l => !l.done) || all[0];
  return {
    puzzles: daily.length > 0 || home.solved_today > 0,
    detective: home.review_queue > 0,
    lesson: pick ? { id: pick.id, title: pick.title, track: pick.track.id,
      mission: mission ? { emoji: mission.emoji, title: mission.title } : null } : null,
  };
}
function tasks(plan, m, mine) {
  const out = [];
  // Puzzles from his own games are always on the list once he has any, even
  // if the day's plan was made before the first games were analysed. When
  // today's step is done the row stays open: it leads to the Puzzles room.
  if (plan.puzzles || mine?.total > 0) out.push({ id: "puzzles", n: "Puzzles",
    sub: m.today.puzzles ? "Stepped! Tap to play more from your games" : `Finish ${m.puzzle_day_min} or more from your games`,
    done: m.today.puzzles, more: () => puzzleRoom(),
    say: "Let's march! Finish your puzzles and I step forward.", go: playPuzzles });
  if (plan.detective || m.today.reviews) out.push({ id: "detective", n: "Game detective", sub: "Find where your game turned",
    done: m.today.reviews > 0, say: "Detective time! Let's find where your game turned.", go: playDetective });
  if (plan.lesson) out.push({ id: "lesson", n: plan.lesson.mission ? `Mission: ${plan.lesson.mission.title}` : "Lesson",
    sub: plan.lesson.title, done: m.today.lessons > 0, say: `New trick to learn: ${plan.lesson.title}.`, go: () => playLesson() });
  return out;
}

// ---------------------------------------------------------------- art
// Pip, the pawn buddy. Drawn, not an emoji, so he can look around and hop.
function buddySvg(cls = "") {
  return `<svg class="buddy ${cls}" viewBox="0 0 120 150" aria-hidden="true">
    <ellipse cx="60" cy="143" rx="40" ry="6" class="b-shadow"/>
    <path d="M20,141 Q20,121 40,118 L80,118 Q100,121 100,141 Z" class="b-body"/>
    <path d="M38,120 Q45,98 49,80 L71,80 Q75,98 82,120 Z" class="b-body"/>
    <rect x="38" y="70" width="44" height="13" rx="6.5" class="b-body"/>
    <circle cx="60" cy="42" r="30" class="b-body"/>
    <ellipse cx="47" cy="29" rx="8" ry="5" class="b-shine"/>
    <g class="b-eyes"><ellipse cx="49" cy="45" rx="4.5" ry="6" class="b-eye"/><ellipse cx="71" cy="45" rx="4.5" ry="6" class="b-eye"/>
      <circle cx="50.5" cy="42.5" r="1.6" class="b-glint"/><circle cx="72.5" cy="42.5" r="1.6" class="b-glint"/></g>
    <circle cx="41" cy="55" r="5" class="b-cheek"/><circle cx="79" cy="55" r="5" class="b-cheek"/>
    <path d="M51,57 Q60,66 69,57" class="b-mouth"/>
  </svg>`;
}
const sqXY = (sq) => ({ x: (sq.charCodeAt(0) - 97) * 12.5, y: (8 - +sq[1]) * 12.5 });
function armyList(m) {
  const out = [];
  for (let i = 0; i < m.promotions; i++) out.push(LADDER[i % LADDER.length]);
  return out;
}

// His board: king on e1, the army on the back rank, Pip on the e-file.
function marchBoard(m) {
  const wrap = el("div", { class: "mb" });
  const grid = el("div", { class: "mb-grid", "aria-hidden": "true" });
  for (let r = 8; r >= 1; r--) for (let f = 0; f < 8; f++) {
    const sq = "abcdefgh"[f] + r;
    const c = el("div", { class: `mb-sq ${(f + r) % 2 ? "d" : "l"}${sq === "e8" ? " goal" : ""}` });
    if (f === 0) c.append(el("span", { class: "mb-coord r" }, String(r)));
    if (r === 1) c.append(el("span", { class: "mb-coord f" }, "abcdefgh"[f]));
    grid.append(c);
  }
  wrap.append(grid);
  // footprints on the squares already walked this march
  for (let r = 2; r < m.rank; r++) {
    const { x, y } = sqXY("e" + r);
    wrap.append(el("span", { class: "mb-step", style: `left:${x}%;top:${y}%` }));
  }
  // the next piece waits, faint, on e8
  const g = sqXY("e8");
  wrap.append(el("span", { class: "mb-ghost", style: `left:${g.x}%;top:${g.y}%` }, PIECE[m.next_piece].glyph));
  // the army: king plus every promoted piece in its slot
  const army = armyList(m);
  const k = sqXY("e1");
  wrap.append(el("span", { class: "mb-pc king", style: `left:${k.x}%;top:${k.y}%` }, PIECE.K.glyph));
  army.slice(0, ARMY_SLOTS.length).forEach((p, i) => {
    const { x, y } = sqXY(ARMY_SLOTS[i]);
    wrap.append(el("span", { class: "mb-pc", "data-slot": String(i), style: `left:${x}%;top:${y}%` }, PIECE[p].glyph));
  });
  const at = sqXY("e" + m.rank);
  const pip = el("div", { class: "mb-pip", style: `left:${at.x}%;top:${at.y}%` });
  pip.innerHTML = buddySvg();
  wrap.append(pip);
  wrap.setAttribute("role", "img");
  wrap.setAttribute("aria-label", `Your pawn is on e${m.rank}. ${plural(m.to_promotion, "step")} until it becomes a ${PIECE[m.next_piece].name}. Your army has ${plural(army.length + 1, "piece")}.`);
  return wrap;
}

// ---------------------------------------------------------------- chrome
const ICON = {
  march: `<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="6" r="3"/><path d="M10 9h4M9.5 11h5l1 7h-7z"/><path d="M7 21h10"/></svg>`,
  academy: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2 9l10-5 10 5-10 5z"/><path d="M6 11v5c3 2.5 9 2.5 12 0v-5"/><path d="M22 9v6"/></svg>`,
  puzzles: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 20h9l-1-3c2-2 2.5-5 1-8-1.5-3-5-4.5-8-3l-3 3 1 2 2-1 1 1-3 4z"/><path d="M6 20h12"/></svg>`,
  army: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 4h10v5a5 5 0 0 1-10 0z"/><path d="M7 6H4a3 3 0 0 0 3 4M17 6h3a3 3 0 0 1-3 4"/><path d="M12 14v4M8 21h8M9 18h6"/></svg>`,
};
function setDock(active) {
  let dock = document.getElementById("q-dock");
  if (!active) { dock?.remove(); return; }
  if (!dock) {
    dock = el("nav", { id: "q-dock", class: "q-dock", "aria-label": "Main" });
    const b = (k, icon, label, fn) => {
      const btn = el("button", { "data-dock": k, onclick: fn });
      btn.innerHTML = `${icon}<span>${label}</span>`;
      return btn;
    };
    dock.append(b("march", ICON.march, "March", () => home()), b("puzzles", ICON.puzzles, "Puzzles", () => puzzleRoom()),
      b("academy", ICON.academy, "Academy", () => academy()),
      b("army", ICON.army, "My army", () => armyScreen()));
    document.body.append(dock);
  }
  dock.querySelectorAll("button").forEach(btn => {
    const onNow = btn.dataset.dock === active;
    btn.classList.toggle("on", onNow);
    if (onNow) btn.setAttribute("aria-current", "page"); else btn.removeAttribute("aria-current");
  });
}
function hud(hm) {
  return el("header", { class: "q-hud" },
    el("div", { class: "q-me" },
      el("span", { class: "q-me-text" }, el("b", {}, hm.name),
        el("small", {}, `${hm.practiced_days_7} of 7 days this week`)),
      el("span", { class: "q-week", "aria-hidden": "true" },
        ...Array.from({ length: 7 }, (_, i) => el("i", { class: i < hm.practiced_days_7 ? "on" : "" })))),
    el("div", { class: "q-counters" },
      el("span", { class: "q-count", title: "Total wins" },
        el("span", { "aria-hidden": "true" }, "🏆 "), String(hm.total_wins), el("span", { class: "sr" }, " wins"))));
}
function sheet(title, body, from) {
  const wrap = el("div", { class: "q-sheet-wrap" });
  const close = () => {
    document.removeEventListener("keydown", onKey);
    wrap.classList.add("closing");
    setTimeout(() => wrap.remove(), reduced() ? 0 : 180);
    if (from?.isConnected) from.focus();
  };
  const onKey = (e) => { if (e.key === "Escape") close(); };
  const shut = el("button", { class: "go" }, "Got it");
  shut.addEventListener("click", close);
  wrap.append(el("div", { class: "q-sheet", role: "dialog", "aria-modal": "true", "aria-label": title },
    el("div", { class: "q-sheet-grip", "aria-hidden": "true" }), el("h2", {}, title), body, shut));
  wrap.addEventListener("click", (e) => { if (e.target === wrap) close(); });
  document.addEventListener("keydown", onKey);
  document.body.append(wrap);
  shut.focus();
}

// ---------------------------------------------------------------- the march (home)
export async function home() {
  if (!on()) return classic();
  const [hm, learn, prog, mine] = await Promise.all([
    get("/kid/home"), get("/learn"), get("/kid/progress").catch(() => null),
    get("/puzzles/mine").catch(() => null)]);
  const m = hm.march;
  const d = loadDay();
  if (!d.plan) {
    const daily = await get("/puzzles/daily").catch(() => []);
    d.plan = makePlan(hm, learn, prog, daily);
    saveDay(d);
  }
  const ts = tasks(d.plan, m, mine);
  const next = ts.find(t => !t.done);
  let seen = null;
  try { seen = JSON.parse(localStorage.getItem(SEEN_KEY) || "null"); } catch (e) { seen = null; }
  const gained = seen == null ? 0 : Math.max(0, m.steps - seen);
  try { localStorage.setItem(SEEN_KEY, JSON.stringify(m.steps)); } catch (e) { /* ignore */ }

  screen("march", "march");
  main.append(hud(hm));

  const board = marchBoard(m);
  const walked = m.per_march - m.to_promotion;
  const pips = el("div", { class: "q-pips", role: "img", "aria-label": `${walked} of ${m.per_march} steps` },
    ...Array.from({ length: m.per_march }, (_, i) => el("i", { class: i < walked ? "on" : "" })));
  const goBtn = el("button", { class: "go big", id: "q-go" }, next ? "Start ▶" : "Academy ▶");
  goBtn.addEventListener("click", () => (next ? next.go() : academy()));
  const bubble = el("div", { class: "q-say" },
    el("p", { class: "q-say-main" }, next ? next.say : "That's all today's moves. I'm one tired pawn! See you tomorrow."),
    el("p", { class: "q-say-sub" }, m.to_promotion === 1
      ? `One more step and I become a ${PIECE[m.next_piece].name}!`
      : `${m.to_promotion} more steps and I become a ${PIECE[m.next_piece].name}.`),
    goBtn);
  const list = el("ol", { class: "q-moves", "aria-label": "Today's moves" },
    ts.map((t, i) => {
      const st = t.done ? "done" : t === next ? "next" : "wait";
      const row = el("li", { class: `q-move ${st}` },
        el("span", { class: "q-move-n", "aria-hidden": "true" }, t.done ? "✓" : String(i + 1)),
        el("span", { class: "q-move-text" }, el("b", {}, t.n), el("small", {}, t.sub)),
        el("span", { class: "q-move-step" }, t.done ? "Stepped" : "+1 step"));
      const act = t.done ? t.more : t.go;
      if (act) {
        if (t.done) row.classList.add("more");
        row.tabIndex = 0; row.setAttribute("role", "button");
        row.addEventListener("click", () => act());
        row.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); act(); } });
      }
      return row;
    }));
  const side = el("section", { class: "q-panel" },
    bubble,
    el("div", { class: "q-meter" }, el("span", {}, "To promotion"), pips),
    el("h2", { class: "q-h" }, "Today's moves"), list);
  if (hm.game_note) {
    const nb = el("button", { class: "q-note-btn" }, "📜 Coach's note on your last game");
    nb.addEventListener("click", () => sheet("About your last game", el("p", { class: "q-note-text" }, hm.game_note), nb));
    side.append(nb);
  }
  side.append(el("p", { class: "q-coachline" }, hm.coach_note.replace(/^Coach says:\s*/, "")));
  main.append(el("div", { class: "q-march" }, el("div", { class: "q-board-col" }, board), side));

  if (gained > 0) animateSteps(board, m, gained);
}

// Signature moment: Pip walks up the file for each new step; reaching the
// eighth rank he promotes and the new piece takes its slot in the army.
// Offsets are relative to where the pawn is drawn now (its current rank).
async function animateSteps(board, m, gained) {
  const pip = board.querySelector(".mb-pip");
  const fromSteps = m.steps - gained;
  const startRank = 2 + (fromSteps % m.per_march);
  const promoted = m.promotions - Math.floor(fromSteps / m.per_march);
  const sq = board.clientWidth / 8;
  const off = (rank) => `translateY(${(m.rank - rank) * sq}px)`;
  if (promoted <= 0) {
    if (reduced()) return;
    const frames = [{ transform: off(startRank) }];
    for (let r = startRank + 1; r <= m.rank; r++) {
      frames.push({ transform: `${off(r - 0.5)} translateY(${-sq * 0.4}px)` });
      frames.push({ transform: off(r) });
    }
    pip.animate(frames, { duration: 520 * (m.rank - startRank), delay: 350, easing: "cubic-bezier(0.45, 0, 0.25, 1)", fill: "backwards" });
    return;
  }
  const slots = board.querySelectorAll(".mb-pc[data-slot]");
  const newest = slots[Math.min(m.promotions, ARMY_SLOTS.length) - 1];
  if (reduced()) { promotionCard(m); return; }
  newest?.classList.add("hidden");
  await pip.animate([{ transform: off(startRank) }, { transform: off(8) }],
    { duration: 360 * Math.max(1, 8 - startRank), delay: 350, easing: "cubic-bezier(0.45, 0, 0.25, 1)", fill: "both" }).finished;
  pip.classList.add("promote");
  await wait(700);
  promotionCard(m, () => {
    pip.classList.remove("promote");
    pip.getAnimations().forEach(a => a.cancel());
    newest?.classList.remove("hidden");
    newest?.animate([{ transform: "translateY(-260%) scale(.4)", opacity: 0 }, { transform: "none", opacity: 1 }],
      { duration: 560, easing: "cubic-bezier(0.23, 1, 0.32, 1)" });
    pip.animate([{ transform: `${off(2)} scale(.2)`, opacity: 0 }, { transform: off(2), opacity: 1, offset: 0.3 }, { transform: "none" }],
      { duration: 400 + 360 * (m.rank - 2), delay: 200, easing: "cubic-bezier(0.45, 0, 0.25, 1)", fill: "backwards" });
  });
}
function promotionCard(m, after) {
  const army = armyList(m);
  const piece = PIECE[army[army.length - 1]];
  const wrap = el("div", { class: "q-promo-wrap" });
  const ok = el("button", { class: "go big" }, "Into my army ▶");
  const done = () => { wrap.classList.add("closing"); setTimeout(() => wrap.remove(), reduced() ? 0 : 200); after?.(); };
  ok.addEventListener("click", done);
  wrap.append(el("div", { class: "q-promo", role: "dialog", "aria-modal": "true", "aria-labelledby": "promo-h" },
    el("div", { class: "lc-ribbon" }, el("span", { id: "promo-h" }, "Promotion!")),
    el("div", { class: "q-promo-piece", "aria-hidden": "true" }, piece.glyph),
    el("p", { class: "q-promo-line" }, `Your pawn marched all the way and became a ${piece.name}!`),
    el("p", { class: "q-promo-sub" }, army.length <= ARMY_SLOTS.length
      ? `Your army has ${plural(army.length + 1, "piece")} now. A new pawn starts the next march.`
      : "Your back rank is full. Every new promotion joins the reserves."),
    ok));
  document.body.append(wrap);
  ok.focus();
}

// ---------------------------------------------------------------- levels
function levelShell(title, sub, { back: to = home, backLabel = "Back to the march" } = {}) {
  screen("level");
  const back = el("button", { class: "q-x", "aria-label": backLabel }, "✕");
  back.addEventListener("click", () => to());
  const box = el("div", { class: "q-level-card" });
  main.append(el("div", { class: "q-level-top" }, back,
    el("div", { class: "q-level-title" }, el("b", {}, title), sub ? el("small", {}, sub) : null)), box);
  return box;
}
const CLEAR_PRAISE = ["Your training is paying off!", "That's how tournament players practice!",
  "You kept looking until you found it!", "Brain muscles: stronger!"];
// Stars are for habits, not talent: one for finishing, one for solving every
// position himself (no "Show me"), one for getting most on the first try.
function levelClear(r, { title = "Level clear!", line = null, back = "Back to my march" } = {}) {
  const stars = r.total ? 1 + (r.solved === r.total ? 1 : 0) + (r.firstTry * 2 >= r.total ? 1 : 0) : 3;
  const btn = el("button", { class: "go big" }, `${back} ▶`);
  btn.addEventListener("click", r.done);
  const face = el("div", { class: "lc-buddy", "aria-hidden": "true" });
  face.innerHTML = buddySvg("cheer");
  return el("div", { class: "q-clear" },
    el("div", { class: "lc-ribbon" }, el("span", {}, title)),
    face,
    el("div", { class: "lc-stars", role: "img", "aria-label": `${stars} of 3 stars` },
      ...[0, 1, 2].map(k => el("span", { class: `lc-star${k < stars ? " on" : ""}`, style: `--k:${k}` }, "★"))),
    el("p", { class: "lc-line" }, line ?? `${r.solved} of ${r.total} solved · ${r.firstTry} on the first try`),
    el("p", { class: "lc-praise" }, CLEAR_PRAISE[Math.floor(Math.random() * CLEAR_PRAISE.length)]),
    btn);
}
async function playPuzzles() {
  const daily = await get("/puzzles/daily");
  // nothing due and nothing new today: keep practising the moments from his
  // games he's still learning, instead of an empty screen
  if (!daily.length) return playSet({ title: "Puzzles", sub: "More from your own games" }, { limit: 5 });
  const box = levelShell("Puzzles", "From your own games");
  new PuzzlePlayer(box, { kid: true, finishView: (r) => levelClear(r), onSetDone: () => home() }).start(daily);
}

// ---------------------------------------------------------------- Puzzles room
// Every puzzle here is a moment from one of his own games. He can practise one
// mistake pattern, or replay the mistakes from one game. Attempts go through
// the same API as the daily set, so they count for the march and for review.
const THEME_ICON = {
  missed_mate: "🎯", missed_capture: "💰", missed_fork: "🍴", missed_check_tactic: "⚡",
  moved_en_prise: "🛡️", left_piece_hanging: "👀", allowed_fork: "🔱", got_mated: "🏰", back_rank: "🧱",
};
const fromRoom = { back: () => puzzleRoom(), backLabel: "Back to puzzles" };
async function playSet({ title, sub, room = false }, params) {
  const box = levelShell(title, sub, room ? fromRoom : {});
  const q = new URLSearchParams(Object.entries(params).filter(([, v]) => v != null)).toString();
  const set = await get(`/puzzles/practice${q ? `?${q}` : ""}`);
  if (!set.length) {
    box.append(el("div", { class: "empty" }, "No puzzles here yet. Play some games and they'll show up!"));
    return;
  }
  const back = room ? puzzleRoom : home;
  new PuzzlePlayer(box, { kid: true,
    finishView: (r) => levelClear(r, room ? { back: "Back to puzzles" } : {}),
    onSetDone: () => back() }).start(set);
}
export async function puzzleRoom() {
  const [hm, mine] = await Promise.all([get("/kid/home"), get("/puzzles/mine").catch(() => null)]);
  screen("puzzles", "puzzles");
  const total = mine?.total || 0;
  const pct = total ? Math.round(100 * mine.mastered / total) : 0;
  main.append(el("section", { class: "q-head" },
    el("h1", {}, "Puzzles"),
    el("p", {}, "Every puzzle here is a moment from ", el("b", {}, "your own games"),
      ". Solve it now, and next time you'll spot it in a real game."),
    total ? el("div", { class: "q-ready" },
      el("div", { class: "q-ready-top" }, el("span", {}, "Puzzles mastered"), el("b", {}, `${mine.mastered} of ${total}`)),
      el("div", { class: "q-ready-bar", role: "progressbar", "aria-label": "Puzzles mastered",
        "aria-valuemin": "0", "aria-valuemax": "100", "aria-valuenow": String(pct) },
        el("i", { style: `width:${Math.max(2, pct)}%` }))) : null));
  if (!total) {
    main.append(el("div", { class: "empty" }, "Play some games! Your puzzles are made from the moments in them."));
    return;
  }
  const done = hm.march.today.puzzles;
  const today = el("button", { class: "go big q-today" },
    done ? "Play more from my games ▶" : `Today's puzzles ▶`);
  today.addEventListener("click", () => playPuzzles());
  main.append(el("div", { class: "q-today-wrap" }, today,
    el("p", { class: "q-sub" }, done
      ? "Today's step is done. Extra practice makes the patterns stick."
      : `Finish ${hm.march.puzzle_day_min} and your pawn steps forward.`)));

  const themes = (mine.themes || []).filter(t => THEME_LABELS[t.theme]);
  if (themes.length) {
    main.append(el("h2", { class: "q-h" }, "Practice a pattern"));
    const rooms = el("div", { class: "q-rooms" });
    for (const t of themes) {
      const label = THEME_LABELS[t.theme];
      const p = Math.round(100 * t.mastered / t.count);
      const b = el("button", { class: "q-room" },
        el("span", { class: "q-room-icon", "aria-hidden": "true" }, THEME_ICON[t.theme] || "♟"),
        el("span", { class: "q-room-text" }, el("b", {}, label),
          el("small", {}, `${plural(t.count, "puzzle")} from your games`),
          el("span", { class: "q-room-bar", "aria-hidden": "true" }, el("i", { style: `width:${p}%` })),
          el("small", { class: "q-room-count" }, `${t.mastered} of ${t.count} mastered${t.mastered === t.count ? " ✓" : ""}`)));
      b.addEventListener("click", () => playSet({ title: label, sub: "From your own games", room: true }, { theme: t.theme }));
      rooms.append(b);
    }
    main.append(rooms);
  }
  if (mine.games?.length) {
    main.append(el("h2", { class: "q-h" }, "Replay a game"),
      el("p", { class: "q-sub" }, "Go back to the moments that mattered, in the order they happened."));
    const list = el("div", { class: "q-missions" });
    for (const g of mine.games) {
      const go = el("button", { class: "go" }, "Replay ▶");
      go.addEventListener("click", () => playSet(
        { title: `vs ${g.opponent || "opponent"}`, sub: fmtDate(g.played_at), room: true },
        { game_id: g.game_id, limit: 20 }));
      list.append(el("div", { class: "q-mission q-game" },
        el("span", { class: "q-mission-icon", "aria-hidden": "true" }, "♟"),
        el("span", { class: "q-mission-text" }, el("b", {}, `vs ${g.opponent || "opponent"}`),
          el("small", {}, `${fmtDate(g.played_at)} · ${plural(g.count, "puzzle")}${g.mastered ? ` · ${g.mastered} mastered` : ""}`)),
        go));
    }
    main.append(list);
  }
}
let MOTIF_MAP = null;
async function playDetective() {
  const queue = await get("/review/queue");
  if (!queue.length) return home();
  if (MOTIF_MAP === null) { try { MOTIF_MAP = await get("/learn/motif-map"); } catch (e) { MOTIF_MAP = {}; } }
  const item = queue[0];
  const box = levelShell("Game detective", `vs ${item.opponent} · ${fmtDate(item.played_at)}`);
  const lesson = (item.motifs || []).map(t => MOTIF_MAP[t]).find(Boolean);
  const clue = el("div", { class: "q-clue" },
    el("span", { class: "q-clue-icon", "aria-hidden": "true" }, "🕵️"),
    el("p", {}, "Around move ", el("b", {}, String(item.move_number)),
      ", something went wrong. Can you find the better move?"));
  const pz = el("div");
  box.append(clue, pz);
  new PuzzlePlayer(pz, {
    kid: true,
    onFinished: async () => { try { await post(`/review/${item.game_id}/done`); } catch (e) { /* offline */ } },
    finishView: (r) => {
      const view = levelClear(r, { title: "Case closed!",
        line: r.solved ? "You found the better move!" : "Now you know the idea for next time." });
      if (lesson) {
        const lb = el("button", { class: "q-link" }, `Learn this pattern: ${lesson.title}`);
        lb.addEventListener("click", () => playLesson(lesson.lesson_id, lesson.title));
        view.append(lb);
      }
      return view;
    },
    onSetDone: () => home(),
  }).start([item.puzzle]);
}
async function playLesson(id = null, title = null) {
  const plan = loadDay().plan?.lesson;
  const lid = id || plan?.id;
  if (!lid) return academy();
  const today = !id || id === plan?.id;
  const box = levelShell(today && plan?.mission ? `Mission: ${plan.mission.title}` : "Lesson", title || plan?.title);
  await openLesson(box, navigate, lid, {
    embedded: true,
    finishView: (r) => levelClear(r, { title: "Lesson clear!" }),
    onDone: () => home(),
  });
}

// ---------------------------------------------------------------- Academy
export async function academy() {
  const learn = await get("/learn");
  const plan = loadDay().plan?.lesson;
  const pctDone = learn.lessons_total ? Math.round(100 * learn.lessons_done / learn.lessons_total) : 0;
  const LEVEL = { 1: "Rookie", 2: "Improver", 3: "Advanced" }[learn.recommended_level] || "Rookie";
  screen("academy", "academy");
  main.append(el("section", { class: "q-head" },
    el("h1", {}, "The Academy"),
    el("p", {}, "Every lesson you finish moves your pawn one step. Your level: ", el("b", {}, LEVEL)),
    el("div", { class: "q-ready" },
      el("div", { class: "q-ready-top" }, el("span", {}, "Lessons done"), el("b", {}, `${learn.lessons_done} of ${learn.lessons_total}`)),
      el("div", { class: "q-ready-bar", role: "progressbar", "aria-label": "Lessons done",
        "aria-valuemin": "0", "aria-valuemax": "100", "aria-valuenow": String(pctDone) },
        el("i", { style: `width:${Math.max(2, pctDone)}%` })))));
  if (!learn.tracks.length) { main.append(el("div", { class: "empty" }, "Lessons are on their way!")); return; }
  const rooms = el("div", { class: "q-rooms" });
  for (const t of learn.tracks) {
    const pick = plan && plan.track === t.id && !t.lessons.find(l => l.id === plan.id)?.done;
    const pct = t.total ? Math.round(100 * t.done / t.total) : 0;
    const room = el("button", { class: `q-room${pick ? " pick" : ""}` },
      pick ? el("span", { class: "q-room-tag" }, "Today's pick") : null,
      el("span", { class: "q-room-icon", "aria-hidden": "true" }, t.emoji),
      el("span", { class: "q-room-text" }, el("b", {}, t.title), el("small", {}, t.blurb),
        el("span", { class: "q-room-bar", "aria-hidden": "true" }, el("i", { style: `width:${pct}%` })),
        el("small", { class: "q-room-count" }, `${t.done} of ${plural(t.total, "lesson")}${t.done === t.total && t.total ? " ✓" : ""}`)));
    room.addEventListener("click", async () => {
      screen("track", "academy");
      await trackView(t, main, navigate);
    });
    rooms.append(room);
  }
  main.append(rooms);
}

// ---------------------------------------------------------------- My army
const POWER = {
  growing: ["growing", "Getting stronger"],
  mission: ["mission", "Next mission"],
  steady: ["steady", "Holding steady"],
  locked: ["locked", "Play more to unlock"],
};
export async function armyScreen() {
  const [hm, prog] = await Promise.all([get("/kid/home"), get("/kid/progress").catch(() => null)]);
  const m = hm.march;
  screen("army", "army");
  const army = armyList(m);
  main.append(el("section", { class: "q-head" },
    el("h1", {}, "My army"),
    el("p", {}, m.promotions
      ? `${plural(m.promotions, "promotion")} so far. Every step came from practice: ${plural(m.sources.puzzle_days, "puzzle day")}, ${plural(m.sources.lessons, "lesson")}, ${plural(m.sources.reviews, "detective case")}.`
      : "March your first pawn to the eighth rank to start your army.")));
  const rank = el("div", { class: "q-rank", role: "img",
    "aria-label": `Your back rank: the king and ${plural(Math.min(army.length, ARMY_SLOTS.length), "piece")}` });
  const slotOf = {};
  army.slice(0, ARMY_SLOTS.length).forEach((p, i) => { slotOf[ARMY_SLOTS[i]] = p; });
  for (const f of "abcdefgh") {
    const sq = f + "1";
    const p = sq === "e1" ? "K" : slotOf[sq];
    const nextSlot = ARMY_SLOTS[army.length] === sq;
    rank.append(el("div", { class: `q-rank-sq ${(f.charCodeAt(0) - 96) % 2 ? "d" : "l"}${nextSlot ? " next" : ""}` },
      p ? el("span", { class: "q-rank-pc" }, PIECE[p].glyph)
        : nextSlot ? el("span", { class: "q-rank-ghost" }, PIECE[m.next_piece].glyph) : null,
      el("small", {}, sq)));
  }
  main.append(rank);
  if (army.length > ARMY_SLOTS.length) main.append(el("p", { class: "q-sub" }, `Reserves: ${army.length - ARMY_SLOTS.length} more`));

  if (prog?.missions?.length) {
    main.append(el("h2", { class: "q-h" }, "Missions"));
    const ms = el("div", { class: "q-missions" });
    for (const x of prog.missions) {
      const go = el("button", { class: "go" }, "Practice ▶");
      go.addEventListener("click", () => (x.lesson ? playLesson(x.lesson.lesson_id, x.lesson.title) : puzzleRoom()));
      ms.append(el("div", { class: "q-mission" },
        el("span", { class: "q-mission-icon", "aria-hidden": "true" }, x.emoji),
        el("span", { class: "q-mission-text" }, el("b", {}, x.title), el("small", {}, x.help)), go));
    }
    main.append(ms);
  }
  if (prog?.skills?.length) {
    main.append(el("h2", { class: "q-h" }, "My chess powers"),
      el("p", { class: "q-sub" }, prog.growing
        ? `You're getting stronger at ${plural(prog.growing, "thing")}. Lines going up mean you're improving.`
        : "Keep playing: your power lines grow here."));
    const grid = el("div", { class: "q-powers" });
    for (const s of prog.skills) {
      const [cls, label] = POWER[s.status];
      const spark = el("div", { class: "q-spark" });
      grid.append(el("div", { class: `q-power ${cls}` },
        el("div", { class: "q-power-top" }, el("span", { class: "q-power-icon", "aria-hidden": "true" }, s.emoji), el("b", {}, s.title)),
        s.value != null ? el("div", { class: "q-power-val" }, String(s.value),
          el("small", {}, s.unit === "move #" ? "" : ` ${s.unit}`)) : null,
        spark, el("div", { class: "q-power-status" }, label)));
      if (s.series.length >= 2) {
        const pts = s.series.map(x => ({
          label: new Date(`${x.month}-15T00:00:00`).toLocaleDateString(undefined, { month: "short" }), value: x.value }));
        sparkline(spark, pts, { invert: s.lower_is_better, height: 36,
          color: s.status === "growing" ? "#2f9a4f" : "#7c3aed", unit: s.unit.startsWith("%") ? "%" : "" });
      }
    }
    main.append(grid);
  }
  const earned = hm.badges.filter(b => b.earned_at).length;
  main.append(el("h2", { class: "q-h" }, `Trophy shelf · ${earned} of ${hm.badges.length}`));
  main.append(el("div", { class: "q-shelf" }, hm.badges.map(b => el("div", { class: `q-badge${b.earned_at ? " earned" : ""}` },
    el("span", { class: "q-badge-icon", "aria-hidden": "true" }, b.emoji),
    el("b", {}, b.name), el("small", {}, b.earned_at ? fmtDate(b.earned_at) : b.how)))));
  const cl = el("button", { class: "q-classic" }, "Switch to the classic look");
  cl.addEventListener("click", () => { setLook("classic"); classic(); });
  main.append(cl);
}

// Strategy training picker, shared by Chess HQ (/kid) and the parent dashboard.
// Pick one or more ideas (forks, pins, discovered attacks...), then train on
// puzzles that use them: his own recent mistakes first, Academy drills after.
// It owns no chess logic; the caller plays sets with its own PuzzlePlayer.
import { get, el, fmtDate } from "./api.js";
import { pieceNode } from "./pieces.js";

// strategies named after a piece show the drawn piece, not a font glyph
const PIECE_ICON = { "♗": "B", "♘": "N" };

const PICK_KEY = "chq.train.pick";
const plural = (n, w) => `${n} ${w}${n === 1 ? "" : "s"}`;

function loadPick() {
  try { return new Set(JSON.parse(localStorage.getItem(PICK_KEY) || "[]")); } catch (e) { return new Set(); }
}
function savePick(s) { try { localStorage.setItem(PICK_KEY, JSON.stringify([...s])); } catch (e) { /* private mode */ } }

// opts: { kid, onTrain(puzzles, title), onPlayOne(puzzle, title) }
export async function strategyTrainer(box, { kid = false, onTrain, onPlayOne }) {
  let cat;
  try { cat = await get("/training/strategies"); }
  catch (e) { box.append(el("div", { class: "empty" }, "Strategy training will show up soon.")); return; }
  cat = cat.filter(s => s.mine + s.academy > 0);
  const known = new Set(cat.map(s => s.id));
  const pick = new Set([...loadPick()].filter(k => known.has(k)));
  const label = (k) => cat.find(s => s.id === k)?.label;

  const chips = el("div", { class: "tr-chips", role: "group", "aria-label": "Strategies" });
  const summary = el("p", { class: "tr-summary", "aria-live": "polite" });
  const start = el("button", { class: kid ? "go big tr-start" : "tr-start" }, "Start training ▶");
  let mineOnly = false;
  const only = kid ? null : el("label", { class: "tr-only" },
    el("input", { type: "checkbox", onchange: (e) => { mineOnly = e.target.checked; refresh(); } }),
    " Only puzzles from his games");
  const recentH = el("h3", { class: kid ? "q-h tr-recent-h" : "tr-recent-h" });
  const recent = el("div", { class: "tr-recent" });

  for (const s of cat) {
    const own = s.mine
      ? (kid ? `${plural(s.mine, "puzzle")} from your games` : `${s.mine} from games · ${s.open} to learn`)
      : "Academy puzzles";
    const b = el("button", { class: kid ? "tr-chip" : "tr-chip ghost", "aria-pressed": String(pick.has(s.id)), title: s.blurb },
      el("span", { class: `tr-chip-icon${PIECE_ICON[s.emoji] ? " w" : ""}`, "aria-hidden": "true" },
        PIECE_ICON[s.emoji] ? pieceNode(PIECE_ICON[s.emoji]) : s.emoji),
      el("span", { class: "tr-chip-text" }, el("b", {}, s.label), el("small", {}, own)),
      el("span", { class: "tr-check", "aria-hidden": "true" }, "✓"));
    b.addEventListener("click", () => {
      if (pick.has(s.id)) pick.delete(s.id); else pick.add(s.id);
      b.setAttribute("aria-pressed", String(pick.has(s.id)));
      savePick(pick);
      refresh();
    });
    chips.append(b);
  }

  const title = () => {
    const names = [...pick].map(label);
    return names.length <= 2 ? names.join(" + ") : `${names.length} strategies`;
  };
  start.addEventListener("click", async () => {
    if (!pick.size) return;
    start.disabled = true;
    try {
      const set = await get(`/training/set?strategies=${[...pick].join(",")}&limit=8${mineOnly ? "&source=mine" : ""}`);
      if (set.length) onTrain(set, title());
      else summary.textContent = "No puzzles for that yet. Try another strategy!";
    } finally { start.disabled = !pick.size; }
  });

  let token = 0;
  async function refresh() {
    const sel = cat.filter(s => pick.has(s.id));
    start.disabled = !sel.length;
    if (!sel.length) {
      summary.textContent = kid ? "Tap the tricks you want to practice." : "Pick one or more strategies to train.";
      recentH.textContent = ""; recent.innerHTML = "";
      return;
    }
    const mine = sel.reduce((n, s) => n + s.mine, 0);
    summary.textContent = mine
      ? `${title()}: up to 8 puzzles, your own mistakes first${mineOnly ? "" : ", then Academy puzzles"}.`
      : `${title()}: you haven't missed one of these in a game yet. Practice with Academy puzzles!`;
    const my = ++token;
    let list = [];
    try { list = await get(`/training/mistakes?strategies=${[...pick].join(",")}&limit=6`); } catch (e) { list = []; }
    if (my !== token) return;          // a newer selection won
    recent.innerHTML = "";
    recentH.textContent = list.length ? (kid ? "Your recent mistakes" : "Recent mistakes with these") : "";
    for (const p of list) {
      const play = el("button", { class: kid ? "go" : "ghost" }, "Try it ▶");
      play.addEventListener("click", () => onPlayOne(p, `vs ${p.opponent || "opponent"}`));
      recent.append(el("div", { class: "tr-moment" },
        el("span", { class: "tr-moment-text" },
          el("b", {}, `vs ${p.opponent || "opponent"}`),
          el("small", {}, [fmtDate(p.played_at), p.move_number ? `move ${p.move_number}` : null, p.label,
            p.mastered ? "mastered ✓" : null].filter(Boolean).join(" · "))),
        play));
    }
  }

  box.append(chips, el("div", { class: "tr-go" }, summary, start, only), recentH, recent);
  refresh();
}

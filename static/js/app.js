// Parent/coach dashboard SPA.
import { get, post, del, el, toast, fmtDate } from "./api.js";
import { lineChart, barChart, sparkline } from "./charts.js";
import { renderMarkdown } from "./markdown.js";
import { PuzzlePlayer } from "./puzzles.js";
import { strategyTrainer } from "./training.js";
import { pieceNode } from "./pieces.js";

const main = document.getElementById("view");
const tabs = document.querySelectorAll("nav.side a[data-tab]");

const RATING_LABELS = {
  nwsrs: "NWSRS", uscf_regular: "USCF", uscf_quick: "USCF Quick", uscf_blitz: "USCF Blitz",
  uscf_online_regular: "USCF Online", uscf_online_quick: "USCF Online Quick",
  uscf_online_blitz: "USCF Online Blitz",
  lichess_rapid: "Lichess Rapid", lichess_blitz: "Lichess Blitz", lichess_bullet: "Lichess Bullet",
  lichess_classical: "Lichess Classical", lichess_puzzle: "Lichess Puzzles",
  chesscom_rapid: "Chess.com Rapid", chesscom_blitz: "Chess.com Blitz",
  chesscom_bullet: "Chess.com Bullet", chesscom_daily: "Chess.com Daily",
  chesscom_puzzles: "Chess.com Puzzles",
};

import { academyView, openLesson } from "./academy.js";

// motif tag -> Academy lesson (loaded once; every mistake links to its fix)
let MOTIF_MAP = null;
async function motifMap() {
  if (MOTIF_MAP === null) {
    try { MOTIF_MAP = await get("/learn/motif-map"); } catch (e) { MOTIF_MAP = {}; }
  }
  return MOTIF_MAP;
}
function lessonFor(motifs) {
  for (const t of motifs || []) if (MOTIF_MAP && MOTIF_MAP[t]) return MOTIF_MAP[t];
  return null;
}

const VIEWS = {
  overview, insights, games, openings, puzzles, rivals, tournaments, roadmap,
  journal, settings, aicoach,
  academy: async () => academyView(main, navigate),
};

async function navigate(name) {
  tabs.forEach(t => t.classList.toggle("active", t.dataset.tab === name));
  main.innerHTML = '<div class="empty">Loading…</div>';
  main.classList.remove("hq-enter");
  try { await VIEWS[name](); void main.offsetWidth; main.classList.add("hq-enter"); }
  catch (e) { main.innerHTML = `<div class="empty">Failed to load: ${e.message}</div>`; }
  history.replaceState(null, "", `#${name}`);
}
tabs.forEach(t => t.addEventListener("click", (e) => { e.preventDefault(); navigate(t.dataset.tab); }));
// typed or linked #section changes switch views too (replaceState doesn't fire this)
window.addEventListener("hashchange", () => {
  const name = location.hash.slice(1);
  if (VIEWS[name]) navigate(name);
});

document.getElementById("theme-toggle").addEventListener("click", () => {
  const cur = document.documentElement.dataset.theme;
  const next = cur === "dark" ? "light" : "dark";
  document.documentElement.dataset.theme = next;
  localStorage.setItem("theme", next);
});
if (localStorage.getItem("theme")) document.documentElement.dataset.theme = localStorage.getItem("theme");

// ------------------------------------------------------------------ overview

async function overview() {
  // A weekly brief built on what parents and coaches ask, in order:
  // is he practicing, is he improving (beyond wins and rating), what to work
  // on next, which games to go over, what's coming up. Everything comes from
  // existing endpoints; nothing here changes scoring.
  const [sum, status, kid, prog, queue, tourneys, insResp] = await Promise.all([
    get("/summary"), get("/status"), get("/kid/home"),
    get("/progress").catch(() => null), get("/review/queue").catch(() => []),
    get("/tournaments").catch(() => []), get("/insights").catch(() => ({ items: [] })),
    motifMap(),
  ]);
  const first = (sum.player || "Nirvaan").split(" ")[0];
  const metrics = Object.fromEntries((prog?.groups || []).flatMap(g => g.metrics).map(m => [m.key, m]));
  const today = new Date();
  const weekStart = new Date(today); weekStart.setDate(today.getDate() - 6);
  const span = `${weekStart.toLocaleDateString(undefined, { month: "short", day: "numeric" })} – ` +
               today.toLocaleDateString(undefined, { month: "short", day: "numeric" });

  const pd = metrics.practice_days;
  const lede = kid.practiced_days_7 >= 4
    ? `${first} practiced on ${kid.practiced_days_7} of the last 7 days. That's the habit that moves everything else.`
    : kid.practiced_days_7 > 0
      ? `${first} practiced on ${kid.practiced_days_7} of the last 7 days. A short puzzle set on the other days would lift the habit fastest.`
      : `No practice logged in the last 7 days yet. Five puzzles on Chess HQ is the easiest restart.`;

  main.innerHTML = "";
  main.append(el("header", { class: "wk-head" },
    el("div", {},
      el("div", { class: "eyebrow" }, `This week · ${span}`),
      el("h1", {}, `${first}'s week`),
      el("p", { class: "lede" }, lede)),
    el("div", { class: "actions" },
      el("button", { class: "ghost", onclick: () => window.open("/packet", "_blank") }, "Coach packet"),
      el("button", { class: "ghost", id: "analyzeBtn" }, analysisLabel(status.analysis)),
      el("button", { id: "syncBtn" }, "Sync games"))));

  // engine/analysis problems first: they make every number below wrong
  if (!status.engine_found) main.append(el("div", { class: "card wk-sec wk-alert" },
    el("b", {}, "Stockfish not found. "), "Install it with ", el("code", {}, "brew install stockfish"),
    " (or drop a binary at chess-central/stockfish-bin). Analysis waits until the engine is available."));
  if (status.fake_analyzed > 0) main.append(el("div", { class: "card wk-sec wk-alert bad" },
    el("b", {}, `${status.fake_analyzed} game${status.fake_analyzed === 1 ? " was" : "s were"} analyzed without Stockfish. `),
    "Those results and their puzzles are unreliable. ",
    el("button", { class: "ghost", onclick: async (ev) => {
      ev.target.disabled = true;
      const r = await post("/analyze/reset", { scope: "fake" });
      toast(`${r.reset} games queued for re-analysis`); navigate("overview");
    } }, "Re-analyze with Stockfish")));
  if (status.analysis_errors > 0) main.append(el("div", { class: "card wk-sec wk-alert" },
    el("b", {}, `${status.analysis_errors} game${status.analysis_errors === 1 ? "" : "s"} failed analysis. `),
    status.analysis?.last_error ? el("span", { class: "mut" }, `Last error: ${status.analysis.last_error} `) : null,
    el("button", { class: "ghost", onclick: async (ev) => {
      ev.target.disabled = true;
      const r = await post("/analyze/reset", { scope: "errors" });
      toast(`${r.reset} games queued for retry`); navigate("overview");
    } }, "Retry failed")));

  const grid = el("div", { class: "wk-grid" },
    practiceSection(kid, metrics, pd),
    improveSection(prog, metrics),
    focusSection(prog, insResp.items || []),
    reviewSection(queue),
    comingSection(tourneys));
  main.append(grid);

  const all = el("details", { class: "card wk-all" },
    el("summary", {}, "Everything we track",
      el("small", {}, prog ? `${(prog.summary?.better ?? 0) + (prog.summary?.worse ?? 0) + (prog.summary?.flat ?? 0)} areas, ratings and the lesson check` : "")),
    el("div", { class: "inner" },
      el("div", { id: "progressBox" }, el("div", { class: "mut" }, "Loading…")),
      el("h2", { style: "margin:22px 0 10px" }, "Rating history"),
      el("div", { id: "ratingChart" })));
  let filled = false;
  all.addEventListener("toggle", async () => {
    if (!all.open || filled) return;
    filled = true;
    renderProgress(document.getElementById("progressBox"));
    const hist = await get("/ratings");
    const bySource = {};
    for (const r of hist) (bySource[r.source] ??= []).push({ x: new Date(r.date), y: r.rating });
    const prefer = ["uscf_regular", "nwsrs", "chesscom_rapid", "lichess_rapid"];
    lineChart(document.getElementById("ratingChart"), prefer.filter(s => bySource[s]?.length)
      .map(s => ({ name: RATING_LABELS[s], points: bySource[s] })));
  });
  main.append(all);
  renderRhythm(document.getElementById("rhythmBox"), { compact: true });

  const syncBtn = document.getElementById("syncBtn");
  syncBtn.addEventListener("click", async () => {
    try { await post("/sync"); trackSync(syncBtn); }
    catch (e) { toast(`Sync failed to start: ${e.message}`); }
  });
  get("/sync/status").then(s => { if (s.running) trackSync(syncBtn); }).catch(() => {});
  const analyzeBtn = document.getElementById("analyzeBtn");
  analyzeBtn.addEventListener("click", async () => {
    await post("/analyze"); toast("Analysis started"); navigate("overview");
  });
  if (status.analysis?.running) trackAnalysis(analyzeBtn);
}

function section(cls, title, question, more, ...body) {
  return el("section", { class: `card wk-sec ${cls}` },
    el("header", {}, el("h2", {}, title),
      question ? el("span", { class: "q" }, question) : null,
      more ? el("a", { class: "more", href: `#${more[0]}`, onclick: (e) => {
        e.preventDefault(); navigate(more[0]); } }, more[1]) : null),
    ...body);
}

function plural(n, word) { return `${n} ${word}${n === 1 ? "" : "s"}`; }

function withUnit(v, m) {
  if (v == null) return "—";
  if (m.unit === "%" || m.unit.startsWith("% ")) return `${v}%${m.unit.slice(1)}`;
  return m.unit === "move #" ? `move ${v}` : `${v} ${m.unit}`;
}

function trendWord(m) {
  if (!m || m.trend == null) return null;
  return { better: ["up", "▲ improving"], worse: ["down", "▼ slipping"], flat: ["flat", "● steady"] }[m.trend];
}

function practiceSection(kid, metrics, pd) {
  const march = kid.march || {};
  const PIECE = { N: "Knight", B: "Bishop", R: "Rook", Q: "Queen" };
  const file = el("div", { class: "mini-file", "aria-hidden": "true" },
    ...[2, 3, 4, 5, 6, 7, 8].map(r => el("b", {
      class: r === march.rank ? "pip w" : r === 8 ? "goal w" : "" },
      r === march.rank ? pieceNode("P") : r === 8 && PIECE[march.next_piece] ? pieceNode(march.next_piece) : null)));
  const pw = metrics.puzzles_per_week;
  const army = Object.values(march.collected || {}).reduce((a, b) => a + b, 0);
  return section("wk-practice", "Practice", "Is he putting in the work?", ["puzzles", "Puzzles →"],
    el("div", { class: "pr-row" },
      el("div", { class: "pr-cell" },
        el("div", { class: "k" }, "Days practiced"),
        el("div", { class: "v" }, String(kid.practiced_days_7 ?? 0), el("small", {}, "of last 7")),
        el("div", { class: "days", "aria-hidden": "true" },
          ...Array.from({ length: 7 }, (_, i) => el("i", { class: i < (kid.practiced_days_7 || 0) ? "on" : "" }))),
        pd?.previous != null ? el("div", { class: "s" },
          `${pd.current}/week over 4 weeks (was ${pd.previous})`) : null),
      el("div", { class: "pr-cell" },
        el("div", { class: "k" }, "Puzzles today"),
        el("div", { class: "v" }, String(kid.solved_today ?? 0), el("small", {}, `of ${kid.daily_target}`)),
        el("div", { class: "s" }, pw ? `${pw.current} a week lately` : ""),
        el("div", { class: "s" }, `${kid.review_queue ?? 0} Game-detective case${kid.review_queue === 1 ? "" : "s"} waiting`)),
      el("div", { class: "pr-cell" },
        el("div", { class: "k" }, "His pawn march"),
        el("div", { class: "v" }, `e${march.rank ?? 2}`,
          el("small", {}, `${march.to_promotion ?? 6} to a ${PIECE[march.next_piece] || "Knight"}`)),
        file,
        el("div", { class: "s" },
          `${plural(march.steps ?? 0, "step")}: ${plural(march.sources?.puzzle_days ?? 0, "puzzle day")}, ` +
          `${plural(march.sources?.lessons ?? 0, "lesson")}, ${plural(march.sources?.reviews ?? 0, "review")}` +
          (army ? ` · army of ${army}` : "")))),
    el("div", { class: "pr-rhythm" },
      el("div", { class: "rh-title" }, "This week's rhythm"),
      el("div", { id: "rhythmBox" })));
}

function improveSection(prog, metrics) {
  if (!prog) return section("wk-improve", "Improving?", null, null,
    el("div", { class: "empty" }, "Sync and analyze games to see trends."));
  const pick = ["uscf_regular", "nwsrs", "chesscom_rapid", "lichess_rapid"];
  const rs = pick.map(k => prog.ratings.find(r => r.source === k)).filter(Boolean);
  const ratings = el("div", { class: "rt-row" }, ...rs.map(r => {
    const sp = el("div");
    const cls = r.change == null ? "flat" : r.change > 0 ? "up" : r.change < 0 ? "down" : "flat";
    const node = el("div", { class: "rt" },
      el("div", { class: "n" }, RATING_LABELS[r.source] || r.source),
      el("div", { class: "r" }, String(r.rating)),
      el("div", { class: `c ${cls}` }, r.change == null ? `as of ${fmtDate(r.date)}`
        : `${r.change > 0 ? "+" : ""}${r.change} in ${prog.window_days} days`),
      sp);
    sparkline(sp, r.series.map(x => ({ label: fmtDate(x.date), value: x.value })),
      { color: cls === "down" ? "var(--critical)" : "var(--series-3)", height: 34 });
    return node;
  }));
  // the habits coaches watch: safety, tactics, converting, composure
  const keys = ["blunders", "hanging", "found_rate", "conversion", "time_losses"];
  const rows = keys.map(k => metrics[k]).filter(m => m && m.current != null).map(m => {
    const tw = trendWord(m);
    const sp = el("div", { class: "sp" });
    const node = el("div", { class: "hb" },
      el("div", { class: "t" }, m.title, el("small", {}, m.help)),
      el("div", { class: "num" }, el("b", {}, fmtMetric(m.current, m)), " ",
        el("span", { class: "mut", style: "display:inline" }, m.unit),
        tw ? el("span", { class: tw[0] }, `${tw[1]} · was ${fmtMetric(m.previous, m)}`) : null),
      sp);
    sparkline(sp, m.series.map(x => ({ label: monthLabel(x.month), value: x.value })),
      { color: m.trend === "worse" ? "var(--critical)" : m.trend === "better" ? "var(--good)" : "var(--series-1)",
        height: 30, unit: m.unit.startsWith("%") ? "%" : "" });
    return node;
  });
  const s = prog.summary || {};
  return section("wk-improve", "Improving?", `Last ${prog.window_days} days vs the ${prog.window_days} before`, null,
    ratings,
    el("div", { class: "hb-title" }, "How he plays, not just results"),
    el("div", { class: "hb-list" }, ...rows),
    el("div", { class: "tally" },
      el("span", { class: "up" }, `▲ ${s.better ?? 0} improving`),
      el("span", { class: "down" }, `▼ ${s.worse ?? 0} slipping`),
      el("span", { class: "flat" }, `● ${s.flat ?? 0} steady`),
      el("a", { href: "#", style: "margin-left:auto", onclick: (e) => {
        e.preventDefault(); const d = document.querySelector(".wk-all"); d.open = true;
        d.scrollIntoView({ behavior: "smooth", block: "start" }); } }, "See all areas →")));
}

function focusSection(prog, insights) {
  // slipping areas first (measured), then the engine's weakest patterns
  const slipping = (prog?.groups || []).flatMap(g => g.metrics)
    .filter(m => m.trend === "worse" && m.current != null)
    .sort((a, b) => Math.abs(b.delta || 0) - Math.abs(a.delta || 0));
  const items = [];
  for (const m of slipping.slice(0, 2)) items.push({
    cls: "slipping", tag: "Slipping", title: m.title,
    text: `${withUnit(m.current, m)} now, was ${withUnit(m.previous, m)}. ${m.help}`,
    lesson: m.lesson, games: m.drill ? m : null });
  for (const i of insights.filter(i => i.kind !== "strength")) {
    if (items.length >= 4) break;
    const tag = (i.key || "").startsWith("motif_") ? i.key.slice(6) : null;
    items.push({ cls: i.kind, tag: i.kind === "weakness" ? "Recurring mistake" : "Opportunity",
      title: i.title, text: i.detail, lesson: tag && MOTIF_MAP ? MOTIF_MAP[tag] : null });
  }
  const list = el("div", { class: "fx" }, ...items.map((it, n) => el("div", { class: `fx-item ${it.cls}` },
    el("div", { class: "ix" }, String(n + 1)),
    el("div", {},
      el("div", { class: "tag" }, it.tag),
      el("h3", {}, it.title),
      el("p", {}, it.text),
      el("div", { class: "acts" },
        it.lesson ? el("a", { href: "#", onclick: (e) => {
          e.preventDefault(); openLesson(main, navigate, it.lesson.lesson_id); } }, `Lesson: ${it.lesson.title}`) : null,
        it.games ? el("a", { href: "#", onclick: (e) => {
          e.preventDefault(); const d = document.querySelector(".wk-all"); d.open = true;
          setTimeout(() => showMetricGames(it.games, document.querySelector(".prog-drill") || main), 400);
        } }, "See the games") : null)))));
  return section("wk-focus", "Work on next", "Pick one for this week's lessons", ["insights", "All insights →"],
    items.length ? list : el("div", { class: "empty" }, "Nothing stands out. Keep the habit going."));
}

function reviewSection(queue) {
  const PLAT = { chesscom: "Chess.com", lichess: "Lichess", otb: "Over the board" };
  const list = el("div", { class: "rv" }, ...queue.slice(0, 5).map(q => el("button", {
    class: "rv-item", type: "button", onclick: () => gameDetail(q.game_id) },
    el("div", {}, el("span", { class: "who" }, `vs ${q.opponent || "?"}`),
      " ", el("span", { class: "when" }, `${fmtDate(q.played_at)} · ${PLAT[q.platform] || q.platform || ""}`)),
    el("span", { class: "drop", title: "Winning chances lost on that move" }, `−${q.drop_pct}%`),
    el("div", { class: "what" }, `Move ${q.move_number}: played `, el("code", {}, q.played),
      ", better was ", el("code", {}, q.better),
      ...(q.motifs || []).slice(0, 2).map(t => el("span", { class: "motif" }, t.replace(/_/g, " ")))))));
  return section("wk-review", "Games to go over", "Losses where one move turned it", ["games", "All games →"],
    queue.length ? list : el("div", { class: "empty" }, "No losses waiting for review."),
    queue.length ? el("div", { class: "rv-note" },
      "He can do these himself in Game detective on Chess HQ, or sit with him and ask what he was worried about on that move.") : null);
}

function comingSection(rows) {
  const today = new Date().toISOString().slice(0, 10);
  const next = rows.filter(t => t.starts_at && t.starts_at >= today && t.status !== "skipped")
    .sort((a, b) => a.starts_at.localeCompare(b.starts_at)).slice(0, 4);
  return section("wk-coming", "Coming up", null, ["tournaments", "Tournaments →"],
    next.length ? el("div", { class: "cm" }, ...next.map(t => {
      const d = new Date(`${t.starts_at}T12:00:00`);
      return el("div", { class: "cm-item" },
        el("div", { class: "cm-date" },
          el("span", { class: "m" }, d.toLocaleDateString(undefined, { month: "short" })),
          el("span", { class: "d" }, String(d.getDate()))),
        el("div", {},
          el("div", { class: "nm" }, t.url ? el("a", { href: t.url, target: "_blank", rel: "noopener" }, t.name) : t.name,
            t.status && t.status !== "new" ? el("span", { class: "st" }, t.status) : null),
          el("div", { class: "meta" }, [t.city, t.sections].filter(Boolean).join(" · "))));
    })) : el("div", { class: "empty" }, "No upcoming events listed. Refresh on the Tournaments page."));
}

function analysisLabel(a) {
  if (a?.running) {
    const eta = a.eta_seconds ? ` · ~${fmtDur(a.eta_seconds)} left` : "";
    return `Analyzing… ${a.pending} to go${eta}`;
  }
  return a?.pending ? `Analyze ${a.pending} games` : "Analysis up to date";
}

function fmtDur(s) {
  if (s < 90) return `${Math.round(s)}s`;
  if (s < 5400) return `${Math.round(s / 60)} min`;
  return `${(s / 3600).toFixed(1)} h`;
}

// sync runs in the background — poll until it finishes, then report
function trackSync(btn) {
  btn.disabled = true;
  const tick = async () => {
    if (!document.body.contains(btn)) return;          // user navigated away
    try {
      const s = await get("/sync/status");
      if (s.running) {
        btn.textContent = `Syncing… ${s.phase || ""}`;
        setTimeout(tick, 2500);
        return;
      }
      const r = s.result || {};
      const parts = [];
      for (const src of ["lichess", "chesscom"]) {
        const x = r[src] || {};
        parts.push(x.error ? `${src}: FAILED (${String(x.error).slice(0, 60)})`
                           : `${src}: ${x.inserted ?? 0} new`);
      }
      toast(parts.join(" · ") || "Sync finished", 6000);
      navigate("overview");
    } catch (e) {
      btn.disabled = false; btn.textContent = "Sync games";
    }
  };
  tick();
}

// while analysis runs, keep the overview button's count/ETA fresh
function trackAnalysis(btn) {
  const timer = setInterval(async () => {
    if (!document.body.contains(btn)) { clearInterval(timer); return; }
    try {
      const a = await get("/analysis/status");
      btn.textContent = analysisLabel(a);
      if (!a.running) clearInterval(timer);
    } catch (e) { clearInterval(timer); }
  }, 5000);
}

// ------------------------------------------------------------------ progress

const MONTH_FMT = new Intl.DateTimeFormat(undefined, { month: "short", year: "2-digit" });
function monthLabel(m) { return MONTH_FMT.format(new Date(`${m}-15T00:00:00`)); }
const TREND_TEXT = { better: "improving", worse: "slipping", flat: "steady" };

async function renderProgress(box) {
  let p;
  try { p = await get("/progress"); }
  catch (e) { box.innerHTML = `<div class="mut">Progress dashboard unavailable: ${e.message}</div>`; return; }
  box.innerHTML = "";
  const s = p.summary || {};
  box.append(
    el("div", { class: "row", style: "align-items:baseline;gap:12px;flex-wrap:wrap" },
      el("h2", { style: "margin:0;font-size:16px" }, "All tracked areas"),
      el("span", { class: "mut" },
        `Last ${p.window_days} days vs the ${p.window_days} days before ` +
        `(practice: last ${p.activity_days} days) · ${p.analyzed_games} of ${p.games} games analyzed`)),
    el("div", { class: "prog-summary", style: "margin:8px 0 4px" },
      el("span", { class: "trend-better" }, `▲ ${s.better ?? 0} improving`),
      el("span", { class: "trend-worse" }, `▼ ${s.worse ?? 0} slipping`),
      el("span", { class: "trend-flat" }, `● ${s.flat ?? 0} steady`)),
  );
  const drill = el("div", { class: "prog-drill" });

  if (p.ratings?.length) {
    box.append(el("div", { class: "prog-group" }, "Ratings"));
    const grid = el("div", { class: "prog-grid" });
    for (const r of p.ratings) {
      const trend = r.change == null ? null : r.change > 0 ? "better" : r.change < 0 ? "worse" : "flat";
      const spark = el("div");
      grid.append(el("div", { class: `card prog ${trend || ""}` },
        el("div", { class: "head" }, el("div", { class: "title" }, RATING_LABELS[r.source] || r.source)),
        el("div", { class: "big" }, String(r.rating)),
        el("div", { class: "cmp" },
          r.change == null ? `as of ${fmtDate(r.date)}` : el("span", {},
            el("span", { class: `trend-${trend}` }, `${r.change > 0 ? "▲ +" : r.change < 0 ? "▼ " : "● "}${r.change}`),
            ` in ${p.window_days} days`)),
        spark));
      sparkline(spark, r.series.map(x => ({ label: fmtDate(x.date), value: x.value })),
        { color: "var(--series-1)" });
    }
    box.append(grid);
  }

  for (const g of p.groups) {
    box.append(el("div", { class: "prog-group" }, g.title));
    const grid = el("div", { class: "prog-grid" });
    for (const m of g.metrics) grid.append(progressTile(m, drill));
    box.append(grid);
  }

  if (p.lesson_effects?.length) {
    box.append(el("div", { class: "prog-group" }, "Did the lessons work?"));
    const VERDICT = { working: ["trend-better", "✓ working"], worse: ["trend-worse", "✗ got worse"],
                      "no change yet": ["trend-flat", "● no change yet"] };
    box.append(el("div", { class: "table-scroll" }, el("table", { class: "data" },
      el("thead", {}, el("tr", {}, ...["Lesson", "Finished", "Mistake rate before", "After", "Verdict"]
        .map(h => el("th", {}, h)))),
      el("tbody", {}, ...p.lesson_effects.map(e => {
        const [cls, txt] = VERDICT[e.verdict] || ["mut", `waiting for games (${e.moves_after} moves so far)`];
        return el("tr", {},
          el("td", {}, el("a", { href: "#", onclick: (ev) => {
            ev.preventDefault(); openLesson(main, navigate, e.lesson_id); } }, e.title)),
          el("td", {}, fmtDate(e.completed_at)),
          el("td", {}, e.before == null ? "—" : `${e.before} per 100 moves`),
          el("td", {}, e.after == null ? "—" : `${e.after} per 100 moves`),
          el("td", {}, el("span", { class: cls }, txt)));
      })))));
    box.append(el("div", { class: "mut", style: "margin-top:6px;font-size:12.5px" },
      "Compares how often the mistake that lesson targets happened in the 60 days before vs after he finished it."));
  }
  box.append(drill);
}

function fmtMetric(v, m) {
  if (v == null) return "—";
  return m.unit === "move #" ? `move ${v}` : String(v);
}

function progressTile(m, drill) {
  const spark = el("div");
  const hasData = m.current != null;
  const arrow = m.trend === "better" ? "▲" : m.trend === "worse" ? "▼" : "●";
  const node = el("div", { class: `card prog ${m.trend || ""}` },
    el("div", { class: "head" },
      el("div", { class: "title" }, m.title),
      el("span", { class: "info", title: m.help }, "ⓘ")),
    hasData
      ? el("div", { class: "big" }, fmtMetric(m.current, m),
          m.unit === "move #" ? null : el("span", { class: "unit" }, m.unit))
      : el("div", { class: "nodata" }, `Not enough data in the last ${m.window_days} days yet`),
    el("div", { class: "cmp" },
      m.trend
        ? el("span", {}, el("span", { class: `trend-${m.trend}` }, `${arrow} ${TREND_TEXT[m.trend]}`),
            ` · was ${fmtMetric(m.previous, m)}`)
        : m.previous != null ? `previous ${m.window_days} days: ${fmtMetric(m.previous, m)}`
        : el("span", { class: "mut" }, m.help)),
    spark,
    el("div", { class: "links" },
      m.drill && hasData ? el("a", { href: "#", onclick: (e) => {
        e.preventDefault(); showMetricGames(m, drill); } }, "See games") : null,
      m.lesson ? el("a", { href: "#", onclick: (e) => {
        e.preventDefault(); openLesson(main, navigate, m.lesson.lesson_id); } },
        `📚 ${m.lesson.title}`) : null));
  const unit = m.unit.startsWith("%") ? "%" : "";
  sparkline(spark, m.series.map(x => ({ label: monthLabel(x.month), value: x.value })),
    { color: m.trend === "worse" ? "var(--critical)" : m.trend === "better" ? "var(--good)" : "var(--series-1)", unit });
  return node;
}

async function showMetricGames(m, drill) {
  drill.innerHTML = "";
  drill.append(el("div", { class: "mut" }, "Loading games…"));
  drill.scrollIntoView({ behavior: "smooth", block: "nearest" });
  const r = await get(`/progress/${m.key}/games`);
  drill.innerHTML = "";
  const what = m.better === "up" ? "games where it didn't happen" : "games where it happened";
  drill.append(el("div", { class: "card" },
    el("div", { class: "row", style: "align-items:baseline" },
      el("h2", { style: "margin:0 0 8px;font-size:16px" }, `${m.title}: ${what} (last ${m.window_days} days)`),
      el("div", { class: "spacer" }),
      el("button", { class: "ghost", onclick: () => { drill.innerHTML = ""; } }, "Close")),
    r.games.length ? el("div", { class: "table-scroll" }, el("table", { class: "data" },
      el("thead", {}, el("tr", {}, ...["Date", "Opponent", "Color", "Result",
        m.better === "down" ? "Times" : null].filter(Boolean).map(h => el("th", {}, h)))),
      el("tbody", {}, ...r.games.map(g => el("tr", { style: "cursor:pointer", onclick: () => gameDetail(g.id) },
        el("td", {}, fmtDate(g.played_at)),
        el("td", {}, g.opponent || "—"),
        el("td", {}, g.color),
        el("td", {}, g.result),
        m.better === "down" ? el("td", {}, g.trap || String(g.count)) : null)))))
      : el("div", { class: "empty" }, "No games to show.")));
}

function tile(label, value, sub = "") {
  return el("div", { class: "card tile" },
    el("div", { class: "label" }, label),
    el("div", { class: "value" }, String(value ?? "—")),
    sub ? el("div", { class: "sub" }, sub) : null);
}

function card(title, ...body) {
  return el("div", { class: "card" },
    el("h2", { style: "margin:0 0 10px;font-size:16px" }, title), ...body);
}

export async function renderRhythm(box, { compact = false } = {}) {
  const r = await get("/rhythm");
  box.innerHTML = "";
  box.append(el("div", { class: "mut", style: "margin-bottom:8px" },
    `${r.stage} stage · ${r.done}/${r.total} done this week`));
  for (const item of r.items) {
    const cb = el("input", { type: "checkbox", style: "width:18px;height:18px;flex-shrink:0" });
    cb.checked = item.done;
    cb.disabled = !!(item.auto && item.auto.done && !item.manual_checked);
    cb.addEventListener("change", async () => {
      await post("/rhythm/check", { index: item.index, checked: cb.checked });
      renderRhythm(box, { compact });
    });
    box.append(el("label", { class: "row", style:
      `gap:10px;padding:6px 0;align-items:flex-start;cursor:pointer;` +
      (item.done ? "opacity:.65" : "") },
      cb,
      el("div", { style: "flex:1" },
        el("div", { style: compact ? "font-size:14px" : "" }, item.text),
        item.auto ? el("div", { class: "mut" },
          `${item.auto.count}/${item.auto.target} ${item.auto.label}`) : null)));
  }
}

function insightCard(i) {
  // weakness insights keyed motif_<tag> link straight to the Academy lesson
  const tag = (i.key || "").startsWith("motif_") ? i.key.slice(6) : null;
  const lesson = tag && MOTIF_MAP ? MOTIF_MAP[tag] : null;
  return el("div", { class: `insight ${i.kind}` },
    el("div", { class: "kind" }, i.kind),
    el("h3", {}, i.title),
    el("p", {}, i.detail,
      lesson ? el("span", {}, " ",
        el("a", { href: "#", onclick: (e) => {
          e.preventDefault(); openLesson(main, navigate, lesson.lesson_id);
        } }, `📚 Study it: ${lesson.title}`)) : null));
}

// ------------------------------------------------------------------ insights

async function insights() {
  const [r] = await Promise.all([get("/insights"), motifMap()]);
  const ins = r.items;
  const meta = r.meta || {};
  main.innerHTML = "";
  const windowSel = el("select", {},
    ...[[30, "Last 30 days"], [90, "Last 90 days"], [180, "Last 6 months"],
        [365, "Last year"], [0, "All time"]].map(([v, label]) =>
      el("option", { value: String(v),
        ...(Number(meta.window_days ?? 90) === v ? { selected: "" } : {}) }, label)));
  windowSel.addEventListener("change", async () => {
    await post("/insights/regenerate", { window_days: parseInt(windowSel.value, 10) });
    navigate("insights");
  });
  main.append(el("div", { class: "row", style: "margin-bottom:14px" },
    el("h1", { style: "margin:0;font-size:22px" }, "Strengths · Weaknesses · Opportunities"),
    el("div", { class: "spacer" }),
    windowSel,
    el("button", { class: "ghost", onclick: async () => { await post("/insights/regenerate"); navigate("insights"); } }, "Recompute")));
  if (meta.generated_at) {
    const scope = meta.window_used
      ? `the last ${meta.window_used} days`
      : (meta.window_days ? "all time (not enough recent games for the chosen window)" : "all time");
    main.append(el("p", { class: "mut", style: "margin:-6px 0 14px" },
      `Based on ${meta.games} analyzed games from ${scope}.`));
  }
  if (!ins.length) {
    main.append(el("div", { class: "empty" }, "Not enough analyzed games yet — sync, analyze, then check back."));
    return;
  }
  for (const kind of ["weakness", "opportunity", "strength"]) {
    const items = ins.filter(i => i.kind === kind);
    if (!items.length) continue;
    main.append(el("h2", { style: "font-size:17px;text-transform:capitalize" },
      kind === "opportunity" ? "Opportunities" : kind + (kind.endsWith("s") ? "" : "s")));
    items.forEach(i => main.append(insightCard(i)));
  }
}

// --------------------------------------------------------------------- games

async function games() {
  main.innerHTML = "";
  const list = el("div");
  const oppInput = el("input", { placeholder: "Filter by opponent…" });
  const resSel = el("select", {},
    el("option", { value: "" }, "All results"),
    el("option", { value: "win" }, "Wins"),
    el("option", { value: "loss" }, "Losses"),
    el("option", { value: "draw" }, "Draws"));
  const reload = async () => {
    const q = new URLSearchParams();
    if (oppInput.value) q.set("opponent", oppInput.value);
    if (resSel.value) q.set("result", resSel.value);
    const rows = await get(`/games?limit=100&${q}`);
    list.innerHTML = "";
    if (!rows.length) { list.append(el("div", { class: "empty" }, "No games — hit Sync on the Overview tab.")); return; }
    const table = el("table", { class: "data" },
      el("thead", {}, el("tr", {},
        ...["Date", "Opponent", "", "Result", "Opening", "Their weapon", "Time", "Analysis"].map(h => el("th", {}, h)))),
      el("tbody", {}, rows.map(g => el("tr", { style: "cursor:pointer", onclick: () => gameDetail(g.id) },
        el("td", {}, fmtDate(g.played_at)),
        el("td", {}, `${g.opponent_name ?? "?"} (${g.opponent_rating ?? "?"})`),
        el("td", {}, g.color === "white" ? "⚪" : "⚫"),
        el("td", {}, el("span", { class: `pill ${g.result}` }, g.result)),
        el("td", {}, g.opening_name || g.eco || "—"),
        el("td", { title: (g.opp_tactics || []).join(", ") },
          (g.opp_tactics || []).length ? `⚔️ ${g.opp_tactics.join(" · ")}` : "—"),
        el("td", {}, g.time_class || "—"),
        el("td", { title: g.analysis_error || (g.engine && g.engine !== "stockfish" ? "analyzed without Stockfish" : "") },
          g.analysis_error ? "⚠️" : g.analyzed_at ? (g.engine === "stockfish" ? "✓" : "✓*") : "…"),
      ))));
    list.append(table);
  };
  oppInput.addEventListener("change", reload);
  resSel.addEventListener("change", reload);
  const otbForm = el("div", { class: "card", style: "margin-bottom:14px;display:none" });
  const otbBtn = el("button", { class: "ghost", onclick: () => {
    otbForm.style.display = otbForm.style.display === "none" ? "" : "none";
  } }, "＋ Add OTB game");
  buildOtbForm(otbForm, reload);

  main.append(
    el("div", { class: "row", style: "margin-bottom:12px" },
      el("h1", { style: "margin:0;font-size:22px" }, "Games"),
      el("div", { class: "spacer" }), otbBtn, oppInput, resSel),
    otbForm,
    list);
  await reload();
}

function buildOtbForm(box, onAdded) {
  const pgn = el("textarea", { rows: 5, style: "width:100%;font-family:ui-monospace,monospace;font-size:13px",
    placeholder: "Paste the PGN — or just the moves, e.g.\n1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 ..." });
  const opp = el("input", { placeholder: "Opponent name" });
  const oppR = el("input", { placeholder: "Opp. rating", type: "number", style: "width:110px" });
  const date = el("input", { type: "date" });
  const colorSel = el("select", {},
    el("option", { value: "white" }, "Nirvaan was White"),
    el("option", { value: "black" }, "Nirvaan was Black"));
  const resSel2 = el("select", {},
    el("option", { value: "" }, "Result: from PGN"),
    el("option", { value: "win" }, "Win"),
    el("option", { value: "loss" }, "Loss"),
    el("option", { value: "draw" }, "Draw"));
  const tc = el("input", { placeholder: "Time control (e.g. G/30;d5)", style: "width:180px" });
  const msg = el("span", { class: "mut" });

  // 📷 photo -> movetext (Claude reads the handwriting; python-chess verifies)
  const fileInput = el("input", { type: "file", accept: "image/*", style: "display:none" });
  const scanMsg = el("div", { class: "mut", style: "margin:6px 0;white-space:pre-wrap" });
  const scanBtn = el("button", { class: "ghost", onclick: () => fileInput.click() },
    "📷 Scan scoresheet photo");
  fileInput.addEventListener("change", async () => {
    const file = fileInput.files[0];
    if (!file) return;
    scanBtn.disabled = true; scanBtn.textContent = "Reading the scoresheet…";
    scanMsg.textContent = "";
    try {
      const dataUrl = await downscaleImage(file, 1600);
      const r = await post("/games/otb/scan", { image: dataUrl });
      pgn.value = r.movetext;
      if (r.white_name && !opp.value) {
        // whichever header name isn't Nirvaan is probably the opponent
        const names = [r.white_name, r.black_name].filter(Boolean);
        const other = names.find(n => !/nirvaan/i.test(n));
        if (other) opp.value = other;
        if (r.black_name && /nirvaan/i.test(r.black_name)) colorSel.value = "black";
      }
      if (r.date && !date.value) date.value = r.date;
      if (r.result) resSel2.value = r.result === "1/2-1/2" ? "draw"
        : (r.result === "1-0") === (colorSel.value === "white") ? "win" : "loss";
      const parts = [`Read ${r.valid_plies} of ${r.total_plies} moves ✓`];
      if (r.issues.length) parts.push(...r.issues.map(x => `⚠️ ${x}`));
      parts.push("Check the moves against the scoresheet, then Add game.");
      scanMsg.textContent = parts.join("\n");
    } catch (e) {
      scanMsg.textContent = "Scan failed: " + e.message.replace(/^\d+ /, "");
    }
    scanBtn.disabled = false; scanBtn.textContent = "📷 Scan scoresheet photo";
    fileInput.value = "";
  });

  box.append(
    el("h2", { style: "margin:0 0 8px;font-size:16px" }, "Add a tournament (OTB) game"),
    el("p", { class: "mut", style: "margin:0 0 10px" },
      "Type it from the scoresheet — or snap a photo and let the AI coach read the handwriting. ",
      "Either way it gets the exact same engine analysis, insights, and puzzles as online games."),
    el("div", { style: "margin-bottom:8px" }, scanBtn, fileInput),
    scanMsg,
    pgn,
    el("div", { class: "row", style: "margin-top:10px" },
      opp, oppR, date, colorSel, resSel2, tc,
      el("button", { onclick: async (ev) => {
        ev.target.disabled = true; msg.textContent = "";
        try {
          const r = await post("/games/otb", {
            pgn: pgn.value, opponent_name: opp.value || null,
            opponent_rating: oppR.value ? parseInt(oppR.value, 10) : null,
            played_at: date.value || null, color: colorSel.value,
            result: resSel2.value || null, time_control: tc.value || null,
          });
          toast(`OTB game added (${r.moves} moves) — analysis queued`);
          pgn.value = ""; opp.value = ""; oppR.value = "";
          box.style.display = "none";
          onAdded();
        } catch (e) { msg.textContent = e.message.replace(/^\d+ /, "").slice(0, 160); }
        ev.target.disabled = false;
      } }, "Add game"),
      msg));
}

// named trap/pattern -> the Academy lesson that teaches the defense
const TRAP_LESSONS = {
  "Scholar's Mate": ["openings-beat-scholars-mate", "Beating the Scholar's Mate"],
  "Scholar's Mate attempt": ["openings-beat-scholars-mate", "Beating the Scholar's Mate"],
  "Wayward Queen Attack": ["openings-beat-scholars-mate", "Beating the Scholar's Mate"],
  "Wayward Queen mate": ["openings-beat-scholars-mate", "Beating the Scholar's Mate"],
  "Fool's Mate pattern": ["openings-three-rules", "The Three Golden Rules"],
  "Fried Liver Attack": ["defense-f7", "Defending f7 — Your Weakest Square"],
  "Back-rank Mate": ["mates-back-rank", "Back-Rank Mates (and Making Luft)"],
  "Ladder Mate": ["mates-ladder", "The Ladder Mate (Two Rooks)"],
  "Smothered Mate": ["defense-four-answers", "The Four Answers to Any Threat"],
};

function downscaleImage(file, maxDim) {
  // phone photos are 10MB+; the reader only needs legible handwriting
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
      const canvas = document.createElement("canvas");
      canvas.width = Math.round(img.width * scale);
      canvas.height = Math.round(img.height * scale);
      canvas.getContext("2d").drawImage(img, 0, 0, canvas.width, canvas.height);
      URL.revokeObjectURL(img.src);
      resolve(canvas.toDataURL("image/jpeg", 0.85));
    };
    img.onerror = () => reject(new Error("Could not read that image file"));
    img.src = URL.createObjectURL(file);
  });
}

async function gameDetail(id) {
  const [g] = await Promise.all([get(`/games/${id}`), motifMap()]);
  main.innerHTML = "";
  const acc = g.accuracy || {};
  const mistakes = (g.moves || []).filter(m => m.mover === "player" &&
    ["inaccuracy", "mistake", "blunder"].includes(m.classification));
  main.append(
    el("div", { class: "row", style: "margin-bottom:12px" },
      el("button", { class: "ghost", onclick: () => navigate("games") }, "← Games"),
      el("h1", { style: "margin:0;font-size:20px" },
        `vs ${g.opponent_name} (${g.opponent_rating ?? "?"}) — ${g.result}`),
      el("div", { class: "spacer" }),
      g.url ? el("a", { href: g.url, target: "_blank" }, "View on " + g.platform) : null),
    el("div", { class: "grid cols-4", style: "margin-bottom:14px" },
      tile("Date", fmtDate(g.played_at), g.time_class),
      tile("Opening", g.opening_name || g.eco || "—"),
      tile("Their weapon", (g.opp_tactics || []).length ? `⚔️ ${g.opp_tactics.join(" · ")}` : "—",
        g.opp_trap ? "named trap detected" : ""),
      tile("Avg win% loss", acc.avg_winprob_loss ?? "—"),
      tile("Mistakes", `${acc.mistake ?? 0} + ${acc.blunder ?? 0}`, "mistakes + blunders")),
    el("div", {},   // wrapper: el() drops nulls, native append() would not
      g.opp_trap && TRAP_LESSONS[g.opp_trap] ? el("div", { class: "card",
        style: "margin-bottom:14px;border-left:3px solid var(--warning)" },
        el("b", {}, `⚔️ Named pattern: ${g.opp_trap}. `),
        "This one has a known defense — ",
        el("a", { href: "#", onclick: (e) => {
          e.preventDefault(); openLesson(main, navigate, TRAP_LESSONS[g.opp_trap][0]);
        } }, `📚 ${TRAP_LESSONS[g.opp_trap][1]}`)) : null,
      (g.opp_strikes || []).length ? card("What the opponent hit him with",
        el("table", { class: "data" },
          el("thead", {}, el("tr", {}, ...["Move", "They played", "Tactic"].map(h => el("th", {}, h)))),
          el("tbody", {}, g.opp_strikes.map(s => {
            const lesson = MOTIF_MAP && { "Fork": MOTIF_MAP.missed_fork, "Checkmate": MOTIF_MAP.got_mated,
              "Back-rank mate": MOTIF_MAP.back_rank, "Won material": MOTIF_MAP.left_piece_hanging }[s.label];
            return el("tr", {},
              el("td", {}, String(s.move_number)),
              el("td", {}, s.san),
              el("td", {}, `⚔️ ${s.label}`,
                lesson ? el("a", { href: "#", style: "margin-left:10px", title: `Academy: ${lesson.title}`,
                  onclick: (e) => { e.preventDefault(); openLesson(main, navigate, lesson.lesson_id); } },
                  "📚 defend this") : null));
          })))) : null,
      (g.opp_strikes || []).length ? el("div", { style: "height:14px" }) : null),
    card("Key moments",
      mistakes.length
        ? el("table", { class: "data" },
            el("thead", {}, el("tr", {}, ...["Move", "Played", "Type", "Better was", "Why it mattered", ""].map(h => el("th", {}, h)))),
            el("tbody", {}, mistakes.map(m => {
              const lesson = lessonFor(m.motifs);
              return el("tr", {},
                el("td", {}, String(Math.ceil(m.ply / 2))),
                el("td", {}, m.san),
                el("td", {}, el("span", { class: `pill ${m.classification === "blunder" ? "loss" : "draw"}` }, m.classification)),
                el("td", {}, m.best_san || m.best_uci || "—"),
                el("td", {}, (m.motifs || []).join(", ") || `−${Math.round(m.winprob_before - m.winprob_after)}% win chance`),
                el("td", {}, lesson ? el("a", { href: "#", title: `Academy: ${lesson.title}`,
                  onclick: (e) => { e.preventDefault(); openLesson(main, navigate, lesson.lesson_id); } },
                  "📚 Learn this") : null));
            })))
        : el("div", { class: "empty" }, g.analyzed_at ? "Clean game — no player mistakes flagged. 🎉" : "Not analyzed yet.")),
    el("div", { style: "margin-top:14px" }),
    card("Coach's commentary", el("div", { id: "commentaryBox" })));

  const box = document.getElementById("commentaryBox");
  const showNote = (content) => {
    box.innerHTML = renderMarkdown(content);
  };
  const existing = await get(`/llm/game/${id}/commentary`);
  if (existing.content) {
    showNote(existing.content);
  } else if (g.analyzed_at) {
    const btn = el("button", { class: "ghost" }, "✨ Write commentary");
    btn.addEventListener("click", async () => {
      btn.disabled = true; btn.textContent = "Coach is writing…";
      try {
        const r = await post(`/llm/game/${id}/commentary`);
        showNote(r.content);
      } catch (e) { toast(e.message); btn.disabled = false; btn.textContent = "✨ Write commentary"; }
    });
    box.append(btn, el("span", { class: "mut", style: "margin-left:10px" },
      "AI commentary grounded in the engine analysis above."));
  } else {
    box.append(el("span", { class: "mut" }, "Analyze the game first."));
  }
}

// ------------------------------------------------------------------ openings

const REP_ICONS = { info: "📖", leak: "🚨", study: "📚" };

async function openings() {
  const [rows, repW, repB] = await Promise.all([
    get("/openings"), get("/repertoire?color=white"), get("/repertoire?color=black")]);
  main.innerHTML = "";
  main.append(el("h1", { style: "margin:0 0 14px;font-size:22px" }, "Opening repertoire"));

  // --- his real repertoire + where he leaves book
  for (const rep of [repW, repB]) {
    if (!rep.findings.length && !rep.lines.length) continue;
    const box = el("div", {});
    rep.findings.forEach(f => box.append(el("div", { class: `finding ${f.kind === "leak" ? "weakness" : "pattern"}` },
      el("div", { class: "fi" }, REP_ICONS[f.kind] || "📖"),
      el("div", {}, el("p", { style: "margin:0" }, f.text)))));
    if (rep.lines.length) {
      box.append(el("table", { class: "data", style: "margin-top:8px" },
        el("thead", {}, el("tr", {}, ...["His most-played lines", "Games", "Score"].map(h => el("th", {}, h)))),
        el("tbody", {}, rep.lines.slice(0, 6).map(l => el("tr", {},
          el("td", { style: "font-family:ui-monospace,monospace;font-size:13px" }, l.line),
          el("td", {}, String(l.n)),
          el("td", {}, `${l.score_pct}% (${l.w}W ${l.l}L ${l.d}D)`))))));
    }
    main.append(card(`His book as ${rep.color} — what he actually plays (${rep.games} games)`, box),
      el("div", { style: "height:12px" }));
  }

  // --- repertoire trainer
  const trainerBox = el("div", { id: "repTrainer" });
  main.append(card("Repertoire trainer — fix the lines that leak", trainerBox),
    el("div", { style: "height:12px" }));
  const loadTrainer = async () => {
    const queue = await get("/repertoire/queue");
    trainerBox.innerHTML = "";
    if (!queue.length) {
      trainerBox.append(
        el("p", { class: "mut", style: "margin:0 0 10px" },
          "Drills come from positions he keeps reaching where his usual move loses ground — the engine knows a better plan."),
        el("button", { class: "ghost", onclick: async (ev) => {
          ev.target.disabled = true;
          const r = await post("/repertoire/drills");
          toast(r.created ? `${r.created} repertoire drills built` : "No leaky repeated positions found (yet) — that's fine");
          loadTrainer();
        } }, "Build drills from his games"));
      return;
    }
    const playerBox = el("div", {});
    trainerBox.append(playerBox);
    new PuzzlePlayer(playerBox).start(queue);
  };
  loadTrainer();

  // --- score by opening family (the original charts)
  for (const color of ["white", "black"]) {
    main.append(card(`As ${color} — score % by opening (min 2 games)`,
      el("div", { id: `op-${color}` })));
    main.append(el("div", { style: "height:12px" }));
  }
  for (const color of ["white", "black"]) {
    const data = rows.filter(r => r.color === color && r.n >= 2).slice(0, 12)
      .map(r => ({ label: r.opening, value: r.score_pct, sub: `${r.n} games — ${r.w}W ${r.l}L ${r.d}D`,
        color: r.score_pct >= 55 ? "var(--series-3)" : r.score_pct <= 45 ? "var(--series-2)" : "var(--series-1)" }));
    barChart(document.getElementById(`op-${color}`), data, { unit: "%", max: 100 });
  }
}

// ------------------------------------------------------------------- puzzles

// one honest line about the Stockfish check every puzzle goes through
function verifyNote(v) {
  if (!v) return null;
  if (!v.engine) return el("div", { class: "card", style: "margin-bottom:14px;border-color:var(--bad, #c0392b)" },
    el("b", {}, "Stockfish isn't installed, so new puzzles are paused. "),
    el("span", { class: "mut" }, "Every puzzle is checked by Stockfish before he sees it; install it (brew install stockfish) and they'll appear."));
  const parts = [`${v.shown} checked by Stockfish and ready`];
  if (v.pending) parts.push(`${v.pending} being checked${v.running ? " now" : ""}`);
  if (v.removed) parts.push(`${v.removed} removed because Stockfish disagreed`);
  if (v.shortened) parts.push(`${v.shortened} shortened to the part that holds up`);
  return el("p", { class: "mut", style: "margin:-4px 0 14px;font-size:13px" },
    "✓ " + parts.join(" · ") + ". He never sees a puzzle that hasn't passed.");
}

async function puzzles() {
  const [stats, verification] = await Promise.all([
    get("/puzzles/stats"), get("/puzzles/verification").catch(() => null)]);
  main.innerHTML = "";
  main.append(
    el("div", { class: "row", style: "margin-bottom:12px" },
      el("h1", { style: "margin:0;font-size:22px" }, "Puzzle trainer"),
      el("div", { class: "spacer" }),
      el("button", { class: "ghost", onclick: async () => {
        const r = await post("/puzzles/backfill"); toast(`${r.created} new puzzles generated`); navigate("puzzles");
      } }, "Generate from games")),
    el("div", { class: "grid cols-4", style: "margin-bottom:14px" },
      tile("Queue", stats.total_puzzles), tile("Streak", `${stats.streak_days}🔥`),
      tile("Solved today", stats.solved_today), tile("Accuracy", stats.accuracy_pct != null ? `${stats.accuracy_pct}%` : "—")),
    verifyNote(verification) || "",
    el("div", { class: "card tr-card", id: "trainer" },
      el("h2", { style: "margin:0 0 4px;font-size:17px" }, "Strategy training"),
      el("p", { class: "mut", style: "margin:0 0 12px" },
        "Pick strategies to train. Sets start with his own recent mistakes that used the idea, then fill with Academy puzzles.")),
    el("div", { class: "row", style: "margin:4px 0 8px" },
      el("h2", { id: "playerTitle", style: "margin:0;font-size:17px" }, "Today's set"), el("div", { class: "spacer" }),
      el("button", { class: "ghost", id: "backDaily", style: "display:none", onclick: () => navigate("puzzles") }, "Back to today's set")),
    el("div", { class: "card", id: "player" }));
  const play = (set, title) => {
    document.getElementById("playerTitle").textContent = title;
    document.getElementById("backDaily").style.display = "";
    new PuzzlePlayer(document.getElementById("player"), { onSetDone: () => navigate("puzzles") }).start(set);
    document.getElementById("player").scrollIntoView({ behavior: "smooth", block: "start" });
  };
  strategyTrainer(document.getElementById("trainer"), {
    onTrain: (set, title) => play(set, `Training: ${title}`),
    onPlayOne: (p, title) => play([p], `${p.label || "Mistake"} ${title}`),
  });
  const player = new PuzzlePlayer(document.getElementById("player"));
  player.start(await get("/puzzles/daily"));
}

// -------------------------------------------------------------------- rivals

async function rivals() {
  const list = await get("/rivals");
  main.innerHTML = "";
  const form = el("div", { class: "card", style: "margin-bottom:14px" },
    el("h2", { style: "margin:0 0 10px;font-size:16px" }, "Add a rival"),
    el("div", { class: "row" },
      el("input", { id: "rvName", placeholder: "Name (required)" }),
      el("input", { id: "rvLi", placeholder: "Lichess username" }),
      el("input", { id: "rvCc", placeholder: "Chess.com username" }),
      el("button", { onclick: async () => {
        const name = document.getElementById("rvName").value.trim();
        if (!name) return toast("Name required");
        await post("/rivals", { name,
          lichess_username: document.getElementById("rvLi").value.trim() || null,
          chesscom_username: document.getElementById("rvCc").value.trim() || null });
        navigate("rivals");
      } }, "Add")));
  main.append(el("h1", { style: "margin:0 0 14px;font-size:22px" }, "Rival prep"), form);
  if (!list.length) main.append(el("div", { class: "empty" },
    "Add the kids he faces repeatedly at tournaments — the app scouts their public games and builds prep puzzles."));
  for (const r of list) main.append(rivalCard(r));
}

const FIND_ICONS = { weapon: "⚔️", weakness: "🎯", pattern: "🔍" };

function rivalCard(r) {
  const rep = r.scout_report;
  const body = el("div", {});
  if (rep) {
    body.append(el("p", { class: "mut", style: "margin:4px 0 10px" },
      `Scouted ${fmtDate(r.scouted_at)} · ${rep.recent_results?.n ?? 0} games analyzed · ` +
      `${rep.prep_puzzles_created ?? 0} prep puzzles built`));

    const findings = rep.findings || [];
    if (findings.length) {
      const groups = [["weapon", "Their weapons — defend against these"],
                      ["weakness", "Their weaknesses — punish these"],
                      ["pattern", "Patterns"]];
      for (const [kind, title] of groups) {
        const items = findings.filter(f => f.kind === kind);
        if (!items.length) continue;
        body.append(el("h4", { style: "margin:12px 0 6px;font-size:13px;text-transform:uppercase;letter-spacing:.05em;color:var(--muted)" }, title));
        items.forEach(f => body.append(el("div", { class: `finding ${f.kind}` },
          el("div", { class: "fi" }, FIND_ICONS[f.kind]),
          el("div", {}, el("h4", {}, f.title), el("p", {}, f.detail)))));
      }
    } else {
      // older scout report without findings — show the legacy summary
      (rep.advice || []).forEach(a => body.append(el("p", { style: "margin:4px 0" }, "• " + a)));
      body.append(el("p", { class: "mut" }, "Re-scout to generate the full findings + learning plan."));
    }

    const plan = rep.learn_plan || [];
    if (plan.length) {
      const planBox = el("div", { class: "card", style: "margin-top:12px" },
        el("h3", { style: "margin:0 0 6px;font-size:15px" }, `📋 Learning plan vs ${r.name}`));
      plan.forEach((s, i) => {
        const row = el("div", { class: "plan-step" },
          el("div", { class: "num" }, String(i + 1)),
          el("div", { style: "flex:1" },
            el("div", { class: "tag" }, s.step),
            el("h4", {}, s.title),
            el("p", {}, s.detail)));
        if (s.action?.type === "puzzles") {
          row.append(el("button", {
            class: "ghost", style: "align-self:center;white-space:nowrap",
            onclick: async () => {
              const q = s.action.theme ? `&theme=${encodeURIComponent(s.action.theme)}` : "";
              const list = await get(`/puzzles/daily?rival=${encodeURIComponent(r.name)}${q}`);
              showRivalPuzzles(r, list);
            },
          }, `Train${s.ready ? ` (${s.ready})` : ""}`));
        } else if (s.action?.type === "games") {
          row.append(el("button", { class: "ghost", style: "align-self:center",
            onclick: () => { location.hash = "games"; navigate("games"); } }, "Open"));
        }
        planBox.append(row);
      });
      body.append(planBox);
    }
  } else {
    body.append(el("p", { class: "mut" }, "Not scouted yet — hit Scout to analyze their public games."));
  }
  return el("div", { class: "card", style: "margin-bottom:12px" },
    el("div", { class: "row" },
      el("h3", { style: "margin:0" }, r.name),
      el("span", { class: "mut" }, [r.lichess_username && `lichess:${r.lichess_username}`,
        r.chesscom_username && `chess.com:${r.chesscom_username}`].filter(Boolean).join(" · ")),
      el("div", { class: "spacer" }),
      el("button", { class: "ghost", onclick: async (ev) => {
        ev.target.disabled = true; ev.target.textContent = "Scouting…";
        try { await post(`/rivals/${r.id}/scout`); toast("Scout report ready"); navigate("rivals"); }
        catch (e) { toast("Scouting failed: " + e.message); ev.target.disabled = false; ev.target.textContent = "Scout"; }
      } }, rep ? "Re-scout" : "Scout"),
      el("button", { class: "ghost", onclick: async () => {
        const puzzlesForRival = await get(`/puzzles/daily?rival=${encodeURIComponent(r.name)}`);
        showRivalPuzzles(r, puzzlesForRival);
      } }, "Prep puzzles"),
      rep ? el("button", { class: "ghost", onclick: async (ev) => {
        ev.target.disabled = true; ev.target.textContent = "Writing…";
        try {
          const brief = await post(`/llm/rival/${r.id}/brief`);
          const d = el("div", { class: "card", style: "margin-top:10px" });
          d.innerHTML = renderMarkdown(brief.content);
          ev.target.closest(".card").append(d);
          ev.target.textContent = "✨ Pep talk";
        } catch (e) { toast(e.message); ev.target.textContent = "✨ Pep talk"; }
        ev.target.disabled = false;
      } }, "✨ Pep talk") : null,
      el("button", { class: "ghost", onclick: async () => { await del(`/rivals/${r.id}`); navigate("rivals"); } }, "✕")),
    body);
}

function showRivalPuzzles(r, list) {
  main.innerHTML = "";
  main.append(
    el("div", { class: "row", style: "margin-bottom:12px" },
      el("button", { class: "ghost", onclick: () => navigate("rivals") }, "← Rivals"),
      el("h1", { style: "margin:0;font-size:20px" }, `Prep vs ${r.name}`)),
    el("div", { class: "card", id: "player" }));
  new PuzzlePlayer(document.getElementById("player")).start(list);
}

// --------------------------------------------------------------- tournaments

async function tournaments() {
  const rows = await get("/tournaments");
  main.innerHTML = "";
  main.append(el("div", { class: "row", style: "margin-bottom:12px" },
    el("h1", { style: "margin:0;font-size:22px" }, "Tournaments"),
    el("div", { class: "spacer" }),
    el("button", { class: "ghost", onclick: async (ev) => {
      ev.target.disabled = true; ev.target.textContent = "Refreshing…";
      const r = await post("/tournaments/refresh");
      const parts = Object.entries(r).map(([src, v]) =>
        v && v.error ? `${src}: FAILED` : `${src}: ${v?.found ?? 0} found`);
      toast(parts.join(" · "), 6000);
      navigate("tournaments");
    } }, "Refresh listings")));

  const groups = [
    ["Near home (Seattle / Eastside)", rows.filter(t => t.near_home && !t.online)],
    ["Regional & national (travel)", rows.filter(t => !t.near_home && !t.online)],
    ["Online events", rows.filter(t => t.online)],
  ];
  for (const [title, list] of groups) {
    main.append(el("h2", { style: "font-size:17px;margin:18px 0 8px" }, title));
    if (!list.length) { main.append(el("div", { class: "empty" }, "Nothing listed — try Refresh.")); continue; }
    const table = el("table", { class: "data" },
      el("thead", {}, el("tr", {}, ...["Date", "Event", "Where", "Sections", "Status", ""].map(h => el("th", {}, h)))),
      el("tbody", {}, list.map(t => el("tr", {},
        el("td", {}, t.starts_at ? fmtDate(t.starts_at) : "ongoing"),
        el("td", {}, t.url ? el("a", { href: t.url, target: "_blank" }, t.name) : t.name,
          t.recurring_note ? el("div", { class: "mut" }, t.recurring_note) : null),
        el("td", {}, t.city || "—"),
        el("td", {}, t.sections || "—"),
        el("td", {}, statusSel(t)),
        el("td", { class: "mut" }, t.source)))));
    main.append(el("div", { class: "card", style: "padding:6px 10px" }, table));
  }
  main.append(el("div", { class: "card", style: "margin-top:16px" },
    el("h2", { style: "margin:0 0 10px;font-size:16px" }, "Add manually"),
    el("div", { class: "row" },
      el("input", { id: "tName", placeholder: "Event name" }),
      el("input", { id: "tDate", type: "date" }),
      el("input", { id: "tCity", placeholder: "City" }),
      el("input", { id: "tUrl", placeholder: "Link (optional)" }),
      el("button", { onclick: async () => {
        const name = document.getElementById("tName").value.trim();
        if (!name) return toast("Name required");
        await post("/tournaments", { name, starts_at: document.getElementById("tDate").value || null,
          city: document.getElementById("tCity").value || null, url: document.getElementById("tUrl").value || null });
        navigate("tournaments");
      } }, "Add"))));
}

function statusSel(t) {
  const sel = el("select", {},
    ...["new", "interested", "registered", "played", "skipped"].map(s =>
      el("option", { value: s, ...(t.status === s ? { selected: "" } : {}) }, s)));
  sel.addEventListener("change", async () => {
    await post(`/tournaments/${t.id}/status`, { status: sel.value });
    if (sel.value === "skipped") navigate("tournaments");
  });
  return sel;
}

// ------------------------------------------------------------------- roadmap

async function roadmap() {
  const r = await get("/roadmap");
  main.innerHTML = "";
  main.append(
    el("h1", { style: "margin:0 0 6px;font-size:22px" }, "The road to Grandmaster"),
    el("p", { class: "mut", style: "max-width:760px" }, r.honest_note),
    el("div", { class: "card", style: "margin:14px 0" },
      el("h2", { style: "margin:0 0 6px;font-size:16px" }, `Now: ${r.current.name}`),
      el("div", { class: "mut" }, r.current.band),
      el("p", { style: "margin:8px 0" }, el("b", {}, "Goal: "), r.current.goal),
      el("b", {}, "This stage's weekly rhythm:"),
      el("ul", {}, r.current.weekly.map(w => el("li", {}, w))),
      el("p", { style: "margin:6px 0 0" }, el("b", {}, "Graduates when: "), r.current.graduate_when)));

  r.stages.forEach((s, i) => {
    const cls = i < r.current_index ? "done" : i === r.current_index ? "current" : "";
    main.append(el("div", { class: `stage ${cls}` },
      el("div", { class: "dot" }, i < r.current_index ? "✓" : String(i + 1)),
      el("div", {},
        el("h3", {}, s.name),
        el("div", { class: "band" }, s.band),
        el("p", { style: "margin:4px 0 0;font-size:14px" }, s.goal),
        el("details", {}, el("summary", {}, "Skills & weekly plan"),
          el("b", { style: "font-size:13px" }, "Skills to build:"),
          el("ul", {}, s.skills.map(k => el("li", {}, k))),
          el("b", { style: "font-size:13px" }, "Weekly rhythm:"),
          el("ul", {}, s.weekly.map(k => el("li", {}, k)))))));
  });
}

// ------------------------------------------------------------------ AI coach

async function aicoach() {
  const status = await get("/llm/status");
  main.innerHTML = "";
  main.append(el("div", { class: "row", style: "margin-bottom:12px" },
    el("h1", { style: "margin:0;font-size:22px" }, "AI Coach"),
    el("span", { class: "mut" }, status.configured ? status.model : ""),
    el("div", { class: "spacer" }),
    el("button", { class: "ghost", id: "reportBtn" }, "Weekly report"),
    el("button", { class: "ghost", onclick: async () => {
      if (confirm("Clear the chat history?")) { await del("/llm/chat"); navigate("aicoach"); }
    } }, "Clear chat")));

  if (!status.configured) {
    main.append(el("div", { class: "card", style: "border-left:3px solid var(--warning)" },
      el("b", {}, "No Anthropic API key configured. "),
      "Add one in ", el("a", { href: "#settings", onclick: (e) => { e.preventDefault(); navigate("settings"); } }, "Settings"),
      " — it stays in local config.json on this Mac. Get a key at ",
      el("a", { href: "https://platform.claude.com", target: "_blank" }, "platform.claude.com"), "."));
    return;
  }

  const reportBox = el("div");
  const chatBox = el("div", { style: "max-height:52vh;overflow-y:auto;padding:4px 2px" });
  const input = el("textarea", { rows: 2, style: "flex:1",
    placeholder: "Ask the coach… e.g. \"why does he keep losing with black?\" or \"what should we train before the next tournament?\"" });
  const sendBtn = el("button", {}, "Ask");

  const bubble = (role, text) => el("div", {
    style: `margin:8px 0;padding:10px 14px;border-radius:12px;max-width:85%;` +
      (role === "user"
        ? "background:color-mix(in oklab, var(--accent) 14%, var(--surface));margin-left:auto"
        : "background:var(--surface);border:1px solid var(--border)"),
  }, role === "user" ? text : rawHtml(renderMarkdown(text)));

  function rawHtml(html) {
    const d = document.createElement("div");
    d.innerHTML = html;
    return d;
  }

  const history = await get("/llm/chat");
  history.forEach(h => chatBox.append(bubble(h.role, h.text)));
  if (!history.length) {
    chatBox.append(el("div", { class: "empty" },
      "Ask anything about his chess — answers are grounded in his actual games, analysis, and training data."));
  }

  const send = async () => {
    const msg = input.value.trim();
    if (!msg) return;
    input.value = "";
    sendBtn.disabled = true;
    chatBox.append(bubble("user", msg));
    const thinking = el("div", { class: "mut", style: "padding:8px 14px" }, "Coach is thinking…");
    chatBox.append(thinking);
    chatBox.scrollTop = chatBox.scrollHeight;
    try {
      const r = await post("/llm/chat", { message: msg });
      thinking.remove();
      chatBox.append(bubble("assistant", r.reply));
    } catch (e) {
      thinking.remove();
      chatBox.append(el("div", { class: "mut", style: "color:var(--critical);padding:8px 14px" }, e.message));
    }
    sendBtn.disabled = false;
    chatBox.scrollTop = chatBox.scrollHeight;
  };
  sendBtn.addEventListener("click", send);
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send(); }
  });

  main.append(reportBox,
    el("div", { class: "card" }, chatBox,
      el("div", { class: "row", style: "margin-top:10px" }, input, sendBtn)));

  document.getElementById("reportBtn").addEventListener("click", async (ev) => {
    ev.target.disabled = true; ev.target.textContent = "Writing report…";
    try {
      const r = await post("/llm/weekly-report");
      reportBox.innerHTML = "";
      reportBox.append(el("div", { class: "card", style: "margin-bottom:14px" },
        el("div", { class: "mut" },
          `Coach's report · ${fmtDate(r.created_at)}${r.cached ? " (cached — " : " ("}`,
          el("a", { href: "#", onclick: async (e) => {
            e.preventDefault(); await post("/llm/weekly-report?force=true"); navigate("aicoach");
          } }, "regenerate"), ")"),
        rawHtml(renderMarkdown(r.content))));
    } catch (e) { toast(e.message); }
    ev.target.disabled = false; ev.target.textContent = "Weekly report";
  });
}

// ------------------------------------------------------------------- journal

async function journal() {
  const rows = await get("/journal");
  main.innerHTML = "";
  const ta = el("textarea", { rows: 3, style: "width:100%",
    placeholder: "Coach's note — what did we learn this week? Tournament observations, mindset, goals…" });
  main.append(
    el("h1", { style: "margin:0 0 14px;font-size:22px" }, "Coach's journal"),
    el("div", { class: "card", style: "margin-bottom:14px" }, ta,
      el("div", { class: "row", style: "margin-top:8px" },
        el("div", { class: "spacer" }),
        el("button", { onclick: async () => {
          if (!ta.value.trim()) return;
          await post("/journal", { text: ta.value.trim() }); navigate("journal");
        } }, "Save note"))),
    ...rows.map(r => el("div", { class: "card", style: "margin-bottom:10px" },
      el("div", { class: "mut" }, `${fmtDate(r.created_at)} · ${r.author}`),
      el("p", { style: "margin:6px 0 0;white-space:pre-wrap" }, r.text))));
  if (!rows.length) main.append(el("div", { class: "empty" }, "First note goes here — after the next tournament, write down three things."));
}

// ------------------------------------------------------------------ settings

async function settings() {
  const cfg = await get("/settings");
  main.innerHTML = "";
  const fields = [
    ["player_name", "Player name"], ["lichess_username", "Lichess username"],
    ["chesscom_username", "Chess.com username"], ["nwsrs_id", "NWSRS ID"],
    ["uscf_id", "USCF ID"], ["home_area", "Home area"],
    ["engine_path", "Stockfish path (blank = auto-detect)"],
    ["engine_movetime_ms", "Engine ms per move"], ["puzzle_daily_target", "Daily puzzle target"],
    ["sync_interval_minutes", "Auto-sync new games every N minutes (0 = manual only)"],
    ["anthropic_api_key", "Anthropic API key (stays in local config.json)"],
    ["llm_model", "AI coach model"],
    ["kid_pin", "Parent PIN (locks this dashboard away from kid mode)"],
  ];
  const SECRETS = { anthropic_api_key: 1, kid_pin: 1 };
  const inputs = {};
  main.append(el("h1", { style: "margin:0 0 14px;font-size:22px" }, "Settings"),
    el("div", { class: "card" },
      ...fields.map(([k, label]) => el("div", { style: "margin-bottom:10px" },
        el("div", { class: "mut" }, label),
        inputs[k] = el("input", {
          value: cfg[k] ?? "",
          ...(SECRETS[k] ? { type: "password", placeholder:
            cfg[`${k}_set`] ? "saved — type to replace" : "" } : {}),
          style: "width:100%;max-width:420px" }))),
      el("button", { onclick: async () => {
        const body = {};
        for (const [k] of fields) {
          let v = inputs[k].value;
          if (["engine_movetime_ms", "puzzle_daily_target", "sync_interval_minutes"].includes(k)) v = parseInt(v || "0", 10);
          body[k] = v;
        }
        await post("/settings", body); toast("Saved");
      } }, "Save")),
    el("div", { style: "height:14px" }),
    el("div", { class: "card" },
      el("h2", { style: "margin:0 0 6px;font-size:16px" }, "Database backups"),
      el("p", { class: "mut", style: "margin:0 0 10px" },
        "A dated copy of the database is saved to data/backups/ automatically each day the app starts (2 weeks kept)."),
      el("div", { id: "backupList", class: "mut" }, "Loading…"),
      el("div", { style: "margin-top:10px" },
        el("button", { class: "ghost", onclick: async (ev) => {
          ev.target.disabled = true;
          await post("/backups"); toast("Backup written");
          navigate("settings");
        } }, "Back up now"))),
    el("p", { class: "mut", style: "margin-top:12px" },
      "Nirvaan's view lives at ", el("a", { href: "/kid" }, "/kid"), " — bookmark it on his device."));

  const bl = await get("/backups");
  const box = document.getElementById("backupList");
  box.textContent = bl.backups.length
    ? bl.backups.slice(0, 5).map(b => `${b.date} (${(b.bytes / 1e6).toFixed(1)} MB)`).join(" · ")
      + (bl.backups.length > 5 ? ` · +${bl.backups.length - 5} more` : "")
    : "No backups yet — one is written next time the app starts.";
}

// ---------------------------------------------------------------- PIN gate

async function boot() {
  try {
    const gate = await get("/gate");
    if (gate.pin_required && sessionStorage.getItem("cc_gate") !== "ok") {
      main.innerHTML = "";
      const input = el("input", { type: "password", placeholder: "Parent PIN",
        style: "font-size:18px;text-align:center;width:180px" });
      const msg = el("div", { class: "mut", style: "min-height:20px;margin-top:8px" });
      const tryPin = async () => {
        try {
          await post("/gate", { pin: input.value });
          sessionStorage.setItem("cc_gate", "ok");
          boot();
        } catch (e) { msg.textContent = "Wrong PIN — try again"; input.value = ""; }
      };
      main.append(el("div", { style: "text-align:center;padding:80px 20px" },
        el("div", { style: "font-size:44px" }, "🔒"),
        el("h2", {}, "Parent dashboard"),
        el("p", { class: "mut" }, "Nirvaan — this side is for grown-ups. Your page is at /kid 🚀"),
        el("div", { style: "margin-top:14px" }, input),
        el("div", { style: "margin-top:10px" },
          el("button", { onclick: tryPin }, "Unlock")),
        msg));
      input.addEventListener("keydown", (e) => { if (e.key === "Enter") tryPin(); });
      input.focus();
      return;
    }
  } catch (e) { /* gate unavailable — proceed */ }
  navigate(location.hash.slice(1) || "overview");
}
boot();

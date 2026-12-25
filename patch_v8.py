import re

src = open('app.js', encoding='utf-8').read()
orig_len = len(src)

# === 1. Remove heatmap ===
src = src.replace('  heatmapOn: false,\n', '')
src = re.sub(r'async function paintHeatmap\(\) \{.*?\n\}\n', '', src, flags=re.DOTALL)
src = re.sub(r'async function toggleHeatmap\(\) \{.*?\n\}\n', '', src, flags=re.DOTALL)
src = src.replace('  if (state.heatmapOn) paintHeatmap();\n', '')
src = src.replace('  if (state.heatmapOn) paintHeatmap();', '')
src = src.replace('  document.getElementById("heatmap-btn").addEventListener("click", toggleHeatmap);\n', '')
src = src.replace('  document.getElementById("heatmap-btn").addEventListener("click", toggleHeatmap);', '')

# === 2. markBrilliant ===
mark_brilliant = '''
function markBrilliant(sq) {
  const cell = _cellBySq(sq);
  if (!cell) return;
  cell.querySelectorAll(".brilliant-badge").forEach(b => b.remove());
  const img = document.createElement("img");
  img.src = "assets/brilliant.svg";
  img.className = "brilliant-badge";
  img.alt = "!!";
  cell.appendChild(img);
}

'''
src = src.replace('function cleanExplanation(x) {', mark_brilliant + 'function cleanExplanation(x) {', 1)

src = src.replace(
  '      sfx.brilliant();\n      setPrompt("\u2713 " + pos.m + " \u2014 brilliant! Watch the continuation\u2026", "good");',
  '      sfx.brilliant();\n      markBrilliant(algToIdx(mv.to));\n      setPrompt("\u2713 " + pos.m + " \u2014 brilliant! Watch the continuation\u2026", "good");'
)

src = src.replace(
  '    renderBoard();\n    const bcell = _cellBySq(algToIdx(mv.to));\n    if (bcell) bcell.classList.add("brilliant");',
  '    renderBoard();\n    markBrilliant(algToIdx(mv.to));'
)

# === 3. Queen icon ===
src = src.replace(
  '  document.getElementById("me-elo").textContent = meElo ? "(" + meElo + ")" : "";\n',
  '  document.getElementById("me-elo").textContent = meElo ? "(" + meElo + ")" : "";\n  const oppQ = document.getElementById("opp-queen");\n  const meQ = document.getElementById("me-queen");\n  if (oppQ) oppQ.style.backgroundImage = "url(assets/pieces/" + (userIsWhite ? "b" : "w") + "Q.svg)";\n  if (meQ) meQ.style.backgroundImage = "url(assets/pieces/" + (userIsWhite ? "w" : "b") + "Q.svg)";\n',
  1
)

# === 4. Player stats ===
src = src.replace(
  '  let openingsHtml = "";\n  if (pData && pData.top_openings) {',
  '  const totalBrilliants = p ? p.count : 0;\n  const solvedUnique = new Set(pHist.filter(h => h.ok).map(h => h.key)).size;\n  const pctSolved = totalBrilliants ? (solvedUnique / totalBrilliants * 100) : 0;\n  let openingsHtml = "";\n  if (pData && pData.top_openings) {'
)

src = src.replace(
  '''    '<div class="stat-card">' +
      '<div class="stat-row"><b>Positions available</b><b>' + (p ? p.count.toLocaleString() : 0) + '</b></div>' +
      '<div class="stat-row"><b>Your attempts</b><b>' + total + '</b></div>' +
      '<div class="stat-row"><b>Success rate</b><b class="' + (pct >= 60 ? "good" : "bad") + '">' + pct + '%</b></div>' +
    '</div>' +''',
  '''    '<div class="stat-card">' +
      '<div class="stat-row"><b>Total brilliants</b><b>' + totalBrilliants.toLocaleString() + '</b></div>' +
      '<div class="stat-row"><b>You solved</b><b class="good">' + solvedUnique + '</b></div>' +
      '<div class="progress"><div class="progress-bar" style="width:' + pctSolved.toFixed(1) + '%"></div></div>' +
      '<div class="stat-row"><b>Solved ratio</b><b class="good">' + pctSolved.toFixed(1) + '%</b></div>' +
      '<div class="stat-row"><b>Your attempts</b><b>' + total + '</b></div>' +
      '<div class="stat-row"><b>Success rate</b><b class="' + (pct >= 60 ? "good" : "bad") + '">' + pct + '%</b></div>' +
    '</div>' +'''
)

# === 5. TC filter ===
src = src.replace('  selectedPlayer: "all",\n', '  selectedPlayer: "all",\n  selectedTime: "all",\n', 1)

src = src.replace(
  '  const pool = [];\n  for (let i = 0; i < state.index.length; i++) {\n    const entry = state.index[i];\n    const d = entry[0], m = entry[1];\n    const pi = entry.length >= 5 ? entry[4] : null;\n    if (dIdx !== null && d !== dIdx) continue;\n    if (mIdx !== null && m !== mIdx) continue;\n    if (pIdx !== null && pi !== pIdx) continue;\n    pool.push(i);\n  }',
  '  const tcMap = { bullet: 0, blitz: 1, rapid: 2, other: 3 };\n  const pool = [];\n  for (let i = 0; i < state.index.length; i++) {\n    const entry = state.index[i];\n    const d = entry[0], m = entry[1], et = entry[3];\n    const pi = entry.length >= 5 ? entry[4] : null;\n    if (dIdx !== null && d !== dIdx) continue;\n    if (mIdx !== null && m !== mIdx) continue;\n    if (pIdx !== null && pi !== pIdx) continue;\n    if (state.selectedTime !== "all") {\n      const ok = state.selectedTime === "rapid" ? (et === 2 || et === 3) : et === tcMap[state.selectedTime];\n      if (!ok) continue;\n    }\n    pool.push(i);\n  }'
)

src = src.replace(
  '    globalIdx: state.current.globalIdx,\n  });',
  '    globalIdx: state.current.globalIdx, t: pos.t,\n  });'
)

src = src.replace(
  '  document.getElementById("save-btn").addEventListener("click", toggleSave);',
  '''  document.querySelectorAll(".tc-btn").forEach(b => {
    b.addEventListener("click", () => {
      document.querySelectorAll(".tc-btn").forEach(x => x.classList.remove("active"));
      b.classList.add("active");
      state.selectedTime = b.dataset.tc;
      buildPool();
      renderStats();
      try { dbSet("prefs", "time", state.selectedTime); } catch (e) {}
    });
  });
  document.getElementById("save-btn").addEventListener("click", toggleSave);'''
)

src = src.replace(
  'async function renderStats() {\n  const el = document.getElementById("tab-stats");\n  const hist = (await dbGet("history", "all")) || [];',
  'async function renderStats() {\n  const el = document.getElementById("tab-stats");\n  let hist = (await dbGet("history", "all")) || [];\n  if (state.selectedTime !== "all") {\n    hist = hist.filter(h => state.selectedTime === "rapid" ? (h.t === "rapid" || h.t === "other") : h.t === state.selectedTime);\n  }'
)

# === 6. Restart + SRS + daily goal ===
src = src.replace('  soundOn: true,\n', '  soundOn: true,\n  restartOnMistake: false,\n  srsMode: false,\n  srs: {},\n  dailyGoal: 10,\n  todayCount: 0,\n  todayDate: "",\n', 1)

restart_fn = '''
function restartCurrentPuzzle() {
  const pos = state.current.pos;
  state.game.load(pos.f);
  state.userMoves = [];
  state.attempts = 0;
  state.solved = false;
  state.selSq = null;
  state.legalTargets = [];
  state.lastMove = null;
  renderBoard();
  const side = state.userColor === "w" ? "White" : "Black";
  setPrompt(side + " to move \u2014 find the best move", "");
}

'''
src = src.replace('function handleWrongMove(mv) {', restart_fn + 'function handleWrongMove(mv) {', 1)

src = src.replace(
  'function handleWrongMove(mv) {\n  state.attempts++;\n  sfx.wrong();\n  if (state.attempts >= 3) {',
  'function handleWrongMove(mv) {\n  state.attempts++;\n  sfx.wrong();\n  if (state.restartOnMistake) {\n    restartCurrentPuzzle();\n    return;\n  }\n  if (state.attempts >= 3) {'
)

srs_fn = '''
function todayStr() {
  const d = new Date();
  return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
}

function bumpDaily() {
  const t = todayStr();
  if (state.todayDate !== t) { state.todayDate = t; state.todayCount = 0; }
  state.todayCount++;
  try { dbSet("prefs", "daily", { date: state.todayDate, count: state.todayCount }); } catch (e) {}
  updateDailyBar();
}

function updateDailyBar() {
  const el = document.getElementById("daily-goal-bar");
  if (!el) return;
  const goal = state.dailyGoal || 0;
  const pct = goal ? Math.min(100, state.todayCount / goal * 100) : 0;
  el.innerHTML = '<div class="daily-goal-fill" style="width:' + pct.toFixed(0) + '%"></div>';
}

function updateSrs(key, gi, q) {
  if (!state.srs) state.srs = {};
  const s = state.srs[key] || { ease: 2.5, interval: 0, reps: 0, due: 0, gi };
  if (q < 3) {
    s.reps = 0;
    s.interval = 1;
  } else {
    s.reps++;
    if (s.reps === 1) s.interval = 1;
    else if (s.reps === 2) s.interval = 3;
    else s.interval = Math.round(s.interval * s.ease);
    s.ease = Math.max(1.3, s.ease + (0.1 - (5 - q) * (0.08 + (5 - q) * 0.02)));
  }
  s.due = Date.now() + s.interval * 86400000;
  state.srs[key] = s;
  try { dbSet("srs", "all", state.srs); } catch (e) {}
}

'''
src = src.replace('async function saveHistory(entry) {', srs_fn + 'async function saveHistory(entry) {', 1)

src = src.replace(
  '  flashRatingDelta(rdelta);\n  showGameLink(pos);\n  saveProgress();',
  '  flashRatingDelta(rdelta);\n  showGameLink(pos);\n  const q = state.attempts === 0 ? 5 : 3;\n  updateSrs(pos.g + ":" + pos.n, state.current.globalIdx, q);\n  bumpDaily();\n  saveProgress();'
)

src = src.replace(
  '  flashRatingDelta(rdelta2);\n  showGameLink(pos);\n  saveProgress();',
  '  flashRatingDelta(rdelta2);\n  showGameLink(pos);\n  updateSrs(pos.g + ":" + pos.n, state.current.globalIdx, 1);\n  bumpDaily();\n  saveProgress();'
)

src = src.replace(
  '''  const pool = state.pool;
  if (!pool.length) { setPrompt("No positions match filters.", "bad"); return; }
  let idx;
  for (let tries = 0; tries < 20; tries++) {
    idx = pool[Math.floor(Math.random() * pool.length)];
    const pos = await getPosition(idx);
    const seenKey = pos.g + ":" + pos.n;
    if (!state.progress.seen[seenKey]) break;
  }''',
  '''  const pool = state.pool;
  if (!pool.length) { setPrompt("No positions match filters.", "bad"); return; }
  let idx;
  if (state.srsMode && state.srs) {
    const now = Date.now();
    const dueKeys = Object.keys(state.srs).filter(k => state.srs[k].due <= now);
    if (dueKeys.length) {
      const k = dueKeys[Math.floor(Math.random() * dueKeys.length)];
      idx = state.srs[k].gi;
    }
  }
  if (idx === undefined) {
    for (let tries = 0; tries < 20; tries++) {
      idx = pool[Math.floor(Math.random() * pool.length)];
      const pos = await getPosition(idx);
      const seenKey = pos.g + ":" + pos.n;
      if (!state.progress.seen[seenKey]) break;
    }
  }'''
)

src = src.replace(
  '  const soundBtn = document.getElementById("sound-btn");',
  '''  const restartCb = document.getElementById("restart-on-mistake");
  if (restartCb) restartCb.addEventListener("change", async () => {
    state.restartOnMistake = restartCb.checked;
    try { await dbSet("prefs", "restartOnMistake", state.restartOnMistake); } catch (e) {}
  });
  const srsCb = document.getElementById("srs-mode");
  if (srsCb) srsCb.addEventListener("change", async () => {
    state.srsMode = srsCb.checked;
    try { await dbSet("prefs", "srsMode", state.srsMode); } catch (e) {}
  });
  const dgSel = document.getElementById("daily-goal-select");
  if (dgSel) dgSel.addEventListener("change", async () => {
    state.dailyGoal = parseInt(dgSel.value, 10) || 0;
    try { await dbSet("prefs", "dailyGoal", state.dailyGoal); } catch (e) {}
    updateDailyBar();
  });
  const soundBtn = document.getElementById("sound-btn");'''
)

src = src.replace(
  '''  try {
    const t = await dbGet("prefs", "theme");
    if (t && t !== "default") document.documentElement.setAttribute("data-board", t);
    const ts = document.getElementById("theme-select");
    if (ts && t) ts.value = t;
  } catch (e) {}''',
  '''  try {
    const t = await dbGet("prefs", "theme");
    if (t && t !== "default") document.documentElement.setAttribute("data-board", t);
    const ts = document.getElementById("theme-select");
    if (ts && t) ts.value = t;
    const time = await dbGet("prefs", "time");
    if (time) {
      state.selectedTime = time;
      document.querySelectorAll(".tc-btn").forEach(b => {
        b.classList.toggle("active", b.dataset.tc === time);
      });
    }
    const rom = await dbGet("prefs", "restartOnMistake");
    if (rom !== undefined) {
      state.restartOnMistake = !!rom;
      const cb = document.getElementById("restart-on-mistake");
      if (cb) cb.checked = state.restartOnMistake;
    }
    const sm = await dbGet("prefs", "srsMode");
    if (sm !== undefined) {
      state.srsMode = !!sm;
      const cb = document.getElementById("srs-mode");
      if (cb) cb.checked = state.srsMode;
    }
    const dg = await dbGet("prefs", "dailyGoal");
    if (dg !== undefined) {
      state.dailyGoal = dg;
      const sel = document.getElementById("daily-goal-select");
      if (sel) sel.value = String(dg);
    }
    const daily = await dbGet("prefs", "daily");
    if (daily && daily.date === todayStr()) {
      state.todayDate = daily.date;
      state.todayCount = daily.count || 0;
    }
    const srs = await dbGet("srs", "all");
    if (srs) state.srs = srs;
  } catch (e) {}'''
)

src = src.replace(
  '  await nextPosition();\n  await renderRecentStrip();',
  '  await nextPosition();\n  await renderRecentStrip();\n  updateDailyBar();'
)

src = src.replace(
  '  document.getElementById("stat-line").textContent = "Seen: " + seen + " / " + state.index.length + " positions \u00b7 " + APP_VERSION;',
  '''  document.getElementById("stat-line").textContent = "Seen: " + seen + " / " + state.index.length + " positions \u00b7 " + APP_VERSION;
  let dgBar = document.getElementById("daily-goal-bar");
  if (!dgBar) {
    dgBar = document.createElement("div");
    dgBar.id = "daily-goal-bar";
    dgBar.className = "daily-goal-bar";
    const sl = document.getElementById("stat-line");
    if (sl && sl.parentNode) sl.parentNode.insertBefore(dgBar, sl.nextSibling);
  }
  updateDailyBar();'''
)

open('app.js', 'w', encoding='utf-8').write(src)
print("patched:", orig_len, "->", len(src))


// ────────────────────────── View Router (Brilliant Arena) ──────────────────────────
// Views live as <section data-view="NAME"> under #views. One is shown at a time.
const VIEW_NAMES = ["home", "training", "collection", "progress", "settings"];
let _activeView = "training";

function showView(name, opts = {}) {
  if (!VIEW_NAMES.includes(name)) return;
  // Hide all views, show the target
  for (const v of VIEW_NAMES) {
    const el = document.querySelector('section[data-view="' + v + '"]');
    if (el) el.classList.toggle("active", v === name);
  }
  // Sync nav
  document.querySelectorAll("[data-nav]").forEach(a => {
    a.classList.toggle("active", a.dataset.nav === name);
  });
  _activeView = name;
  // On entering home: refresh dashboard
  if (name === "home" && typeof renderHome === "function") renderHome();
  if (name === "progress" && typeof renderProgressView === "function") renderProgressView();
  if (name === "collection" && typeof renderCollectionView === "function") renderCollectionView();
  if (name === "settings" && typeof renderSettingsView === "function") renderSettingsView();
  // On entering training: ensure a position is loaded
  if (name === "training" && !state.current) {
    if (typeof nextPosition === "function") nextPosition();
  }
  // Scroll top
  window.scrollTo({ top: 0, behavior: "instant" in window ? "instant" : "auto" });
}










import { Chess } from "./lib/chess.js.min.js";

// ────────────────────────── Constants ──────────────────────────
const DIFFS = ["easy", "medium", "hard", "expert"];
const MOTIFS = ["queen_sac", "rook_sac", "minor_sac", "pawn_sac", "promotion", "capture", "quiet", "unknown"];
const TCS = ["bullet", "blitz", "rapid", "other"];
const CHUNK_SIZE = 1000;

// ────────────────────────── Audio (Web Audio synthesis) ──────────────────────────
class Sfx {
  constructor() { this.ctx = null; this.muted = false; }
  _ensure() {
    if (!this.ctx) this.ctx = new (window.AudioContext || window.webkitAudioContext)();
    if (this.ctx.state === "suspended") this.ctx.resume();
    return this.ctx;
  }
  _tone(freq, dur, type = "sine", gain = 0.18, delay = 0) {
    if (this.muted) return;
    const ctx = this._ensure();
    const t0 = ctx.currentTime + delay;
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = type; o.frequency.value = freq;
    g.gain.setValueAtTime(0, t0);
    g.gain.linearRampToValueAtTime(gain, t0 + 0.01);
    g.gain.exponentialRampToValueAtTime(0.001, t0 + dur);
    o.connect(g).connect(ctx.destination);
    o.start(t0); o.stop(t0 + dur + 0.02);
  }
  move() { this._tone(440, 0.06, "triangle", 0.15); }
  capture() { this._tone(330, 0.08, "square", 0.18); this._tone(220, 0.05, "triangle", 0.12, 0.02); }
  brilliant() {
    this._tone(523.25, 0.12, "triangle", 0.2, 0);
    this._tone(659.25, 0.12, "triangle", 0.2, 0.08);
    this._tone(783.99, 0.12, "triangle", 0.2, 0.16);
    this._tone(1046.5, 0.22, "sine", 0.22, 0.24);
  }
  wrong() { this._tone(220, 0.15, "sawtooth", 0.12); this._tone(165, 0.2, "sawtooth", 0.1, 0.08); }
  win() { this._tone(587.33, 0.1, "sine", 0.18, 0); this._tone(880, 0.2, "sine", 0.2, 0.08); }
}
const sfx = new Sfx();

// ────────────────────────── IndexedDB ──────────────────────────
const DB_NAME = "brilliant-trainer";
const DB_VERSION = 2;
const STORES = ["progress", "history", "saved"];

function openDB() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      for (const s of STORES) {
        if (!db.objectStoreNames.contains(s)) db.createObjectStore(s);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function dbGet(store, key) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(store, "readonly").objectStore(store).get(key);
    tx.onsuccess = () => resolve(tx.result);
    tx.onerror = () => reject(tx.error);
  });
}
async function dbSet(store, key, value) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(store, "readwrite").objectStore(store).put(value, key);
    tx.onsuccess = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}
async function dbGetAll(store) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(store, "readonly").objectStore(store).getAll();
    tx.onsuccess = () => resolve(tx.result);
    tx.onerror = () => reject(tx.error);
  });
}
async function dbDelete(store, key) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(store, "readwrite").objectStore(store).delete(key);
    tx.onsuccess = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

// ────────────────────────── State ──────────────────────────
const state = {
  index: [],
  chunkCache: new Map(),
  pool: [],
  current: null,
  game: null,
  userMoves: [],
  attempts: 0,
  solved: false,
  selSq: null,
  legalTargets: [],
  lastMove: null,
  selectedDiff: "hard",
  selectedMotif: "all",
  selectedPlayer: "all",
  selectedTime: "all",
  analysis: null,
  players: [],
  userColor: "w",
  _currentKey: null,
  _suppressClickUntil: 0,
  progress: {
    xp: 0,
    streak: 0,
    bestStreak: 0,
    level: 1,
    rating: 1500,
    ratingAttempts: 0,
    ratingWins: 0,
    seen: {},
  },
  soundOn: true,
  restartOnMistake: false,
  srsMode: false,
  srs: {},
  dailyGoal: 10,
  todayCount: 0,
  todayDate: "",
};

// ────────────────────────── Helpers ──────────────────────────
function show(id) { document.getElementById(id).classList.remove("hidden"); }
function hide(id) { document.getElementById(id).classList.add("hidden"); }

function setPrompt(text, cls = "") {
  const p = document.getElementById("prompt");
  p.textContent = text;
  p.className = cls;
}

function setVerdict(text, cls) {
  const v = document.getElementById("verdict");
  v.textContent = text;
  v.className = cls;
  show("verdict");
}

function setExplanation(text) {
  const e = document.getElementById("explanation");
  e.textContent = text;
  if (text) show("explanation"); else hide("explanation");
}

function squareName(sq, flip) {
  const f = "abcdefgh"[sq % 8];
  const r = Math.floor(sq / 8) + 1;
  return f + r;
}

function algToIdx(alg) {
  const f = "abcdefgh".indexOf(alg[0]);
  const r = parseInt(alg[1], 10) - 1;
  return r * 8 + f;
}

// ────────────────────────── Loading data ──────────────────────────
async function loadIndex() {
  const res = await fetch("data/index.json");
  state.index = await res.json();
  try {
    const pres = await fetch("data/players.json");
    state.players = await pres.json();
  } catch (e) { state.players = []; }
  const sel = document.getElementById("player-select");
  if (sel) {
    sel.innerHTML = '<option value="all">All</option>';
    for (const p of state.players) {
      const o = document.createElement("option");
      o.value = p.name;
      o.textContent = p.name + " (" + p.count + ")";
      sel.appendChild(o);
    }
  }
}

async function loadAnalysis() {
  if (state.analysis) return state.analysis;
  try {
    const res = await fetch("data/analysis.json");
    state.analysis = await res.json();
  } catch (e) { state.analysis = null; }
  return state.analysis;
}

async function getChunk(chunkIdx) {
  if (state.chunkCache.has(chunkIdx)) return state.chunkCache.get(chunkIdx);
  const res = await fetch("data/chunks/pos_" + String(chunkIdx).padStart(3, "0") + ".json");
  const arr = await res.json();
  state.chunkCache.set(chunkIdx, arr);
  return arr;
}

async function getPosition(globalIdx) {
  const chunkIdx = Math.floor(globalIdx / CHUNK_SIZE);
  const offset = globalIdx % CHUNK_SIZE;
  const chunk = await getChunk(chunkIdx);
  return chunk[offset];
}

// ────────────────────────── Pool building ──────────────────────────
function buildPool() {
  const dIdx = state.selectedDiff === "all" ? null : DIFFS.indexOf(state.selectedDiff);
  const mIdx = state.selectedMotif === "all" ? null : MOTIFS.indexOf(state.selectedMotif);
  let pIdx = null;
  if (state.selectedPlayer !== "all" && state.players.length) {
    const p = state.players.find(x => x.name === state.selectedPlayer);
    if (p) pIdx = p.id;
  }
  const tcMap = { bullet: 0, blitz: 1, rapid: 2, other: 3 };
  const pool = [];
  for (let i = 0; i < state.index.length; i++) {
    const entry = state.index[i];
    const d = entry[0], m = entry[1], et = entry[3];
    const pi = entry.length >= 5 ? entry[4] : null;
    if (dIdx !== null && d !== dIdx) continue;
    if (mIdx !== null && m !== mIdx) continue;
    if (pIdx !== null && pi !== pIdx) continue;
    if (state.selectedTime !== "all") {
      const ok = state.selectedTime === "rapid" ? (et === 2 || et === 3) : et === tcMap[state.selectedTime];
      if (!ok) continue;
    }
    pool.push(i);
  }
  state.pool = pool;
}

// ────────────────────────── Board rendering ──────────────────────────
const boardEl = document.getElementById("board");

function isFlipped() {
  return state.userColor === "b";
}

function renderBoard() {
  const fen = state.game.fen();
  const flipped = isFlipped();
  const placement = fen.split(" ")[0];
  const ranks = placement.split("/");

  boardEl.innerHTML = "";

  for (let vr = 0; vr < 8; vr++) {
    const rankIdx = flipped ? 7 - vr : vr;
    const row = ranks[rankIdx];
    const expanded = [];
    for (const ch of row) {
      if (/[0-9]/.test(ch)) {
        for (let k = 0; k < parseInt(ch, 10); k++) expanded.push(null);
      } else expanded.push(ch);
    }
    for (let vf = 0; vf < 8; vf++) {
      const fileIdx = flipped ? 7 - vf : vf;
      const sq = (7 - rankIdx) * 8 + fileIdx;
      const piece = expanded[fileIdx];
      const isLight = (rankIdx + fileIdx) % 2 === 1;
      const cell = document.createElement("div");
      cell.className = "sq " + (isLight ? "light" : "dark");
      cell.dataset.sq = sq;
      cell.dataset.alg = squareName(sq);

      if (piece) {
        const img = document.createElement("img");
        const color = piece === piece.toUpperCase() ? "w" : "b";
        img.src = "assets/pieces/" + color + piece.toUpperCase() + ".svg";
        img.alt = piece;
        img.draggable = false;
        cell.appendChild(img);
      }

      cell.addEventListener("click", () => {
        if (state._suppressClickUntil && Date.now() < state._suppressClickUntil) return;
        onSquareClick(sq);
      });
      boardEl.appendChild(cell);
    }
  }

  applyBoardHighlights();
  renderCoords(flipped);
}

function renderCoords(flipped) {
  const filesEl = document.getElementById("coord-files");
  const ranksEl = document.getElementById("coord-ranks");
  filesEl.innerHTML = "";
  ranksEl.innerHTML = "";
  const files = flipped ? "hgfedcba" : "abcdefgh";
  const ranksN = flipped ? "12345678" : "87654321";
  for (let i = 0; i < 8; i++) {
    const f = document.createElement("span");
    f.textContent = files[i];
    filesEl.appendChild(f);
    const r = document.createElement("span");
    r.textContent = ranksN[i];
    ranksEl.appendChild(r);
  }
}

function _cellBySq(sq) {
  return boardEl.querySelector('.sq[data-sq="' + sq + '"]');
}

function applyBoardHighlights() {
  const cells = boardEl.children;
  for (const c of cells) {
    c.classList.remove("sel", "last", "hint", "target-dot", "target-cap", "mv-from", "mv-to", "brilliant");
  }
  if (state.selSq !== null) {
    const el = _cellBySq(state.selSq);
    if (el) el.classList.add("sel");
    for (const t of state.legalTargets) {
      const tel = _cellBySq(t);
      if (!tel) continue;
      const isCap = tel.querySelector("img") !== null;
      tel.classList.add(isCap ? "target-cap" : "target-dot");
    }
  }
  if (state.lastMove) {
    const { from, to } = state.lastMove;
    const f = _cellBySq(from); if (f) f.classList.add("mv-from");
    const t = _cellBySq(to); if (t) t.classList.add("mv-to");
  }
}

// ────────────────────────── Interaction ──────────────────────────
let dragState = null;

function setupDrag() {
  boardEl.addEventListener("pointerdown", (e) => {
    if (state.solved || state.replay) return;
    const cell = e.target.closest(".sq");
    if (!cell) return;
    const sq = parseInt(cell.dataset.sq, 10);
    const piece = state.game.get(squareName(sq));
    if (!piece || piece.color !== state.game.turn()) return;

    const img = cell.querySelector("img");
    if (!img) return;

    dragState = { sq, img, ghost: null, startX: e.clientX, startY: e.clientY, moved: false };
    img.style.opacity = "0.35";
    e.preventDefault();
    try { cell.setPointerCapture(e.pointerId); } catch (err) {}
  });

  window.addEventListener("pointermove", (e) => {
    if (!dragState) return;
    const dx = e.clientX - dragState.startX;
    const dy = e.clientY - dragState.startY;
    if (!dragState.moved && Math.hypot(dx, dy) < 6) return;
    if (!dragState.moved) {
      dragState.moved = true;
      const img = dragState.img;
      const ghost = img.cloneNode(true);
      ghost.classList.add("drag-ghost");
      const rect = img.getBoundingClientRect();
      ghost.style.width = rect.width + "px";
      ghost.style.height = rect.height + "px";
      document.body.appendChild(ghost);
      dragState.ghost = ghost;
      const legal = state.game.moves({ square: squareName(dragState.sq), verbose: true });
      state.selSq = dragState.sq;
      state.legalTargets = legal.map(m => algToIdx(m.to));
      applyBoardHighlights();
    }
    dragState.ghost.style.left = (e.clientX - parseFloat(dragState.ghost.style.width) / 2) + "px";
    dragState.ghost.style.top = (e.clientY - parseFloat(dragState.ghost.style.height) / 2) + "px";
  });

  window.addEventListener("pointerup", (e) => {
    if (!dragState) return;
    const ds = dragState;
    dragState = null;
    if (ds.img) ds.img.style.opacity = "";
    if (ds.ghost) ds.ghost.remove();

    if (!ds.moved) {
      onSquareClick(ds.sq);
      state._suppressClickUntil = Date.now() + 250;
      return;
    }

    const el = document.elementFromPoint(e.clientX, e.clientY);
    const cell = el && el.closest ? el.closest(".sq") : null;
    if (cell) {
      const toSq = parseInt(cell.dataset.sq, 10);
      if (toSq !== ds.sq && state.legalTargets.includes(toSq)) {
        tryMove(ds.sq, toSq);
        return;
      }
    }
    state.selSq = null;
    state.legalTargets = [];
    applyBoardHighlights();
  });

  window.addEventListener("pointercancel", () => {
    if (!dragState) return;
    if (dragState.img) dragState.img.style.opacity = "";
    if (dragState.ghost) dragState.ghost.remove();
    dragState = null;
  });
}

function onSquareClick(sq) {
  if (state.solved) return;

  if (state.selSq !== null && state.legalTargets.includes(sq)) {
    tryMove(state.selSq, sq);
    return;
  }

  const piece = state.game.get(squareName(sq));
  if (piece && piece.color === state.game.turn()) {
    state.selSq = sq;
    state.legalTargets = state.game.moves({ square: squareName(sq), verbose: true })
      .map(m => algToIdx(m.to));
  } else {
    state.selSq = null;
    state.legalTargets = [];
  }
  applyBoardHighlights();
}

function tryMove(fromSq, toSq) {
  const from = squareName(fromSq), to = squareName(toSq);
  let promo = undefined;
  const piece = state.game.get(from);
  if (piece && piece.type === "p") {
    const toRank = parseInt(to[1], 10);
    if ((piece.color === "w" && toRank === 8) || (piece.color === "b" && toRank === 1)) {
      promo = "q";
    }
  }
  let mv;
  try {
    mv = state.game.move({ from, to, promotion: promo });
  } catch { return; }
  if (!mv) return;

  state.selSq = null;
  state.legalTargets = [];
  state.lastMove = { from: fromSq, to: toSq };

  if (mv.captured) sfx.capture(); else sfx.move();

  renderBoard();
  evaluateMove(mv);
}

// ────────────────────────── Evaluation ──────────────────────────
function evaluateMove(mv) {
  const pos = state.current.pos;
  const idx = state.userMoves.length;
  const cont = pos.c || [];

  if (idx === 0) {
    if (mv.san === pos.m) {
      state.userMoves.push(mv.san);
      state.attempts = 0;
      sfx.brilliant();
      markBrilliant(algToIdx(mv.to));
      setPrompt("✓ " + pos.m + " — brilliant! Watch the continuation…", "good");
      setTimeout(playContinuation, 700);
    } else {
      handleWrongMove(mv);
    }
  } else {
    const expectedIdx = 2 * idx - 1;
    const expectedSan = cont[expectedIdx];
    if (expectedSan && mv.san === expectedSan) {
      state.userMoves.push(mv.san);
      state.attempts = 0;
      setTimeout(playContinuation, 450);
    } else if (!expectedSan) {
      state.userMoves.push(mv.san);
      finishSolved();
    } else {
      handleWrongMove(mv);
    }
  }
}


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
  setPrompt(side + " to move — find the best move", "");
}

function handleWrongMove(mv) {
  state.attempts++;
  sfx.wrong();
  if (state.restartOnMistake) {
    restartCurrentPuzzle();
    return;
  }
  if (state.attempts >= 3) {
    revealSolution("✗ Not the brilliant move. The solution is shown below.");
  } else {
    setPrompt("✗ " + mv.san + " is not it. Try again (" + (3 - state.attempts) + " attempts left)", "bad");
    state.game.undo();
    state.lastMove = null;
    renderBoard();
  }
}

function playContinuation() {
  const pos = state.current.pos;
  const cont = pos.c || [];
  const oppIdx = 2 * (state.userMoves.length - 1);
  if (oppIdx >= cont.length) {
    finishSolved();
    return;
  }
  const nextSan = cont[oppIdx];
  let mv;
  try { mv = state.game.move(nextSan); } catch { finishSolved(); return; }
  if (mv && mv.captured) sfx.capture(); else sfx.move();
  state.lastMove = { from: algToIdx(mv.from), to: algToIdx(mv.to) };
  renderBoard();
  const nextUserIdx = oppIdx + 1;
  if (nextUserIdx >= cont.length) {
    setTimeout(finishSolved, 700);
    return;
  }
  const side = state.userColor === "w" ? "White" : "Black";
  setPrompt(side + " to move — continue the line", "");
}

function finishSolved() {
  state.solved = true;
  const pos = state.current.pos;
  sfx.win();
  setPrompt("✓ Solved!", "good");
  setVerdict("Solution ✓", "good");
  setExplanation(cleanExplanation(pos.x));
  show("next-btn");
  show("replay-btn");
  hide("hint-btn");
  hide("reveal-btn");
  showGameLink(pos);
  state.progress.seen[pos.g + ":" + pos.n] = {
    ok: true,
    fails: state.attempts,
    last: Date.now(),
  };
  state.progress.xp += state.attempts === 0 ? 10 : 5;
  state.progress.streak++;
  if (state.progress.streak > (state.progress.bestStreak || 0)) state.progress.bestStreak = state.progress.streak;
  // rating
  const rdelta = calcRatingDelta(pos, state.attempts === 0);
  state.progress.rating = Math.max(100, (state.progress.rating || 1500) + rdelta);
  state.progress.ratingAttempts = (state.progress.ratingAttempts || 0) + 1;
  if (state.attempts === 0) state.progress.ratingWins = (state.progress.ratingWins || 0) + 1;
  flashRatingDelta(rdelta);
  renderTacticBadges(pos);
  saveProgress();
  updateHud();
  renderRecentStrip();
  saveHistory({
    key: pos.g + ":" + pos.n,
    ok: true,
    attempts: state.attempts,
    time: Date.now(),
    player: pos.p || "",
    opp: state.userColor === "w" ? pos.b : pos.w,
    me: state.userColor === "w" ? pos.w : pos.b,
    motif: pos.o,
    eco: pos.e,
    globalIdx: state.current.globalIdx, t: pos.t,
  });
}

function revealSolution(msg) {
  state.solved = true;
  const pos = state.current.pos;
  setPrompt(msg, "bad");
  setVerdict("Solution →", "retry");
  setExplanation(cleanExplanation(pos.x));
  showGameLink(pos);
  state.game.load(pos.f);
  state.lastMove = null;
  try {
    const mv = state.game.move(pos.m);
    state.lastMove = { from: algToIdx(mv.from), to: algToIdx(mv.to) };
    renderBoard();
    markBrilliant(algToIdx(mv.to));
  } catch (e) { renderBoard(); }
  show("next-btn");
  show("replay-btn");
  hide("hint-btn");
  hide("reveal-btn");
  state.progress.seen[pos.g + ":" + pos.n] = {
    ok: false,
    fails: state.attempts,
    last: Date.now(),
  };
  state.progress.streak = 0;
  const rdelta2 = calcRatingDelta(pos, false);
  state.progress.rating = Math.max(100, (state.progress.rating || 1500) + rdelta2);
  state.progress.ratingAttempts = (state.progress.ratingAttempts || 0) + 1;
  flashRatingDelta(rdelta2);
  renderTacticBadges(pos);
  saveProgress();
  updateHud();
  renderRecentStrip();
  saveHistory({
    key: pos.g + ":" + pos.n,
    ok: false,
    attempts: state.attempts,
    time: Date.now(),
    player: pos.p || "",
    opp: state.userColor === "w" ? pos.b : pos.w,
    me: state.userColor === "w" ? pos.w : pos.b,
    motif: pos.o,
    eco: pos.e,
    globalIdx: state.current.globalIdx, t: pos.t,
  });
}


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

async function saveHistory(entry) {
  try {
    const all = (await dbGet("history", "all")) || [];
    all.unshift(entry);
    if (all.length > 1000) all.length = 1000;
    await dbSet("history", "all", all);
  } catch (e) { console.warn(e); }
}

// ────────────────────────── Hints ──────────────────────────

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

function cleanExplanation(x) {
  if (!x) return "";
  const NL = String.fromCharCode(10);
  const lines = x.split(NL);
  if (!lines.length) return x;
  const first = lines[0];
  const ci = first.indexOf(": ");
  return [ci >= 0 ? first.slice(ci + 2) : first, ...lines.slice(1)].join(NL);
}

function showGameLink(pos) {
  const el = document.getElementById("game-link");
  if (!el) return;
  const id = pos.g;
  if (!id) { el.classList.add("hidden"); return; }
  el.href = "https://www.chess.com/game/live/" + id;
  el.textContent = "View full game on Chess.com ↗";
  el.classList.remove("hidden");
}

async function getGameShard(shardIdx) {
  if (!state.gameShardCache) state.gameShardCache = new Map();
  if (state.gameShardCache.has(shardIdx)) return state.gameShardCache.get(shardIdx);
  const res = await fetch("data/games/g_" + String(shardIdx).padStart(2, "0") + ".json");
  const obj = await res.json();
  state.gameShardCache.set(shardIdx, obj);
  return obj;
}

async function getFullGame(legacyId) {
  const n = parseInt(legacyId, 10);
  if (!n) return null;
  const shard = await getGameShard(n % 64);
  return shard[legacyId] || null;
}

async function startReplay() {
  const pos = state.current && state.current.pos;
  if (!pos || !pos.g) return;
  const full = await getFullGame(pos.g);
  if (!full || !full.s) { setPrompt("Full game not available.", "bad"); return; }
  const sans = full.s.split(" ").filter(Boolean);
  const DEFAULT = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";
  const gameStart = full.f || DEFAULT;
  const g = new Chess(gameStart);
  const fens = [g.fen()];
  for (const san of sans) {
    try { g.move(san); } catch { break; }
    fens.push(g.fen());
  }
  state.replay = { sans, fens, at: 0, playing: false, timer: null };
  hide("controls");
  hide("verdict");
  hide("explanation");
  show("replay-bar");
  renderReplayFrame();
  state.solved = true;
}

function renderReplayFrame() {
  const rp = state.replay;
  if (!rp) return;
  state.game = new Chess(rp.fens[rp.at]);
  state.lastMove = null;
  renderBoard();
  document.getElementById("rp-status").textContent = rp.at + " / " + rp.sans.length;
}

function replayStep(dir) {
  const rp = state.replay;
  if (!rp) return;
  const max = rp.sans.length;
  if (dir === "first") rp.at = 0;
  else if (dir === "last") rp.at = max;
  else if (dir === "prev") rp.at = Math.max(0, rp.at - 1);
  else if (dir === "next") rp.at = Math.min(max, rp.at + 1);
  renderReplayFrame();
}

function replayPlay() {
  const rp = state.replay;
  if (!rp) return;
  if (rp.playing) { clearInterval(rp.timer); rp.playing = false; return; }
  rp.playing = true;
  rp.timer = setInterval(() => {
    if (rp.at >= rp.sans.length) { clearInterval(rp.timer); rp.playing = false; return; }
    rp.at++;
    renderReplayFrame();
  }, 700);
}

function exitReplay() {
  if (state.replay && state.replay.timer) clearInterval(state.replay.timer);
  state.replay = null;
  hide("replay-bar");
  show("controls");
  if (state.current) {
    const pos = state.current.pos;
    state.game.load(pos.f);
    try {
      const mv = state.game.move(pos.m);
      state.lastMove = { from: algToIdx(mv.from), to: algToIdx(mv.to) };
      renderBoard();
      const bcell = _cellBySq(algToIdx(mv.to));
      if (bcell) bcell.classList.add("brilliant");
    } catch (e) { renderBoard(); }
    show("verdict");
    show("explanation");
  }
}

function showHint() {
  const pos = state.current.pos;
  const motifText = {
    queen_sac: "A queen sacrifice",
    rook_sac: "A rook sacrifice",
    minor_sac: "A minor piece sacrifice",
    pawn_sac: "A pawn sacrifice",
    promotion: "A promotion tactic",
    capture: "A strong capture",
    quiet: "A quiet winning move",
    unknown: "A brilliant move"
  }[pos.o] || "A brilliant move";
  setPrompt("💡 Hint: " + motifText + " — move " + pos.m[0] + "…", "");
}

// ────────────────────────── Next position ──────────────────────────
async function nextPosition() {
  if (state.replay && state.replay.timer) clearInterval(state.replay.timer);
  state.replay = null;
  hide("replay-bar");
  show("controls");
  hide("verdict");
  hide("explanation");
  hide("next-btn");
  hide("replay-btn");
  hide("game-link");
  const tb = document.getElementById("tactic-badges");
  if (tb) tb.classList.add("hidden");
  show("hint-btn");
  show("reveal-btn");
  state.userMoves = [];
  state.attempts = 0;
  state.solved = false;
  state.selSq = null;
  state.legalTargets = [];
  state.lastMove = null;

  const pool = state.pool;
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
  }
  const pos = await getPosition(idx);
  state.current = { globalIdx: idx, pos };
  state.game = new Chess(pos.f);
  state.userColor = pos.f.split(" ")[1];
  state.lastMove = null;

  // Player bars: top = opponent, bottom = you
  const userIsWhite = state.userColor === "w";
  const oppName = userIsWhite ? pos.b : pos.w;
  const oppElo = userIsWhite ? pos.be : pos.we;
  const meName = userIsWhite ? pos.w : pos.b;
  const meElo = userIsWhite ? pos.we : pos.be;
  document.getElementById("opp-name").textContent = oppName || "?";
  document.getElementById("opp-elo").textContent = oppElo ? "(" + oppElo + ")" : "";
  document.getElementById("me-name").textContent = meName || "?";
  document.getElementById("me-elo").textContent = meElo ? "(" + meElo + ")" : "";
  const oppQ = document.getElementById("opp-queen");
  const meQ = document.getElementById("me-queen");
  if (oppQ) oppQ.style.backgroundImage = "url(assets/pieces/" + (userIsWhite ? "b" : "w") + "Q.svg)";
  if (meQ) meQ.style.backgroundImage = "url(assets/pieces/" + (userIsWhite ? "w" : "b") + "Q.svg)";
  const oppRes = document.getElementById("opp-result");
  const meRes = document.getElementById("me-result");
  const rr = pos.res || "*";
  let oppWon = false, meWon = false;
  if (rr === "1-0") { if (userIsWhite) meWon = true; else oppWon = true; }
  else if (rr === "0-1") { if (userIsWhite) oppWon = true; else meWon = true; }
  if (oppWon) { oppRes.textContent = "WON"; oppRes.classList.remove("hidden"); meRes.classList.add("hidden"); }
  else if (meWon) { meRes.textContent = "WON"; meRes.classList.remove("hidden"); oppRes.classList.add("hidden"); }
  else { oppRes.classList.add("hidden"); meRes.classList.add("hidden"); }
  document.getElementById("game-result").textContent = rr;
  const metaBits = [];
  if (pos.t) metaBits.push(pos.t.charAt(0).toUpperCase() + pos.t.slice(1));
  if (pos.eo) metaBits.push(pos.eo);
  else if (pos.e) metaBits.push("ECO " + pos.e);
  if (pos.dt) metaBits.push(pos.dt);
  document.getElementById("game-meta").textContent = metaBits.join(" · ");

  // Reset save button
  const saveBtn = document.getElementById("save-btn");
  saveBtn.textContent = "☆";
  saveBtn.classList.remove("saved");
  state._currentKey = pos.g + ":" + pos.n;
  dbGet("saved", state._currentKey).then(s => {
    if (s) { saveBtn.textContent = "★"; saveBtn.classList.add("saved"); }
  });

  state.selSq = null;
  state.legalTargets = [];
  const side = state.userColor === "w" ? "White" : "Black";
  setPrompt(side + " to move — find the best move", "");
  renderBoard();
}

// ────────────────────────── Save / Heatmap ──────────────────────────
async function toggleSave() {
  const pos = state.current && state.current.pos;
  if (!pos) return;
  const key = state._currentKey || (pos.g + ":" + pos.n);
  const btn = document.getElementById("save-btn");
  const existing = await dbGet("saved", key);
  if (existing) {
    await dbDelete("saved", key);
    btn.textContent = "☆";
    btn.classList.remove("saved");
  } else {
    await dbSet("saved", key, {
      key, g: pos.g, n: pos.n,
      me: state.userColor === "w" ? pos.w : pos.b,
      opp: state.userColor === "w" ? pos.b : pos.w,
      motif: pos.o, eco: pos.e,
      globalIdx: state.current.globalIdx,
    });
    btn.textContent = "★";
    btn.classList.add("saved");
  }
}



// ────────────────────────── Dashboard ──────────────────────────
function openDashboard() {
  hide("view-game");
  show("view-dashboard");
  renderStats();
}

function closeDashboard() {
  show("view-game");
  hide("view-dashboard");
}

function switchTab(tab) {
  document.querySelectorAll(".tab").forEach(t => t.classList.toggle("active", t.dataset.tab === tab));
  document.querySelectorAll(".tab-content").forEach(c => c.classList.add("hidden"));
  show("tab-" + tab);
  if (tab === "stats") renderStats();
  else if (tab === "players") renderPlayers();
  else if (tab === "history") renderHistory();
  else if (tab === "saved") renderSaved();
}

async function renderStats() {
  const el = document.getElementById("tab-stats");
  let hist = (await dbGet("history", "all")) || [];
  if (state.selectedTime !== "all") {
    hist = hist.filter(h => state.selectedTime === "rapid" ? (h.t === "rapid" || h.t === "other") : h.t === state.selectedTime);
  }
  const solved = hist.filter(h => h.ok).length;
  const failed = hist.filter(h => !h.ok).length;
  const total = hist.length;
  const pct = total ? Math.round(solved / total * 100) : 0;
  const byMotif = {};
  for (const h of hist) {
    const m = h.motif || "unknown";
    if (!byMotif[m]) byMotif[m] = { ok: 0, total: 0 };
    byMotif[m].total++;
    if (h.ok) byMotif[m].ok++;
  }
  const motifRows = Object.entries(byMotif)
    .sort((a, b) => b[1].total - a[1].total)
    .map(([m, v]) => {
      const p = Math.round(v.ok / v.total * 100);
      return '<div class="stat-row"><span>' + m.replace("_", " ") + '</span><b class="' + (p >= 60 ? "good" : "bad") + '">' + v.ok + '/' + v.total + ' (' + p + '%)</b></div>';
    }).join("");
  el.innerHTML =
    '<div class="stat-card">' +
      '<div class="stat-row"><b>Total solved</b><b>' + solved + '</b></div>' +
      '<div class="stat-row"><b>Failed / revealed</b><b class="bad">' + failed + '</b></div>' +
      '<div class="stat-row"><b>Success rate</b><b class="' + (pct >= 60 ? "good" : "bad") + '">' + pct + '%</b></div>' +
      '<div class="stat-row"><b>XP</b><b class="good">' + state.progress.xp + '</b></div>' +
      '<div class="stat-row"><b>Streak</b><b class="good">' + state.progress.streak + '</b></div>' +
      '<div class="stat-row"><b>Level</b><b>' + (Math.floor(state.progress.xp / 100) + 1) + '</b></div>' +
    '</div>' +
    (motifRows ? '<h3>By Motif</h3><div class="stat-card">' + motifRows + '</div>' : "");
}

function renderPlayers() {
  const el = document.getElementById("tab-players");
  el.innerHTML = state.players.map(p =>
    '<div class="player-row" data-player="' + p.name + '">' +
      '<div class="pr-left">' +
        '<b>' + p.name + '</b>' +
        '<span class="muted">' + p.count.toLocaleString() + ' positions</span>' +
      '</div>' +
      '<div class="pr-right"><span class="muted">Open →</span></div>' +
    '</div>'
  ).join("");
  el.querySelectorAll(".player-row").forEach(row => {
    row.addEventListener("click", () => renderPlayerDetail(row.dataset.player));
  });
}

async function renderPlayerDetail(playerName) {
  const el = document.getElementById("tab-players");
  const analysis = await loadAnalysis();
  const pData = analysis && analysis.players ? analysis.players[playerName] : null;
  const p = state.players.find(x => x.name === playerName);
  const hist = (await dbGet("history", "all")) || [];
  const pHist = hist.filter(h => (h.player || "") === playerName);
  const solved = pHist.filter(h => h.ok).length;
  const total = pHist.length;
  const pct = total ? Math.round(solved / total * 100) : 0;

  const totalBrilliants = p ? p.count : 0;
  const solvedUnique = new Set(pHist.filter(h => h.ok).map(h => h.key)).size;
  const pctSolved = totalBrilliants ? (solvedUnique / totalBrilliants * 100) : 0;
  let openingsHtml = "";
  if (pData && pData.top_openings) {
    openingsHtml = pData.top_openings.slice(0, 10).map(o =>
      '<div class="stat-row"><span>' + (o.opening || "Unknown") + '</span><b>' + o.count + '</b></div>'
    ).join("");
  }
  let repeatedHtml = "";
  if (pData && pData.repeated_positions) {
    repeatedHtml = pData.repeated_positions.slice(0, 5).map(r =>
      '<div class="stat-row"><span class="muted" style="font-size:11px">' + r.fen.slice(0, 40) + '…</span><b>' + r.opponents + ' opp</b></div>'
    ).join("");
  }

  el.innerHTML =
    '<div class="detail-header">' +
      '<button class="icon-btn" id="back-players">←</button>' +
      '<h3>' + playerName + '</h3>' +
      '<button class="btn-tiny" id="filter-player" data-player="' + playerName + '">Filter pool</button>' +
    '</div>' +
    '<div class="stat-card">' +
      '<div class="stat-row"><b>Total brilliants</b><b>' + totalBrilliants.toLocaleString() + '</b></div>' +
      '<div class="stat-row"><b>You solved</b><b class="good">' + solvedUnique + '</b></div>' +
      '<div class="progress"><div class="progress-bar" style="width:' + pctSolved.toFixed(1) + '%"></div></div>' +
      '<div class="stat-row"><b>Solved ratio</b><b class="good">' + pctSolved.toFixed(1) + '%</b></div>' +
      '<div class="stat-row"><b>Your attempts</b><b>' + total + '</b></div>' +
      '<div class="stat-row"><b>Success rate</b><b class="' + (pct >= 60 ? "good" : "bad") + '">' + pct + '%</b></div>' +
    '</div>' +
    (openingsHtml ? '<h3>Top Openings</h3><div class="stat-card">' + openingsHtml + '</div>' : "") +
    (repeatedHtml ? '<h3>Repeated Positions (same FEN, different opponents)</h3><div class="stat-card">' + repeatedHtml + '</div>' : "");

  document.getElementById("back-players").addEventListener("click", renderPlayers);
  document.getElementById("filter-player").addEventListener("click", (e) => {
    state.selectedPlayer = e.target.dataset.player;
    buildPool();
    closeDashboard();
    nextPosition();
  });
}

async function renderHistory() {
  const el = document.getElementById("tab-history");
  const hist = (await dbGet("history", "all")) || [];
  if (!hist.length) {
    el.innerHTML = '<p class="muted" style="text-align:center;padding:20px">No history yet.</p>';
    return;
  }
  el.innerHTML = hist.slice(0, 200).map(h =>
    '<div class="history-row" data-key="' + h.key + '">' +
      '<span class="h-badge ' + (h.ok ? "solved" : "failed") + '">' + (h.ok ? "✓" : "✗") + '</span>' +
      '<div class="pr-left">' +
        '<span class="h-player">' + (h.me || "?") + ' vs ' + (h.opp || "?") + '</span>' +
        '<span class="muted">' + (h.motif || "") + (h.eco ? " · " + h.eco : "") + ' · ' + (h.attempts || 0) + ' attempts</span>' +
      '</div>' +
      '<span class="h-time">' + new Date(h.time).toLocaleDateString() + '</span>' +
    '</div>'
  ).join("");
}

async function renderSaved() {
  const el = document.getElementById("tab-saved");
  const allSaved = await dbGetAll("saved");
  if (!allSaved.length) {
    el.innerHTML = '<p class="muted" style="text-align:center;padding:20px">No saved positions yet. Tap ☆ on a position.</p>';
    return;
  }
  el.innerHTML = allSaved.map(s =>
    '<div class="saved-row" data-key="' + s.key + '">' +
      '<span class="s-badge">★</span>' +
      '<div class="pr-left">' +
        '<span class="s-player">' + (s.me || "?") + ' vs ' + (s.opp || "?") + '</span>' +
        '<span class="muted">' + (s.motif || "") + ' · ' + (s.eco || "") + '</span>' +
      '</div>' +
      '<button class="icon-btn del-btn" data-del="' + s.key + '">🗑</button>' +
    '</div>'
  ).join("");
  el.querySelectorAll(".del-btn").forEach(b => {
    b.addEventListener("click", async (e) => {
      e.stopPropagation();
      await dbDelete("saved", e.target.dataset.del);
      renderSaved();
    });
  });
}

// ────────────────────────── Progress persistence ──────────────────────────
let saveTimer = null;
function saveProgress() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(async () => {
    try { await dbSet("progress", "progress", state.progress); } catch (e) { console.warn(e); }
  }, 300);
}

async function loadProgress() {
  try {
    const p = await dbGet("progress", "progress");
    if (p) state.progress = { ...state.progress, ...p };
    const s = await dbGet("prefs", "sound");
    if (s !== undefined) state.soundOn = s;
  } catch (e) { console.warn(e); }
}

function applySoundToggle() {
  const btn = document.getElementById("sound-btn");
  if (!btn) return;
  if (state.soundOn) {
    btn.innerHTML = '<svg class="ic" viewBox="0 0 24 24"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14"/></svg>';
  } else {
    btn.innerHTML = '<svg class="ic" viewBox="0 0 24 24"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><line x1="23" y1="9" x2="17" y2="15"/><line x1="17" y1="9" x2="23" y2="15"/></svg>';
  }
  sfx.muted = !state.soundOn;
}

async function toggleSound() {
  state.soundOn = !state.soundOn;
  applySoundToggle();
  try { await dbSet("prefs", "sound", state.soundOn); } catch (e) {}
}

function calcRatingDelta(pos, solved) {
  // Use difficulty bucket as puzzle rating (pos.r is too high — pros)
  const DIFF_RATING = { easy: 1400, medium: 1700, hard: 2000, expert: 2400 };
  const puzzleRating = DIFF_RATING[pos.d] || 1700;
  const userRating = state.progress.rating || 1500;
  const expected = 1 / (1 + Math.pow(10, (puzzleRating - userRating) / 400));
  const K = 24;
  const delta = solved ? Math.round(K * (1 - expected)) : Math.round(K * (0 - expected));
  return delta;
}

function flashRatingDelta(delta) {
  const el = document.createElement("div");
  el.className = "rating-delta" + (delta < 0 ? " neg" : "");
  el.textContent = (delta >= 0 ? "+" : "") + delta + " ⭐";
  document.body.appendChild(el);
  setTimeout(() => el.remove(), 1600);
}

function renderTacticBadges(pos) {
  const el = document.getElementById("tactic-badges");
  if (!el) return;
  const badges = [];
  const motif = pos.o || "";
  if (["queen_sac", "rook_sac", "minor_sac", "pawn_sac"].includes(motif)) badges.push({ cls: "tb-sacrifice", label: "Sacrifice" });
  const san = pos.m || "";
  if (san.includes("+") || san.includes("#")) badges.push({ cls: "tb-check", label: "Check" });
  if (san.includes("=")) badges.push({ cls: "tb-promotion", label: "Promotion" });
  if (san.includes("x")) badges.push({ cls: "tb-capture", label: "Capture" });
  if (!san.includes("x") && !san.includes("+") && !san.includes("#") && !san.includes("=")) {
    badges.push({ cls: "tb-quiet", label: "Quiet move" });
  }
  // Phase
  const ply = pos.n || 0;
  const phase = ply < 20 ? "Opening" : ply > 60 ? "Endgame" : "Middlegame";
  badges.push({ cls: "tb-quiet", label: phase });

  if (!badges.length) { el.classList.add("hidden"); return; }
  el.innerHTML = badges.map(b => '<span class="tactic-badge ' + b.cls + '">' + b.label + '</span>').join("");
  el.classList.remove("hidden");
}

async function renderRecentStrip() {
  const el = document.getElementById("recent-strip");
  if (!el) return;
  const hist = (await dbGet("history", "all")) || [];
  const recent = hist.slice(0, 12);
  if (!recent.length) { el.classList.add("hidden"); return; }
  el.classList.remove("hidden");
  el.innerHTML = recent.map(h => {
    const cls = h.ok ? "ok" : "fail";
    const sym = h.ok ? "✓" : "✗";
    const motif = (h.motif || "").replace("_sac", "").replace("_", " ");
    return '<div class="recent-chip ' + cls + '">' + sym + ' ' + motif + '</div>';
  }).join("");
}

function updateHud() {
  const xpEl = document.querySelector("#xp .v");
  if (xpEl) xpEl.textContent = state.progress.xp;
  const sn = document.getElementById("streak-num");
  if (sn) sn.textContent = state.progress.streak;
  const ring = document.querySelector("#streak circle.ring-fg");
  if (ring) {
    const pct = Math.min(1, state.progress.streak / 5);
    const c = 2 * Math.PI * 8;
    ring.style.strokeDashoffset = (c * (1 - pct)).toFixed(2);
  }
  const lv = document.querySelector("#level .v");
  if (lv) lv.textContent = "Lv " + (Math.floor(state.progress.xp / 100) + 1);
  const rEl = document.querySelector("#rating .v");
  if (rEl) rEl.textContent = state.progress.rating || 1500;
}

// ────────────────────────── Menu ──────────────────────────
const APP_VERSION = "v9-arena-2026-12-25";
function openMenu() {
  show("menu");
  document.getElementById("diff-select").value = state.selectedDiff;
  document.getElementById("motif-select").value = state.selectedMotif;
  document.getElementById("player-select").value = state.selectedPlayer;
  const themeSel = document.getElementById("theme-select");
  if (themeSel) themeSel.value = document.documentElement.getAttribute("data-board") || "default";
  const seen = Object.keys(state.progress.seen).length;
  document.getElementById("stat-line").textContent = "Seen: " + seen + " / " + state.index.length + " positions · " + APP_VERSION;
  let dgBar = document.getElementById("daily-goal-bar");
  if (!dgBar) {
    dgBar = document.createElement("div");
    dgBar.id = "daily-goal-bar";
    dgBar.className = "daily-goal-bar";
    const sl = document.getElementById("stat-line");
    if (sl && sl.parentNode) sl.parentNode.insertBefore(dgBar, sl.nextSibling);
  }
  updateDailyBar();
}
function closeMenu() {
  state.selectedDiff = document.getElementById("diff-select").value;
  state.selectedMotif = document.getElementById("motif-select").value;
  state.selectedPlayer = document.getElementById("player-select").value;
  buildPool();
  hide("menu");
  nextPosition();
}

async function exportProgress() {
  const data = {
    progress: state.progress,
    history: (await dbGet("history", "all")) || [],
    saved: await dbGetAll("saved"),
  };
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = "brilliant-progress-" + new Date().toISOString().slice(0, 10) + ".json";
  a.click();
  URL.revokeObjectURL(url);
}

async function importProgress(file) {
  const text = await file.text();
  try {
    const p = JSON.parse(text);
    if (p.progress) {
      state.progress = { ...state.progress, ...p.progress };
      await dbSet("progress", "progress", state.progress);
    }
    if (Array.isArray(p.history)) await dbSet("history", "all", p.history);
    if (Array.isArray(p.saved)) {
      for (const s of p.saved) await dbSet("saved", s.key, s);
    }
    updateHud();
    alert("Progress imported ✓");
  } catch (e) { alert("Invalid file"); }
}

// ────────────────────────── Wiring ──────────────────────────
function wire() {
  setupDrag();
  document.getElementById("hint-btn").addEventListener("click", showHint);
  document.getElementById("reveal-btn").addEventListener("click", () => revealSolution("Solution shown."));
  document.getElementById("next-btn").addEventListener("click", nextPosition);
  document.getElementById("menu-btn").addEventListener("click", openMenu);
  document.getElementById("close-menu").addEventListener("click", closeMenu);
  document.getElementById("export-btn").addEventListener("click", exportProgress);
  document.getElementById("import-btn").addEventListener("click", () => document.getElementById("import-file").click());
  document.getElementById("import-file").addEventListener("change", (e) => {
    if (e.target.files[0]) importProgress(e.target.files[0]);
  });
  document.getElementById("dashboard-btn").addEventListener("click", openDashboard);
  document.getElementById("dash-back").addEventListener("click", closeDashboard);
  document.querySelectorAll(".tab").forEach(t => t.addEventListener("click", () => switchTab(t.dataset.tab)));
  document.getElementById("replay-btn").addEventListener("click", startReplay);
  document.querySelectorAll(".rp-btn").forEach(b => {
    b.addEventListener("click", () => {
      const a = b.dataset.rp;
      if (a === "exit") exitReplay();
      else if (a === "play") replayPlay();
      else replayStep(a);
    });
  });
  document.querySelectorAll(".tc-btn").forEach(b => {
    b.addEventListener("click", () => {
      document.querySelectorAll(".tc-btn").forEach(x => x.classList.remove("active"));
      b.classList.add("active");
      state.selectedTime = b.dataset.tc;
      buildPool();
      renderStats();
      try { dbSet("prefs", "time", state.selectedTime); } catch (e) {}
    });
  });
  document.getElementById("save-btn").addEventListener("click", toggleSave);
  const restartCb = document.getElementById("restart-on-mistake");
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
  // Nav clicks
  document.querySelectorAll("[data-nav]").forEach(a => {
    a.addEventListener("click", (e) => {
      e.preventDefault();
      const v = a.dataset.nav;
      document.body.setAttribute("data-active-view", v);
      showView(v);
    });
  });
  // Nav clicks
  document.querySelectorAll("[data-nav]").forEach(a => {
    a.addEventListener("click", (e) => {
      e.preventDefault();
      const v = a.dataset.nav;
      document.body.setAttribute("data-active-view", v);
      showView(v);
    });
  });
  // Nav clicks
  document.querySelectorAll("[data-nav]").forEach(a => {
    a.addEventListener("click", (e) => {
      e.preventDefault();
      const v = a.dataset.nav;
      document.body.setAttribute("data-active-view", v);
      showView(v);
    });
  });
  // Nav clicks
  document.querySelectorAll("[data-nav]").forEach(a => {
    a.addEventListener("click", (e) => {
      e.preventDefault();
      const v = a.dataset.nav;
      document.body.setAttribute("data-active-view", v);
      showView(v);
    });
  });
  const soundBtn = document.getElementById("sound-btn");
  if (soundBtn) soundBtn.addEventListener("click", toggleSound);
  const themeSel = document.getElementById("theme-select");
  if (themeSel) {
    themeSel.addEventListener("change", async () => {
      const v = themeSel.value;
      if (v === "default") document.documentElement.removeAttribute("data-board");
      else document.documentElement.setAttribute("data-board", v);
      try { await dbSet("prefs", "theme", v); } catch (e) {}
    });
  }
}

// ────────────────────────── Boot ──────────────────────────

// ══════════════════════════════════════════════════════════════
// BRILLIANT ARENA — View Renderers
// ══════════════════════════════════════════════════════════════

function renderHome() {
  const el = document.getElementById("home-content");
  if (!el) return;
  const p = state.progress || {};
  const xp = p.xp || 0;
  const level = Math.floor(xp / 100) + 1;
  const xpInLevel = xp % 100;
  const streak = p.streak || 0;
  const best = p.bestStreak || 0;
  const rating = p.rating || 1500;
  const solved = p.ratingWins || 0;
  const attempts = p.ratingAttempts || 0;
  const accuracy = attempts ? Math.round(solved / attempts * 100) : 0;
  const today = typeof state.todayCount === "number" ? state.todayCount : 0;
  const goal = state.dailyGoal || 0;
  const goalPct = goal ? Math.min(100, Math.round(today / goal * 100)) : 0;
  const player = (state.players && state.players[0]) || { name: "DanielNaroditsky", count: 0 };

  el.innerHTML =
    '<div class="home-wrap">' +
    '<div class="home-welcome">' +
      '<div class="welcome-text">' +
        '<h1>Welcome back, Champion</h1>' +
        '<p class="welcome-sub">Your next brilliant move starts here.</p>' +
      '</div>' +
      '<div class="welcome-level">' +
        '<div class="lvl-badge"><span class="lvl-label">Level</span><span class="lvl-num">' + level + '</span></div>' +
        '<div class="lvl-xp"><div class="lvl-xp-bar"><div class="lvl-xp-fill" style="width:' + xpInLevel + '%"></div></div>' +
        '<span class="lvl-xp-text">' + xpInLevel + ' / 100 XP</span></div>' +
      '</div>' +
    '</div>' +
    '<div class="home-grid">' +
      '<div class="home-left">' +
        '<div class="daily-card">' +
          '<div class="daily-head"><span class="daily-badge">DAILY</span><h2>Daily Challenge</h2></div>' +
          '<p class="daily-desc">One featured position from today\'s selected player. Solve it to extend your streak.</p>' +
          '<div class="daily-meta"><span>Player: <b>' + player.name + '</b></span><span>Available: <b>' + player.count.toLocaleString() + '</b></span></div>' +
          '<div class="daily-progress"><div class="daily-progress-bar" style="width:' + goalPct + '%"></div></div>' +
          '<div class="daily-progress-text">' + today + ' / ' + (goal || "\u221e") + ' today</div>' +
          '<button class="btn primary daily-start" id="home-start-btn">Start Training \u2192</button>' +
        '</div>' +
        '<div class="mode-grid">' +
          '<div class="mode-card" data-nav="training"><div class="mode-icon">\u265e</div><h3>Brilliant Moves</h3><p>Solve positions where the move was genuinely brilliant.</p><span class="mode-arrow">\u2192</span></div>' +
          '<div class="mode-card" data-nav="progress"><div class="mode-icon">\ud83d\udcca</div><h3>Your Progress</h3><p>Track accuracy, streaks, and category performance.</p><span class="mode-arrow">\u2192</span></div>' +
          '<div class="mode-card" data-nav="collection"><div class="mode-icon">\u265b</div><h3>Legends</h3><p>Train on positions from 6 grandmaster collections.</p><span class="mode-arrow">\u2192</span></div>' +
          '<div class="mode-card" data-nav="settings"><div class="mode-icon">\u2699</div><h3>Settings</h3><p>Themes, difficulty, sound, and training preferences.</p><span class="mode-arrow">\u2192</span></div>' +
        '</div>' +
      '</div>' +
      '<div class="home-right">' +
        '<div class="stats-panel"><h3>Your Stats</h3><div class="stat-grid">' +
          '<div class="stat-tile"><span class="stat-value">' + xp + '</span><span class="stat-label">Total XP</span></div>' +
          '<div class="stat-tile"><span class="stat-value">' + streak + '</span><span class="stat-label">Streak</span></div>' +
          '<div class="stat-tile"><span class="stat-value">' + solved + '</span><span class="stat-label">Solved</span></div>' +
          '<div class="stat-tile"><span class="stat-value">' + accuracy + '%</span><span class="stat-label">Accuracy</span></div>' +
          '<div class="stat-tile"><span class="stat-value">' + rating + '</span><span class="stat-label">Rating</span></div>' +
          '<div class="stat-tile"><span class="stat-value">' + best + '</span><span class="stat-label">Best Streak</span></div>' +
        '</div></div>' +
      '</div>' +
    '</div>' +
    '</div>';

  el.querySelectorAll("[data-nav]").forEach(a => {
    a.addEventListener("click", () => {
      const v = a.dataset.nav;
      document.body.setAttribute("data-active-view", v);
      showView(v);
    });
  });
  const start = el.querySelector("#home-start-btn");
  if (start) start.addEventListener("click", () => {
    document.body.setAttribute("data-active-view", "training");
    showView("training");
  });
}

function renderCollectionView() {
  const el = document.getElementById("collection-content");
  if (!el) return;
  const players = state.players || [];
  el.innerHTML =
    '<div class="view-header"><h1>Grandmaster Collection</h1><p>Six players. Tens of thousands of brilliant positions. Pick your opponent.</p></div>' +
    '<div class="collection-grid">' +
    players.map(p =>
      '<div class="player-card" data-player="' + p.name + '">' +
        '<div class="player-card-avatar">' + p.name.slice(0, 1) + '</div>' +
        '<div class="player-card-info"><h3>' + p.name + '</h3><span class="player-card-count">' + p.count.toLocaleString() + ' positions</span></div>' +
        '<div class="player-card-arrow">\u2192</div>' +
      '</div>'
    ).join("") +
    '</div>';
  el.querySelectorAll(".player-card").forEach(c => {
    c.addEventListener("click", () => {
      state.selectedPlayer = c.dataset.player;
      buildPool();
      document.body.setAttribute("data-active-view", "training");
      showView("training");
      if (typeof nextPosition === "function") nextPosition();
    });
  });
}

function renderProgressView() {
  const el = document.getElementById("progress-content");
  if (!el) return;
  el.innerHTML =
    '<div class="view-header"><h1>Your Progress</h1><p>Detailed breakdown of everything you\'ve trained.</p></div>' +
    '<div class="tabs">' +
      '<button class="tab active" data-tab="stats">Stats</button>' +
      '<button class="tab" data-tab="history">History</button>' +
      '<button class="tab" data-tab="saved">Saved</button>' +
    '</div>' +
    '<div id="progress-stats" class="tab-content"></div>' +
    '<div id="progress-history" class="tab-content hidden"></div>' +
    '<div id="progress-saved" class="tab-content hidden"></div>';

  // Map progress-* ids to legacy tab-* ids temporarily so existing render functions work
  function renderInto(sourceId, targetId, fn) {
    const src = document.getElementById(sourceId);
    if (!src) return;
    const old = document.getElementById(targetId);
    if (old) old.id = "old-" + targetId;
    src.id = targetId;
    try { fn(); } finally { src.id = sourceId; }
  }

  el.querySelectorAll(".tab").forEach(t => {
    t.addEventListener("click", () => {
      el.querySelectorAll(".tab").forEach(x => x.classList.toggle("active", x === t));
      ["stats", "history", "saved"].forEach(x => {
        const c = el.querySelector("#progress-" + x);
        if (c) c.classList.toggle("hidden", x !== t.dataset.tab);
      });
      if (t.dataset.tab === "stats") renderInto("progress-stats", "tab-stats", renderStats);
      else if (t.dataset.tab === "history") renderInto("progress-history", "tab-history", renderHistory);
      else if (t.dataset.tab === "saved") renderInto("progress-saved", "tab-saved", renderSaved);
    });
  });
  // Initial render
  renderInto("progress-stats", "tab-stats", renderStats);
}

function renderSettingsView() {
  const el = document.getElementById("settings-content");
  if (!el) return;
  el.innerHTML =
    '<div class="view-header"><h1>Settings</h1><p>Customize your arena.</p></div>' +
    '<div class="settings-section"><h3>Board</h3>' +
      '<label>Board theme<select id="settings-theme">' +
        '<option value="default">Default</option><option value="green">Green</option>' +
        '<option value="brown">Brown</option><option value="blue">Blue</option>' +
        '<option value="slate">Slate</option><option value="lavender">Lavender</option>' +
        '<option value="rosewood">Rosewood</option><option value="ink">Ink</option>' +
        '<option value="wood">Wood</option><option value="charcoal">Charcoal</option>' +
        '<option value="khaki">Khaki</option><option value="tan">Tan</option>' +
      '</select></label></div>' +
    '<div class="settings-section"><h3>Training</h3>' +
      '<label>Difficulty<select id="settings-diff">' +
        '<option value="easy">Easy</option><option value="medium">Medium</option>' +
        '<option value="hard">Hard</option><option value="expert">Expert</option>' +
        '<option value="all">Mixed</option>' +
      '</select></label>' +
      '<label>Motif<select id="settings-motif">' +
        '<option value="all">All</option><option value="queen_sac">Queen sac</option>' +
        '<option value="rook_sac">Rook sac</option><option value="minor_sac">Minor sac</option>' +
        '<option value="pawn_sac">Pawn sac</option><option value="quiet">Quiet</option>' +
        '<option value="capture">Capture</option>' +
      '</select></label>' +
      '<label>Time control<select id="settings-time">' +
        '<option value="all">All</option><option value="bullet">Bullet</option>' +
        '<option value="blitz">Blitz</option><option value="rapid">Classic</option>' +
      '</select></label></div>' +
    '<div class="settings-section"><h3>Preferences</h3>' +
      '<label class="toggle-label"><input type="checkbox" id="settings-restart"> Restart puzzle on wrong move</label>' +
      '<label class="toggle-label"><input type="checkbox" id="settings-srs"> Spaced repetition mode</label>' +
      '<label>Daily goal<select id="settings-goal">' +
        '<option value="0">Off</option><option value="5">5 puzzles</option>' +
        '<option value="10">10 puzzles</option><option value="20">20 puzzles</option>' +
        '<option value="30">30 puzzles</option>' +
      '</select></label></div>' +
    '<div class="settings-section"><h3>Data</h3>' +
      '<button class="btn secondary" id="settings-export">\u2b07 Export progress</button>' +
      '<button class="btn secondary" id="settings-import">\u2b06 Import</button>' +
      '<input type="file" id="settings-import-file" accept=".json" style="display:none">' +
    '</div>' +
    '<p class="stat-line" id="settings-stat"></p>';

  const themeSel = el.querySelector("#settings-theme");
  themeSel.value = document.documentElement.getAttribute("data-board") || "default";
  themeSel.addEventListener("change", async () => {
    const v = themeSel.value;
    if (v === "default") document.documentElement.removeAttribute("data-board");
    else document.documentElement.setAttribute("data-board", v);
    try { await dbSet("prefs", "theme", v); } catch (e) {}
  });
  const diffSel = el.querySelector("#settings-diff");
  diffSel.value = state.selectedDiff || "hard";
  diffSel.addEventListener("change", () => { state.selectedDiff = diffSel.value; buildPool(); });
  const motifSel = el.querySelector("#settings-motif");
  motifSel.value = state.selectedMotif || "all";
  motifSel.addEventListener("change", () => { state.selectedMotif = motifSel.value; buildPool(); });
  const timeSel = el.querySelector("#settings-time");
  timeSel.value = state.selectedTime || "all";
  timeSel.addEventListener("change", async () => {
    state.selectedTime = timeSel.value; buildPool();
    try { await dbSet("prefs", "time", state.selectedTime); } catch (e) {}
  });
  const restartCb = el.querySelector("#settings-restart");
  restartCb.checked = !!state.restartOnMistake;
  restartCb.addEventListener("change", async () => {
    state.restartOnMistake = restartCb.checked;
    try { await dbSet("prefs", "restartOnMistake", state.restartOnMistake); } catch (e) {}
  });
  const srsCb = el.querySelector("#settings-srs");
  srsCb.checked = !!state.srsMode;
  srsCb.addEventListener("change", async () => {
    state.srsMode = srsCb.checked;
    try { await dbSet("prefs", "srsMode", state.srsMode); } catch (e) {}
  });
  const goalSel = el.querySelector("#settings-goal");
  goalSel.value = String(state.dailyGoal || 10);
  goalSel.addEventListener("change", async () => {
    state.dailyGoal = parseInt(goalSel.value, 10) || 0;
    try { await dbSet("prefs", "dailyGoal", state.dailyGoal); } catch (e) {}
  });
  el.querySelector("#settings-export").addEventListener("click", exportProgress);
  el.querySelector("#settings-import").addEventListener("click", () => el.querySelector("#settings-import-file").click());
  el.querySelector("#settings-import-file").addEventListener("change", (e) => {
    if (e.target.files[0]) importProgress(e.target.files[0]);
  });
  el.querySelector("#settings-stat").textContent = "Brilliant Arena \u00b7 " + APP_VERSION;
}


async function boot() {
  // load theme before wire so UI can reflect it
  try {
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
  } catch (e) {}
  wire();
  await loadProgress();
  applySoundToggle();
  await loadIndex();
  updateHud();
  buildPool();
  await nextPosition();
  await renderRecentStrip();
  document.body.setAttribute("data-active-view", "training");
  if (typeof showView === "function") showView("training");
  document.body.setAttribute("data-active-view", "training");
  if (typeof showView === "function") showView("training");
  document.body.setAttribute("data-active-view", "training");
  if (typeof showView === "function") showView("training");
  document.body.setAttribute("data-active-view", "training");
  if (typeof showView === "function") showView("training");
  updateDailyBar();
  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.register("sw.js").catch((e) => console.warn("SW:", e));
  }
}

boot();

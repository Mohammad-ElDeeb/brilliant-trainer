


import { Chess } from "./lib/chess.js.min.js";

// ────────────────────────── Constants ──────────────────────────
const DIFFS = ["easy", "medium", "hard", "expert"];
const MOTIFS = ["queen_sac", "rook_sac", "minor_sac", "pawn_sac", "promotion", "capture", "quiet", "unknown"];
const TCS = ["bullet", "blitz", "rapid", "other"];
const CHUNK_SIZE = 1000;

// ────────────────────────── Audio (Web Audio synthesis) ──────────────────────────
class Sfx {
  constructor() { this.ctx = null; }
  _ensure() {
    if (!this.ctx) this.ctx = new (window.AudioContext || window.webkitAudioContext)();
    if (this.ctx.state === "suspended") this.ctx.resume();
    return this.ctx;
  }
  _tone(freq, dur, type = "sine", gain = 0.18, delay = 0) {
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
    // bright ascending arpeggio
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
const DB_VERSION = 1;
const STORE = "progress";

function openDB() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function dbGet(key) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, "readonly").objectStore(STORE).get(key);
    tx.onsuccess = () => resolve(tx.result);
    tx.onerror = () => reject(tx.error);
  });
}
async function dbSet(key, value) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, "readwrite").objectStore(STORE).put(value, key);
    tx.onsuccess = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

// ────────────────────────── State ──────────────────────────
const state = {
  index: [],         // [[diff, motif, rating, tc], ...]
  chunkCache: new Map(), // chunkIdx -> positions array
  pool: [],          // currently filtered global indices
  current: null,     // { globalIdx, pos }
  game: null,
  userMoves: [],
  attempts: 0,
  solved: false,
  selSq: null,
  legalTargets: [],
  lastMove: null,
  selectedDiff: "hard",
  selectedMotif: "all",
  progress: {
    xp: 0,
    streak: 0,
    level: 1,
    seen: {},        // globalIdx -> { ok: bool, fails: int, last: timestamp }
  },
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

// Convert algebraic to board idx (a1=0, h1=7, a8=56, h8=63)
function algToIdx(alg) {
  const f = "abcdefgh".indexOf(alg[0]);
  const r = parseInt(alg[1], 10) - 1;
  return r * 8 + f;
}

// ────────────────────────── Loading data ──────────────────────────
async function loadIndex() {
  const res = await fetch("data/index.json");
  state.index = await res.json();
}

async function getChunk(chunkIdx) {
  if (state.chunkCache.has(chunkIdx)) return state.chunkCache.get(chunkIdx);
  const res = await fetch(`data/chunks/pos_${String(chunkIdx).padStart(3, "0")}.json`);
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
  const pool = [];
  for (let i = 0; i < state.index.length; i++) {
    const [d, m] = state.index[i];
    if (dIdx !== null && d !== dIdx) continue;
    if (mIdx !== null && m !== mIdx) continue;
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
  const flipped = isFlipped(fen);
  const placement = fen.split(" ")[0];
  const ranks = placement.split("/");

  boardEl.innerHTML = "";
  const cells = []; // 64 entries in visual order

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
      const sq = (7 - rankIdx) * 8 + fileIdx; // a1=0
      const piece = expanded[fileIdx];
      const isLight = (rankIdx + fileIdx) % 2 === 1;
      const cell = document.createElement("div");
      cell.className = "sq " + (isLight ? "light" : "dark");
      cell.dataset.sq = sq;
      cell.dataset.alg = squareName(sq);

      if (piece) {
        const img = document.createElement("img");
        const color = piece === piece.toUpperCase() ? "w" : "b";
        img.src = `assets/pieces/${color}${piece.toUpperCase()}.svg`;
        img.alt = piece;
        img.draggable = false;
        cell.appendChild(img);
      }

      cell.addEventListener("click", () => {
        if (state._suppressClickUntil && Date.now() < state._suppressClickUntil) return;
        onSquareClick(sq);
      });
      boardEl.appendChild(cell);
      cells.push(cell);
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
    if (state.solved) return;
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
      // pre-highlight legal targets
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
      // tap: fall through to onSquareClick
      onSquareClick(ds.sq);
      // suppress the duplicate click event the browser fires right after
      state._suppressClickUntil = Date.now() + 250;
      return;
    }

    // find drop target
    ds.ghost && ds.ghost.remove();
    const el = document.elementFromPoint(e.clientX, e.clientY);
    const cell = el && el.closest ? el.closest(".sq") : null;
    if (cell) {
      const toSq = parseInt(cell.dataset.sq, 10);
      if (toSq !== ds.sq && state.legalTargets.includes(toSq)) {
        tryMove(ds.sq, toSq);
        return;
      }
    }
    // drop outside legal target -> clear selection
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

  // If we have a selection and clicked a legal target → try move
  if (state.selSq !== null && state.legalTargets.includes(sq)) {
    tryMove(state.selSq, sq);
    return;
  }

  // Otherwise: try to select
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
  // check promotion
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
      state.attempts = 0; // reset for continuation
      sfx.brilliant();
      setPrompt("✓ " + pos.m + " — brilliant! Watch the continuation…", "good");
      setTimeout(playContinuation, 700);
    } else {
      handleWrongMove(mv);
    }
  } else {
    // User continuation move: expected = cont[2*idx - 1]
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

function handleWrongMove(mv) {
  state.attempts++;
  sfx.wrong();
  if (state.attempts >= 3) {
    // reveal
    revealSolution("✗ Not the brilliant move. The solution is shown below.");
  } else {
    setPrompt("✗ " + mv.san + " is not it. Try again (" + (3 - state.attempts) + " attempts left)", "bad");
    // undo the move visually
    state.game.undo();
    state.lastMove = null;
    renderBoard();
  }
}

function playContinuation() {
  const pos = state.current.pos;
  const cont = pos.c || [];
  // After user's move at userMoves.length (post-push), auto-play opponent's reply.
  // Opponent reply index = 2 * (userMoves.length - 1)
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
  // Check if there's a next user move to validate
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
  setExplanation(pos.x);
  show("next-btn");
  hide("hint-btn");
  hide("reveal-btn");
  // mark progress
  state.progress.seen[pos.g + ":" + pos.n] = {
    ok: true,
    fails: state.attempts,
    last: Date.now(),
  };
  state.progress.xp += state.attempts === 0 ? 10 : 5;
  state.progress.streak++;
  saveProgress();
  updateHud();
}

function revealSolution(msg) {
  state.solved = true;
  const pos = state.current.pos;
  setPrompt(msg, "bad");
  setVerdict("Solution →", "retry");
  setExplanation(pos.x);
  // Show the brilliant move on the board from original position
  state.game.load(pos.f);
  state.lastMove = null;
  try {
    const mv = state.game.move(pos.m);
    state.lastMove = { from: algToIdx(mv.from), to: algToIdx(mv.to) };
    renderBoard();
    const bcell = _cellBySq(algToIdx(mv.to));
    if (bcell) bcell.classList.add("brilliant");
  } catch (e) { renderBoard(); }
  show("next-btn");
  hide("hint-btn");
  hide("reveal-btn");
  // mark progress
  state.progress.seen[pos.g + ":" + pos.n] = {
    ok: false,
    fails: state.attempts,
    last: Date.now(),
  };
  state.progress.streak = 0;
  saveProgress();
  updateHud();
}

// ────────────────────────── Hints ──────────────────────────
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
  hide("verdict");
  hide("explanation");
  hide("next-btn");
  show("hint-btn");
  show("reveal-btn");
  state.userMoves = [];
  state.attempts = 0;
  state.solved = false;
  state.selSq = null;
  state.legalTargets = [];
  state.lastMove = null;

  // pick a random position from pool, preferring unseen
  const pool = state.pool;
  if (!pool.length) { setPrompt("No positions match filters.", "bad"); return; }
  let idx;
  for (let tries = 0; tries < 20; tries++) {
    idx = pool[Math.floor(Math.random() * pool.length)];
    const key = state.index[idx];
    const pos = await getPosition(idx);
    const seenKey = pos.g + ":" + pos.n;
    if (!state.progress.seen[seenKey]) break;
  }
  const pos = await getPosition(idx);
  state.current = { globalIdx: idx, pos };
  state.game = new Chess(pos.f);
  state.userColor = pos.f.split(" ")[1];
  state.lastMove = null;
  // game info bar
  document.getElementById("white-name").textContent = pos.w || "?";
  document.getElementById("black-name").textContent = pos.b || "?";
  document.getElementById("game-result").textContent = pos.res || "*";
  const metaBits = [];
  if (pos.t) metaBits.push(pos.t.charAt(0).toUpperCase() + pos.t.slice(1));
  if (pos.tc) metaBits.push(pos.tc);
  if (pos.dt) metaBits.push(pos.dt);
  if (pos.e) metaBits.push("ECO " + pos.e);
  document.getElementById("game-meta").textContent = metaBits.join(" · ");

  state.selSq = null;
  state.legalTargets = [];
  const side = pos.f.split(" ")[1] === "w" ? "White" : "Black";
  setPrompt(side + " to move — find the best move", "");
  renderBoard();
}

// ────────────────────────── Progress persistence ──────────────────────────
let saveTimer = null;
function saveProgress() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(async () => {
    try { await dbSet("progress", state.progress); } catch (e) { console.warn(e); }
  }, 300);
}

async function loadProgress() {
  try {
    const p = await dbGet("progress");
    if (p) state.progress = { ...state.progress, ...p };
  } catch (e) { console.warn(e); }
}

function updateHud() {
  document.getElementById("xp").textContent = "⚡ " + state.progress.xp;
  document.getElementById("streak").textContent = "🔥 " + state.progress.streak;
  document.getElementById("level").textContent = "Lv " + (Math.floor(state.progress.xp / 100) + 1);
}

// ────────────────────────── Menu ──────────────────────────
function openMenu() {
  show("menu");
  document.getElementById("diff-select").value = state.selectedDiff;
  document.getElementById("motif-select").value = state.selectedMotif;
  const seen = Object.keys(state.progress.seen).length;
  document.getElementById("stat-line").textContent = `Seen: ${seen} / ${state.index.length} positions`;
}
function closeMenu() {
  state.selectedDiff = document.getElementById("diff-select").value;
  state.selectedMotif = document.getElementById("motif-select").value;
  buildPool();
  hide("menu");
  nextPosition();
}

async function exportProgress() {
  const data = JSON.stringify(state.progress, null, 2);
  const blob = new Blob([data], { type: "application/json" });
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
    state.progress = { ...state.progress, ...p };
    await dbSet("progress", state.progress);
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
}

// ────────────────────────── Boot ──────────────────────────
async function boot() {
  wire();
  await loadProgress();
  await loadIndex();
  updateHud();
  buildPool();
  await nextPosition();
  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.register("sw.js").catch((e) => console.warn("SW:", e));
  }
}

boot();

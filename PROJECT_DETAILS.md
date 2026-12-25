# Brilliant Trainer — Project Documentation

> A mobile-first PWA that trains you to spot sound sacrifices ("brilliant moves") in real chess positions.

---

## 1. Project overview

### Goal
Train the ability to **notice, calculate, and judge sacrifices during real games** — not memorize positions.

### User profile
- Chess.com player ~1900, mostly 10-minute games, aiming for 2000
- Android phone (Chrome), desktop: Kali Linux

### Design decisions
| Decision | Choice |
|---|---|
| Platform | PWA (installable, offline-first, no backend) |
| Hosting | GitHub Pages (free, HTTPS, static) |
| Board library | chess.js (bundled locally) |
| Engine | **Not in v1** — Stockfish deferred to v2 |
| Storage | IndexedDB + export/import JSON |
| UI | Single screen: board + prompt + verdict + controls |
| Data source | Chess.com brilliant moves via custom scraper |

---

## 2. Data pipeline

### 2.1 Source data

Six `*_all_brilliants.csv` files scraped from Chess.com's StatsService endpoint (`GetBrilliantMoves`):

| Player | CSV games | Brilliant moves |
|---|---:|---:|
| DanielNaroditsky | 18,755 | 21,890 |
| Witty_Alien | 14,041 | 16,752 |
| Hikaru | 9,831 | 11,057 |
| abobkr02 | 10,338 | 11,589 |
| sombrini | 2,530 | 2,827 |
| FabianoCaruana | 1,127 | 1,288 |
| **TOTAL** | **56,622** | **64,211** |

### 2.2 Enrichment (`enrich_with_pgn.py`)

Fetches full game PGNs from the Chess.com Published-Data API, matches by UUID → legacyId, replays every game with a custom board implementation (`brilliant_to_pgn.py`), verifies the final position, and extracts per-brilliant-move FENs.

Output: `{user}_enriched.json` with `sans`, `start_fen`, `brilliants[{ply, san, fen_before, fen_after}]`, plus game metadata (white, black, elo, result, eco, ecoUrl, date, timeControl, termination, url).

### 2.3 Dataset generation (`prep_data.py`)

Flattens all enriched JSONs into one compact array. Per position:
- `f` FEN before the brilliant move · `m` SAN · `c` continuation (next 5 plies)
- `o` motif · `d` difficulty · `r` rating band · `t` time class · `e` ECO prefix
- `x` explanation · `p` player · `g` legacyId · `n` ply index
- `w`/`b` player names · `res` result · `tc` time control · `dt` date

**Motif detection:** replay the brilliant move, then look for the moved piece being captured within the next 3 opponent moves → classify by piece type. Otherwise promotion / capture / quiet.

**Difficulty heuristic:** rating ≥2200 (+1), ≥2600 (+1), bullet (+1), rapid (-1), ply ≥60 (+1), queen_sac (+1), quiet (+1).

**Output:**
- `data/positions.json` (23.7 MB raw, 64,211 positions)
- `data/chunks/pos_NNN.json` (65 chunks × 1,000 positions, ~288 KB each)
- `data/index.json` (815 KB compact index)

### 2.4 Distribution

| Motif | Count | Difficulty | Count | Time class | Count |
|---|---:|---|---:|---|---:|
| capture | 29,713 | expert | 28,408 | blitz | 38,500 |
| quiet | 17,077 | hard | 22,338 | bullet | 25,421 |
| minor_sac | 9,035 | medium | 9,019 | rapid | 251 |
| rook_sac | 5,310 | easy | 4,446 | other | 39 |
| queen_sac | 2,073 | | | | |
| pawn_sac | 911 | | | | |
| promotion | 92 | | | | |

### 2.5 Known data gaps

- **DanielNaroditsky:** 902 games missing (95.2% coverage). Chess.com API returns **HTTP 404** for months `2025/04`, `2024/10`, `2020/11` — server-side issue, retried 3 times with exponential backoff.
- **83 of 1,000** sampled positions have empty `c` (continuation) because the brilliant move was the final move of the game.

---

## 3. Application architecture

```
brilliant-trainer/
├── index.html          (89 lines)   Single screen
├── style.css           (264 lines)  All styling + responsive
├── app.js              (681 lines)  All logic (ES module)
├── manifest.json                    PWA manifest
├── sw.js                            Service worker (cache-first)
├── lib/chess.js.min.js              Bundled chess.js (67 KB)
├── assets/pieces/                   12 SVG pieces (Lichess cburnett)
├── icons/                           icon-192.png, icon-512.png
├── data/
│   ├── positions.json               23.7 MB full dataset
│   ├── index.json                   815 KB filter index
│   └── chunks/pos_NNN.json          65 × ~288 KB lazy-loaded
├── README.md
└── PROJECT_DETAILS.md (this file)
```

### 3.1 Runtime flow
1. `boot()` → `loadProgress()` (IndexedDB) → `loadIndex()` → `buildPool()` → `nextPosition()`
2. `nextPosition()` picks a random index from the filtered pool (prefers unseen), lazy-loads the chunk, rebuilds the board from FEN
3. User plays via **drag & drop** or **tap-to-move**
4. `evaluateMove()` compares SAN against expected (`pos.m` first move; `pos.c[2*i-1]` for continuations)
5. Correct → opponent reply auto-plays → next user move → `finishSolved()` (+10 XP first try, +5 after hint)
6. Wrong → after 3 attempts → `revealSolution()`
7. Progress saved to IndexedDB (debounced 300 ms)

### 3.2 Board rendering
- CSS grid 8×8, 64 `<div class="sq">` cells
- **Critical mapping:** FEN ranks are top-down (rank 8 first) while `data-sq` is bottom-up (a1 = 0).
  - `sq = (7 - rankIdx) * 8 + fileIdx`
  - Cell lookup always by `data-sq` attribute (never by DOM index) because the board flips when Black is to move

### 3.3 Highlights (CSS classes on `.sq`)
`.sel` selected · `.target-dot` legal move · `.target-cap` legal capture · `.mv-from`/`.mv-to` last move · `.brilliant` solution square

### 3.4 Drag & drop (pointer events)
- `pointerdown` → record `dragState`, `img.style.opacity = 0.35`, `preventDefault()`
- `pointermove` ≥6 px → create `.drag-ghost` clone, highlight legal targets
- `pointerup` → `document.elementFromPoint()` → move if in `legalTargets`
- Short tap → falls through to `onSquareClick(sq)`

### 3.5 Audio
Web Audio API synthesis (no files): move 440 Hz triangle · capture 330 Hz square + 220 Hz · brilliant ascending arpeggio C5-E5-G5-C6 · wrong 220+165 Hz sawtooth · win 587+880 Hz.

### 3.6 State shape
```js
state = { index, chunkCache, pool, current:{globalIdx,pos}, game, userMoves, attempts,
          solved, selSq, legalTargets, lastMove, selectedDiff, selectedMotif, userColor,
          progress:{ xp, streak, level, seen: { "gid:ply": {ok, fails, last} } } }
```

### 3.7 IndexedDB
DB `brilliant-trainer`, store `progress`, key `"progress"`. Export downloads `brilliant-progress-YYYY-MM-DD.json`; import merges.

### 3.8 Service worker
Cache name `brilliant-v2`. Pre-caches shell + icons + `data/index.json`. Fetch: cache-first for same-origin GET; chunks cached on first request.

---

## 4. Bugs encountered & fixes

| # | Symptom | Root cause | Fix |
|---|---|---|---|
| 1 | PWA "cannot be installed" | manifest missing `scope`; http.server no cache headers | Added `scope: "./"`; use `npx http-server -c-1` |
| 2 | Pieces don't move (drag) | **`sq` formula inverted** — `rankIdx * 8 + fileIdx` mirrored a1↔a8 | `(7 - rankIdx) * 8 + fileIdx` |
| 3 | Highlights on wrong square | `applyBoardHighlights()` indexed `boardEl.children[sq]` (DOM order) | `_cellBySq(sq)` using `.sq[data-sq="…"]` |
| 4 | Game info bar empty | `prep_data.py` never emitted white/black/result/timeControl/date | Added `w/b/res/tc/dt`, re-ran pipeline |
| 5 | `SyntaxError: Unexpected identifier` | `read()` tool prepends a Chinese header line that got written back | Cleaned CJK lines from all files after every edit |
| 6 | Server dies between calls | `nohup &` in non-persistent shell | `setsid python3 -m http.server 8765 --bind 0.0.0.0` |
| 7 | GitHub push → "Repository not found" | Repo created Private | Made repo Public |
| 8 | `gh` CLI install loop | `sudo apt-get` waits for password | Abandoned `gh`; SSH key + `git push` |

---

## 5. Current status

| Component | Status |
|---|---|
| Data pipeline (6 players) | ✅ 64,211 positions, 0 FEN mismatches |
| Board rendering | ✅ 0/64 mismatches verified vs chess.js |
| Drag & drop | ✅ ghost + highlight + move |
| Tap-to-move | ✅ |
| Move validation (first move) | ✅ |
| Continuation (multi-move) | ✅ opponent replies auto-play |
| 3-attempt auto-reveal | ✅ |
| Hints | ✅ motif + first letter |
| Game info bar | ✅ players, result, time, date, ECO |
| XP / streak / level | ✅ IndexedDB |
| Export / import | ✅ JSON |
| Settings (difficulty, motif) | ✅ filters pool |
| PWA install | ⏳ after GitHub Pages deploy |
| Offline mode | ✅ service worker cache-first |
| Stockfish / 40-30-30 mix | ❌ deferred to v2 |
| 3-way verdict | ❌ deferred to v2 (needs engine) |

---

## 6. How to run locally

```bash
cd ~/Downloads/brilliant-trainer
python3 -m http.server 8765 --bind 0.0.0.0
# open http://localhost:8765
```

For phone on the same LAN: `http://<your-lan-ip>:8765`
For phone without LAN: `cloudflared tunnel --url http://localhost:8765`

## 7. How to deploy (GitHub Pages)

1. Repo → **Settings → Pages → Source: Deploy from a branch → Branch: `main` / `/ (root)` → Save**
2. Wait ~1 min → live at `https://mohammad-eldeeb.github.io/brilliant-trainer/`
3. Open on Android Chrome → menu → **Install app**

## 8. Roadmap (v2)

- **Stockfish precomputation** on desktop (python-chess) → `eval_before`, `eval_after`, `best_line`, `refutation`
- **40 / 30 / 30 position mix** (sound sacrifice / tempting-but-losing / normal)
- **3-way verdict**: Solution / Good but stronger exists / Mistake
- **Engine-grounded explanations**
- **Motif refinement** — split `capture` (29k) into sub-categories
- **Chunk size 1000 → 200** for faster first load on mobile
- **Held-out set** (10%) for measuring real progress
- **Adaptive difficulty**

---

*Generated: 2026-12-25*

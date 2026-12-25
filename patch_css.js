const fs = require("fs");
let css = fs.readFileSync("style.css", "utf8");

if (!css.includes("flex-shrink: 0;\n  position: relative;")) {
  css = css.replace("#board-wrap {\n  position: relative;", "#board-wrap {\n  flex-shrink: 0;\n  position: relative;");
}

if (!css.includes("#view-game > *")) {
  css += "\n\n#view-game > * { flex-shrink: 0; }\n";
}

if (!css.includes(".heat-overlay {")) {
  css += "\n.heat-overlay { position: absolute; inset: 0; pointer-events: none; z-index: 2; display: grid; grid-template-columns: repeat(8,1fr); grid-template-rows: repeat(8,1fr); overflow: hidden; border-radius: var(--r-md); }\n";
}

css += "\n.ic { width: 18px; height: 18px; fill: none; stroke: currentColor; stroke-width: 2; stroke-linecap: round; stroke-linejoin: round; vertical-align: middle; flex-shrink: 0; }\n";
css += ".hud .ic { width: 14px; height: 14px; }\n.hud .v { font-weight: 700; }\n";
css += ".ring { width: 18px; height: 18px; transform: rotate(-90deg); }\n.ring-bg { fill: none; stroke: rgba(255,255,255,0.12); stroke-width: 3; }\n.ring-fg { fill: none; stroke: var(--accent); stroke-width: 3; stroke-linecap: round; transition: stroke-dashoffset 0.5s var(--ease); stroke-dasharray: 50.27; stroke-dashoffset: 50.27; }\n";
css += ".pb-result { font-size: 11px; font-weight: 800; padding: 2px 8px; border-radius: 999px; background: rgba(251,191,36,0.18); color: var(--gold); border: 1px solid rgba(251,191,36,0.35); margin-left: 6px; }\n";
css += "#game-link { display: inline-block; text-align: center; font-size: 13px; font-weight: 700; color: var(--accent); text-decoration: none; padding: 9px; border-radius: var(--r-sm); background: rgba(110,231,183,0.08); border: 1px solid rgba(110,231,183,0.2); margin: 4px 0; }\n#game-link:hover { background: rgba(110,231,183,0.16); }\n";
css += "#replay-bar { display: flex; align-items: center; justify-content: center; gap: 6px; padding: 8px; background: var(--panel); border-radius: var(--r-md); border: 1px solid rgba(255,255,255,0.06); }\n.rp-btn { background: var(--panel-hi); border: none; color: var(--text); padding: 10px 12px; border-radius: var(--r-sm); cursor: pointer; display: flex; align-items: center; justify-content: center; transition: all var(--dur-fast) var(--ease); }\n.rp-btn:hover { background: var(--accent); color: var(--accent-ink); }\n.rp-btn:active { transform: scale(0.92); }\n.rp-exit { background: rgba(248,113,113,0.15); color: var(--danger); }\n#rp-status { font-size: 12px; color: var(--muted); font-family: 'JetBrains Mono', monospace; min-width: 54px; text-align: center; }\n";

fs.writeFileSync("style.css", css);
console.log("css patched:", css.length, "chars");

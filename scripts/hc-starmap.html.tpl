<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>回响 · 记忆星图</title>
<style>
:root { color-scheme: dark; --bg: #0a1424; --ink: #dcecff; --muted: #8ca6c4; --panel: rgba(7,16,29,.88); --line: #20344f; }
* { box-sizing: border-box; }
html, body { margin: 0; height: 100%; background: #0a1424; color: var(--ink); font-family: system-ui, -apple-system, "Noto Sans CJK SC", "PingFang SC", sans-serif; }
body { overflow: hidden; }
#stage { position: fixed; inset: 0; background: radial-gradient(circle at 50% 44%, #0d2038 0%, #07101d 52%, #03070d 100%); }
#map { width: 100%; height: 100%; display: block; touch-action: none; cursor: grab; }
#map.dragging { cursor: grabbing; }
header { position: fixed; z-index: 5; left: 0; right: 0; top: 0; padding: 12px 16px; display: flex; flex-wrap: wrap; gap: 8px 14px; align-items: center; background: linear-gradient(180deg, rgba(5,10,18,.92), rgba(5,10,18,0)); pointer-events: none; }
header .title { font-size: 16px; font-weight: 600; letter-spacing: .08em; color: #e9f4ff; }
header .meta { font-size: 11px; color: var(--muted); }
header .controls { pointer-events: auto; display: flex; flex-wrap: wrap; gap: 6px; align-items: center; }
button, select { background: rgba(12,28,48,.75); color: var(--ink); border: 1px solid var(--line); border-radius: 999px; padding: 4px 9px; font-size: 11px; line-height: 1.4; }
button { cursor: pointer; }
button.active { background: rgba(124,190,255,.16); border-color: #7ebeff; color: #fff; }
select { max-width: 46vw; }
#kindFilter { display: inline-flex; flex-wrap: wrap; gap: 5px; align-items: center; }
#tip { position: fixed; z-index: 20; display: none; max-width: min(340px, 82vw); padding: 7px 9px; border: 1px solid #31506f; border-radius: 6px; background: rgba(7,16,29,.96); color: #eaf4ff; font-size: 12px; line-height: 1.45; pointer-events: none; box-shadow: 0 4px 18px rgba(0,0,0,.35); }
#tip.show { display: block; }
#detail { position: fixed; z-index: 10; right: 12px; bottom: 12px; width: min(360px, 92vw); max-height: 46vh; overflow: auto; padding: 12px 13px; border: 1px solid #29425f; border-radius: 10px; background: var(--panel); box-shadow: 0 8px 28px rgba(0,0,0,.4); display: none; }
#detail.show { display: block; }
#detail .close { position: absolute; top: 7px; right: 8px; padding: 0 6px; border-radius: 50%; font-size: 16px; background: transparent; border-color: transparent; color: var(--muted); }
.detail-title { padding-right: 22px; font-size: 13px; line-height: 1.5; font-weight: 600; color: #fff; }
.detail-meta { margin-top: 5px; font-size: 11px; line-height: 1.5; color: var(--muted); }
.detail-tags { margin-top: 5px; font-size: 11px; line-height: 1.5; color: #b9d6f5; }
.detail-quote { margin-top: 7px; padding-left: 8px; border-left: 2px solid #35536f; font-size: 12px; line-height: 1.55; color: #d5e6fa; }
.detail-edge { margin-top: 5px; font-size: 11px; line-height: 1.5; color: #a9c2df; word-break: break-word; }
.legend { position: fixed; z-index: 4; left: 16px; bottom: 12px; display: flex; flex-wrap: wrap; gap: 6px 12px; max-width: 62vw; font-size: 10px; color: var(--muted); pointer-events: none; }
.legend span { display: inline-flex; align-items: center; gap: 4px; }
.legend i { display: inline-block; width: 15px; height: 0; border-top: 2px solid; }
.legend .kinddot { width: 7px; height: 7px; border: 0; border-radius: 50%; }
@media (max-width: 640px) { header { padding: 9px 11px; gap: 5px 9px; } header .title { font-size: 14px; } header .meta { font-size: 10px; } #detail { right: 8px; bottom: 8px; width: min(360px, calc(100vw - 16px)); max-height: 42vh; } .legend { left: 10px; bottom: 8px; max-width: 70vw; font-size: 9px; gap: 4px 9px; } button, select { padding: 3px 8px; } }
</style>
</head>
<body>
<div id="stage"><canvas id="map" role="img" aria-label="回响记忆星图"></canvas></div>
<header>
  <div><div class="title">回响 · 记忆星图</div><div class="meta" id="stats"></div></div>
  <div class="controls">
    <span id="kindFilter"></span>
    <select id="tagFilter" aria-label="按标签高亮"></select>
    <button id="togglePlay" type="button" title="暂停或继续星图动效">暂停</button>
    <button id="resetView" type="button" title="重置旋转和缩放">重置视角</button>
  </div>
</header>
<div id="tip"></div>
<aside id="detail" aria-live="polite"></aside>
<div class="legend">
  <span><i class="kinddot" style="background:#9bd8ff"></i>knowledge</span>
  <span><i class="kinddot" style="background:#c6a9ff"></i>experience</span>
  <span><i class="kinddot" style="background:#6fe3c2"></i>insight</span>
  <span><i class="kinddot" style="background:#ffd08a"></i>commitment</span>
  <span><i style="border-color:#7ec8ff"></i>links</span>
  <span><i style="border-color:#b8c6ff;border-top-style:dotted"></i>sourceIds</span>
  <span><i style="border-color:#ffb86b;border-top-style:dashed"></i>supersedes</span>
  <span><i style="border-color:#ff6b6b;border-top-style:dashed"></i>conflict</span>
  <span>拖动旋转 · 双指/滚轮缩放</span>
</div>
<script>
const DATA = __STARMAP_DATA__;
const TAU = Math.PI * 2;
const canvas = document.getElementById("map");
const ctx = canvas.getContext("2d");
const tip = document.getElementById("tip");
const detail = document.getElementById("detail");
const statsEl = document.getElementById("stats");
const byId = new Map((DATA.nodes || []).map(n => [n.id, n]));
const KIND_OVERRIDE = { knowledge: "#9bd8ff", experience: "#c6a9ff", insight: "#6fe3c2", commitment: "#ffd08a" };
const kindColor = {};
(DATA.kinds || []).forEach(k => { kindColor[k.name] = KIND_OVERRIDE[k.name] || k.color; });
const edgeColor = { links: "#7ec8ff", sourceIds: "#b8c6ff", supersedes: "#ffb86b", conflict: "#ff6b6b" };
const edgeDash = { links: [], sourceIds: [3, 4], supersedes: [7, 5], conflict: [2, 3] };
const layerNames = { star: "恒星", planet: "行星", fade: "快淡忘" };
const MIN_ZOOM = 0.65;
const MAX_ANGULAR_VEL = 3.0;
const MAX_ZOOM = 3.4;
const SOUL_ID = "__soul__";
const SOUL_NAME = DATA.soulName || "回响";
const SOUL_CORE_RADIUS = 20;
const SOUL_CLEAR_RADIUS = SOUL_CORE_RADIUS * 1.6;
const reduceMotionMQ = typeof window.matchMedia === "function" ? window.matchMedia("(prefers-reduced-motion: reduce)") : null;
const ringRadii = [218, 244, 284, 314, 360, 392];
const ringSpeeds = [0.115, 0.095, 0.078, 0.063, 0.051, 0.041];
let view = { rotation: 0, zoom: 1, dpr: 1 };
let cssW = 0;
let cssH = 0;
let selectedId = null;
let activeKind = "all";
let activeTag = "";
let hoverId = null;
let pausedByUser = !!(reduceMotionMQ && reduceMotionMQ.matches);
let bgCanvas = null;
const raySprites = {};
const edgeLightSprites = {};
const edgeLightByEdge = new Map();
const meteors = [];
const meteorRng = mulberry32(0x4D455445);
let meteorNextIn = 25 + meteorRng() * 20;
let rafId = null;
let lastTs = null;
let time = 0;
let angularVel = 0;
let lastAngle = null;
let lastMoveTime = 0;
let movedSinceDown = false;
let downX = 0;
let downY = 0;
let pinchStartDist = 1;
let pinchStartZoom = 1;
const pointers = new Map();
let nodeStates = [];
const stateById = new Map();

function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }
function mulberry32(a) {
  return function() {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function hexToRgba(hex, alpha) {
  const s = String(hex || "#c9d8ff").replace("#", "");
  const n = s.length === 3 ? s.split("").map(c => c + c).join("") : s.padEnd(6, "0").slice(0, 6);
  const r = parseInt(n.slice(0, 2), 16) || 200;
  const g = parseInt(n.slice(2, 4), 16) || 220;
  const b = parseInt(n.slice(4, 6), 16) || 255;
  return "rgba(" + r + "," + g + "," + b + "," + alpha + ")";
}
const SPRITE_TIERS = {
  hero: { size: 256, coreRatio: 0.075, coreScale: 0.78, haloStrength: 0.92 },
  mid: { size: 192, coreRatio: 0.090, coreScale: 0.80, haloStrength: 0.52 },
  small: { size: 128, coreRatio: 0.120, coreScale: 0.84, haloStrength: 0.25 }
};
const starSprites = {};
let soulSprite = null;
function makeStarSprite(size, color, coreRatio, coreColor, haloStrength) {
  const c = document.createElement("canvas");
  c.width = size; c.height = size;
  const g = c.getContext("2d");
  if (!g) return c;
  const cx = size / 2, cy = size / 2;
  const halo = g.createRadialGradient(cx, cy, 0, cx, cy, cx);
  halo.addColorStop(0, hexToRgba(color, 0.50 * haloStrength));
  halo.addColorStop(coreRatio * 0.8, hexToRgba(color, 0.34 * haloStrength));
  halo.addColorStop(0.30, hexToRgba(color, 0.11 * haloStrength));
  halo.addColorStop(0.65, hexToRgba(color, 0.03 * haloStrength));
  halo.addColorStop(1, hexToRgba(color, 0));
  g.fillStyle = halo;
  g.fillRect(0, 0, size, size);
  const coreR = size * coreRatio;
  const innerR = coreR * 1.55;
  const inner = g.createRadialGradient(cx, cy, 0, cx, cy, innerR);
  inner.addColorStop(0, hexToRgba(color, 0.92));
  inner.addColorStop(0.35, hexToRgba(color, 0.56));
  inner.addColorStop(0.72, hexToRgba(color, 0.12));
  inner.addColorStop(1, hexToRgba(color, 0));
  g.fillStyle = inner;
  g.beginPath(); g.arc(cx, cy, innerR, 0, TAU); g.fill();
  g.fillStyle = coreColor;
  g.beginPath(); g.arc(cx, cy, coreR, 0, TAU); g.fill();
  return c;
}
function makeRaySprite(size, color) {
  const c = document.createElement("canvas");
  c.width = size; c.height = size;
  const g = c.getContext("2d");
  if (!g) return c;
  const cx = size / 2, cy = size / 2;
  g.translate(cx, cy);
  for (let i = 0; i < 8; i++) {
    const longRay = i % 2 === 0;
    const len = cx * (longRay ? 0.95 : 0.46);
    const halfW = size * (longRay ? 0.012 : 0.009);
    g.save();
    g.rotate(i * Math.PI / 4);
    const grad = g.createLinearGradient(0, 0, len, 0);
    grad.addColorStop(0, "rgba(255,255,255,0.95)");
    grad.addColorStop(0.12, hexToRgba(color, 0.82));
    grad.addColorStop(0.48, hexToRgba(color, 0.28));
    grad.addColorStop(1, hexToRgba(color, 0));
    g.fillStyle = grad;
    g.beginPath();
    g.moveTo(0, -halfW);
    g.quadraticCurveTo(len * 0.34, -halfW * 0.42, len, 0);
    g.quadraticCurveTo(len * 0.34, halfW * 0.42, 0, halfW);
    g.closePath();
    g.fill();
    g.restore();
  }
  const core = g.createRadialGradient(0, 0, 0, 0, 0, size * 0.08);
  core.addColorStop(0, "rgba(255,255,255,0.85)");
  core.addColorStop(0.45, hexToRgba(color, 0.28));
  core.addColorStop(1, hexToRgba(color, 0));
  g.fillStyle = core;
  g.beginPath();
  g.arc(0, 0, size * 0.08, 0, TAU);
  g.fill();
  return c;
}
function makeSoulSprite(size) {
  const c = document.createElement("canvas");
  c.width = size; c.height = size;
  const g = c.getContext("2d");
  if (!g) return c;
  const cx = size / 2, cy = size / 2;
  const outer = g.createRadialGradient(cx, cy, 0, cx, cy, cx);
  outer.addColorStop(0, "rgba(210,235,255,0.85)");
  outer.addColorStop(0.12, "rgba(170,220,255,0.42)");
  outer.addColorStop(0.38, "rgba(120,180,255,0.13)");
  outer.addColorStop(0.72, "rgba(90,130,255,0.035)");
  outer.addColorStop(1, "rgba(80,120,255,0)");
  g.fillStyle = outer;
  g.fillRect(0, 0, size, size);
  const mid = g.createRadialGradient(cx, cy, 0, cx, cy, cx * 0.44);
  mid.addColorStop(0, "rgba(255,255,255,0.96)");
  mid.addColorStop(0.18, "rgba(220,240,255,0.52)");
  mid.addColorStop(0.48, "rgba(170,220,255,0.12)");
  mid.addColorStop(1, "rgba(160,210,255,0)");
  g.fillStyle = mid;
  g.beginPath(); g.arc(cx, cy, cx * 0.44, 0, TAU); g.fill();
  const coreR = cx * 0.26;
  const core = g.createRadialGradient(cx, cy, 0, cx, cy, coreR * 1.30);
  core.addColorStop(0, "rgba(255,255,255,1)");
  core.addColorStop(0.22, "rgba(255,255,255,0.98)");
  core.addColorStop(0.48, "rgba(230,245,255,0.52)");
  core.addColorStop(1, "rgba(220,240,255,0)");
  g.fillStyle = core;
  g.beginPath(); g.arc(cx, cy, coreR * 1.30, 0, TAU); g.fill();
  g.fillStyle = "#ffffff";
  g.beginPath(); g.arc(cx, cy, coreR * 0.50, 0, TAU); g.fill();
  return c;
}
function buildStarSprites() {
  const colors = new Set();
  Object.values(kindColor).forEach(c => colors.add(c));
  for (const st of nodeStates) colors.add(st.color || "#c9d8ff");
  colors.add("#c9d8ff");
  for (const color of colors) {
    const set = {};
    for (const tier of ["hero", "mid", "small"]) {
      const spec = SPRITE_TIERS[tier];
      const coreColor = tier === "hero" ? "#ffffff" : (tier === "mid" ? "#e7f2ff" : color);
      set[tier] = {
        canvas: makeStarSprite(spec.size, color, spec.coreRatio, coreColor, spec.haloStrength),
        coreRatio: spec.coreRatio,
        coreScale: spec.coreScale
      };
    }
    starSprites[color] = set;
    raySprites[color] = makeRaySprite(256, color);
  }
  soulSprite = makeSoulSprite(512);
}
function layerOf(n) {
  if (n.dead) return "fade";
  if (Number(n.weight) >= 3) return "star";
  if (Number(n.weight) >= 1) return "planet";
  return "fade";
}
function layerName(n) { return layerNames[layerOf(n)] || "星尘"; }
function sortByWeight(a, b) { return (Number(b.weight) || 0) - (Number(a.weight) || 0) || String(a.id).localeCompare(String(b.id)); }

function buildLayout() {
  const rng = mulberry32(Number(DATA.seed) || Number(DATA.stats && DATA.stats.seed) || 20261219);
  const stars = [];
  const planets = [];
  const fades = [];
  for (const n of DATA.nodes || []) {
    const layer = layerOf(n);
    if (layer === "star") stars.push(n);
    else if (layer === "planet") planets.push(n);
    else fades.push(n);
  }
  stars.sort(sortByWeight);
  planets.sort(sortByWeight);
  fades.sort(sortByWeight);
  const add = (n, layer, extra) => {
    const st = Object.assign({
      n, layer,
      color: kindColor[n.kind] || "#c9d8ff",
      r: Math.max(2, Number(n.r) || 3),
      x: 500, y: 500, sx: 0, sy: 0, sr: 0
    }, extra || {});
    nodeStates.push(st);
    stateById.set(n.id, st);
    return st;
  };
  for (let i = 0; i < stars.length; i++) {
    const n = stars[i];
    const weight = Number(n.weight) || 0;
    const tier = n.pinned || weight >= 3.95 ? "hero" : (weight >= 3.5 ? "mid" : "small");
    const starR = tier === "hero" ? (n.pinned ? 7.9 : 7.0) : (tier === "mid" ? 5.2 : 3.9);
    const angle = i * 2.399963229728653 + (rng() - 0.5) * 0.20;
    const radius = Math.max(SOUL_CLEAR_RADIUS + starR, 36 + Math.sqrt(i + 1) * 19.5 + (rng() - 0.5) * 18);
    add(n, "star", {
      baseAngle: angle,
      baseRadius: radius,
      omega: 0.0035 + ((i % 11) / 11) * 0.0045,
      tier,
      pinned: !!n.pinned,
      r: starR,
      breathPhase: rng() * TAU,
      breathSpeed: 0.55 + rng() * 0.45
    });
  }
  const ringCount = ringRadii.length;
  const rings = Array.from({ length: ringCount }, () => []);
  for (let i = 0; i < planets.length; i++) {
    const ring = Math.min(ringCount - 1, Math.floor(i * ringCount / Math.max(1, planets.length)));
    rings[ring].push(planets[i]);
  }
  for (let ring = 0; ring < ringCount; ring++) {
    const arr = rings[ring];
    for (let j = 0; j < arr.length; j++) {
      const n = arr[j];
      const angle = ring * 0.55 + (j / Math.max(1, arr.length)) * TAU + (rng() - 0.5) * 0.20;
      const radius = Math.max(SOUL_CLEAR_RADIUS + 6, ringRadii[ring] + (rng() - 0.5) * 18);
      add(n, "planet", {
        baseAngle: angle,
        baseRadius: radius,
        omega: ringSpeeds[ring],
        r: Math.max(2.2, (Number(n.r) || 3) * 0.9)
      });
    }
  }
  for (let i = 0; i < fades.length; i++) {
    const n = fades[i];
    const angle = (i / Math.max(1, fades.length)) * TAU + (rng() - 0.5) * 0.7;
    const baseRadius = Math.max(SOUL_CLEAR_RADIUS + 6, 408 + rng() * 30);
    add(n, "fade", {
      baseAngle: angle,
      baseRadius,
      drift: 28 + rng() * 26,
      period: 78 + rng() * 72,
      phaseOffset: rng(),
      omega: 0.006 + rng() * 0.008,
      r: Math.max(2.8, (Number(n.r) || 3) * 1.0)
    });
  }
  const counts = { star: stars.length, planet: planets.length, fade: fades.length };
  const g = DATA.generatedAt ? DATA.generatedAt.replace("T", " ").slice(0, 16) + " UTC" : "";
  statsEl.textContent = (DATA.stats.cards || 0) + " 张卡 · " + (DATA.stats.edges || 0) + " 条真边 · 无真边 " + (DATA.stats.noEdge || 0) + " · 恒星 " + counts.star + " / 行星 " + counts.planet + " / 快淡忘 " + counts.fade + " · " + g;
}
function resizeCanvas() {
  cssW = Math.max(1, window.innerWidth);
  cssH = Math.max(1, window.innerHeight);
  view.dpr = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = Math.round(cssW * view.dpr);
  canvas.height = Math.round(cssH * view.dpr);
  canvas.style.width = cssW + "px";
  canvas.style.height = cssH + "px";
  buildBackground();
}
function paintMilkyWay(g, w, h) {
  const long = Math.hypot(w, h);
  const angle = Math.atan2(h * 0.52, w * 0.94);
  const cx = w * 0.50, cy = h * 0.51;
  const halfW = Math.min(w, h) * 0.29;
  const span = long * 1.22;
  g.save();
  g.translate(cx, cy);
  g.rotate(angle);
  const mists = [
    { off: -halfW * 0.22, width: halfW * 0.94, color: "rgba(75,100,190," },
    { off: halfW * 0.18, width: halfW * 0.78, color: "rgba(95,75,175," },
    { off: halfW * 0.02, width: halfW * 0.52, color: "rgba(70,130,190," }
  ];
  for (const m of mists) {
    const grad = g.createLinearGradient(0, m.off - m.width / 2, 0, m.off + m.width / 2);
    grad.addColorStop(0, "rgba(0,0,0,0)");
    grad.addColorStop(0.24, m.color + "0.110)");
    grad.addColorStop(0.50, m.color + "0.076)");
    grad.addColorStop(0.76, m.color + "0.040)");
    grad.addColorStop(1, "rgba(0,0,0,0)");
    g.fillStyle = grad;
    g.fillRect(-span / 2, m.off - m.width / 2, span, m.width);
  }
  const rng = mulberry32(0x5EA5A17);
  for (let i = 0; i < 3800; i++) {
    const x = (rng() * 2 - 1) * span / 2;
    const u = (rng() + rng() + rng() - 1.5) / 1.5;
    const y = u * halfW * 0.92;
    const size = 0.35 + rng() * 0.48;
    const a = (0.140 + rng() * 0.480) * (1 - Math.abs(u) * 0.45);
    g.fillStyle = rng() < 0.22 ? "rgba(230,238,255," + a.toFixed(3) + ")" : "rgba(175,205,255," + a.toFixed(3) + ")";
    g.fillRect(x, y, size, size);
  }
  g.restore();
}
function buildEdgeLights() {
  edgeLightByEdge.clear();
  for (const type of ["links", "supersedes", "conflict"]) {
    edgeLightSprites[type] = makeStarSprite(64, edgeColor[type] || "#88aacc", 0.09, "#ffffff", 0.8);
  }
  const rng = mulberry32((Number(DATA.seed) || 20261219) ^ 0x9E3779B9);
  for (const e of DATA.edges || []) {
    if (e.type !== "links" && e.type !== "supersedes" && e.type !== "conflict") continue;
    if (!byId.get(e.source) || !byId.get(e.target)) continue;
    const period = 2.2 + rng() * 1.8;
    const travel = 0.9 + rng() * 0.7;
    edgeLightByEdge.set(e, { period, travel, phase: rng() * period });
  }
}
function buildBackground() {
  const c = document.createElement("canvas");
  c.width = canvas.width; c.height = canvas.height;
  const g = c.getContext("2d");
  if (!g) { bgCanvas = c; return; }
  g.setTransform(view.dpr, 0, 0, view.dpr, 0, 0);
  const w = cssW, h = cssH;
  const grad = g.createLinearGradient(0, 0, 0, h);
  grad.addColorStop(0, "#040f21");
  grad.addColorStop(0.42, "#030b18");
  grad.addColorStop(0.78, "#020710");
  grad.addColorStop(1, "#01040b");
  g.fillStyle = grad;
  g.fillRect(0, 0, w, h);
  const mistBlue = g.createRadialGradient(w * 0.28, h * 0.34, 0, w * 0.28, h * 0.34, Math.max(w, h) * 0.55);
  mistBlue.addColorStop(0, "rgba(35,85,145,0.10)");
  mistBlue.addColorStop(0.55, "rgba(25,55,100,0.035)");
  mistBlue.addColorStop(1, "rgba(10,20,40,0)");
  g.fillStyle = mistBlue;
  g.fillRect(0, 0, w, h);
  const mistPurple = g.createRadialGradient(w * 0.74, h * 0.62, 0, w * 0.74, h * 0.62, Math.max(w, h) * 0.50);
  mistPurple.addColorStop(0, "rgba(70,50,135,0.075)");
  mistPurple.addColorStop(0.55, "rgba(40,30,85,0.028)");
  mistPurple.addColorStop(1, "rgba(15,10,35,0)");
  g.fillStyle = mistPurple;
  g.fillRect(0, 0, w, h);
  const mistVeil = g.createRadialGradient(w * 0.58, h * 0.18, 0, w * 0.58, h * 0.18, Math.max(w, h) * 0.46);
  mistVeil.addColorStop(0, "rgba(45,70,125,0.045)");
  mistVeil.addColorStop(0.6, "rgba(30,45,95,0.018)");
  mistVeil.addColorStop(1, "rgba(20,30,60,0)");
  g.fillStyle = mistVeil;
  g.fillRect(0, 0, w, h);
  paintMilkyWay(g, w, h);
  const mistTop = g.createRadialGradient(w * 0.48, h * 0.10, 0, w * 0.48, h * 0.10, Math.max(w, h) * 0.42);
  mistTop.addColorStop(0, "rgba(80,90,180,0.050)");
  mistTop.addColorStop(0.55, "rgba(80,90,180,0.022)");
  mistTop.addColorStop(1, "rgba(80,90,180,0)");
  g.fillStyle = mistTop;
  g.fillRect(0, 0, w, h);
  const mistBottom = g.createRadialGradient(w * 0.52, h * 0.90, 0, w * 0.52, h * 0.90, Math.max(w, h) * 0.44);
  mistBottom.addColorStop(0, "rgba(80,90,180,0.050)");
  mistBottom.addColorStop(0.55, "rgba(80,90,180,0.022)");
  mistBottom.addColorStop(1, "rgba(80,90,180,0)");
  g.fillStyle = mistBottom;
  g.fillRect(0, 0, w, h);
  const vig = g.createRadialGradient(w / 2, h / 2, Math.min(w, h) * 0.22, w / 2, h / 2, Math.max(w, h) * 0.78);
  vig.addColorStop(0, "rgba(0,0,0,0)");
  vig.addColorStop(0.62, "rgba(0,0,0,0.18)");
  vig.addColorStop(1, "rgba(0,0,0,0.56)");
  g.fillStyle = vig;
  g.fillRect(0, 0, w, h);
  bgCanvas = c;
}
function kindOk(n) { return activeKind === "all" || n.kind === activeKind; }
function tagOk(n) { return !activeTag || (n.tags && n.tags.includes(activeTag)); }
function neighborsOf(id) {
  const set = new Set([id]);
  for (const e of DATA.edges || []) {
    if (e.source === id) set.add(e.target);
    else if (e.target === id) set.add(e.source);
  }
  return set;
}
function nodeDim(n, selected, neighbors) {
  if (!kindOk(n)) return 0;
  let d = 1;
  if (activeTag && !tagOk(n)) d *= 0.16;
  if (selected && n.id !== selectedId && !neighbors.has(n.id)) d *= 0.16;
  return d;
}
function moveTip(ev) {
  const pad = 12;
  let x = ev.clientX + pad;
  let y = ev.clientY + pad;
  const r = tip.getBoundingClientRect();
  if (x + r.width > innerWidth - 8) x = ev.clientX - r.width - pad;
  if (y + r.height > innerHeight - 8) y = ev.clientY - r.height - pad;
  tip.style.left = x + "px";
  tip.style.top = y + "px";
}
function showTip(n, ev) {
  tip.textContent = n && n.soul ? SOUL_NAME + " · 记忆星图（点击看统计）" : n.label + "（" + layerName(n) + "）";
  tip.classList.add("show");
  moveTip(ev);
}
function hideTip() { tip.classList.remove("show"); }
function updatePositions() {
  const cx = cssW / 2, cy = cssH / 2;
  const fit = Math.min(cssW, cssH) / 1000 * 0.94;
  const scale = fit * view.zoom;
  const cosR = Math.cos(view.rotation);
  const sinR = Math.sin(view.rotation);
  for (const st of nodeStates) {
    let x, y;
    if (st.layer === "star") {
      const a = st.baseAngle + st.omega * time;
      x = 500 + Math.cos(a) * st.baseRadius;
      y = 500 + Math.sin(a) * st.baseRadius;
    } else if (st.layer === "planet") {
      const a = st.baseAngle + st.omega * time;
      x = 500 + Math.cos(a) * st.baseRadius;
      y = 500 + Math.sin(a) * st.baseRadius;
    } else {
      const phase = ((time / st.period + st.phaseOffset) % 1 + 1) % 1;
      st.phase = phase;
      st.alpha = Math.min(1, phase / 0.06) * Math.pow(1 - phase, 1.05) * 0.92;
      const a = st.baseAngle + st.omega * time;
      const rr = st.baseRadius + phase * st.drift;
      x = 500 + Math.cos(a) * rr;
      y = 500 + Math.sin(a) * rr;
    }
    st.x = x; st.y = y;
    const dx = x - 500, dy = y - 500;
    st.sx = cx + (dx * cosR - dy * sinR) * scale;
    st.sy = cy + (dx * sinR + dy * cosR) * scale;
    st.sr = st.r * scale;
  }
  return { cx, cy, scale, fit };
}
function drawSoul(scale) {
  if (!soulSprite) return;
  const breath = 0.5 + 0.5 * Math.sin(time * 0.38);
  const size = 112 + 8 * breath;
  ctx.save();
  ctx.globalCompositeOperation = "lighter";
  ctx.globalAlpha = 0.95;
  ctx.drawImage(soulSprite, 500 - size / 2, 500 - size / 2, size, size);
  // 暖白细环（#ffd7a8）：直径≈晕半径×0.9（即半径 0.45×晕半径），alpha 0.15–0.20，随潮汐呼吸
  const haloRadius = size / 2;
  ctx.globalCompositeOperation = "lighter";
  ctx.globalAlpha = 0.15 + 0.05 * breath;
  ctx.strokeStyle = "rgba(255,215,168,0.95)";
  ctx.lineWidth = 1.5 / scale;
  ctx.beginPath();
  ctx.arc(500, 500, haloRadius * 0.45 + 0.8 * breath, 0, TAU);
  ctx.stroke();
  ctx.globalCompositeOperation = "source-over";
  ctx.globalAlpha = 0.10 + 0.08 * breath;
  ctx.strokeStyle = "rgba(190,225,255,0.85)";
  ctx.lineWidth = 0.8 / scale;
  ctx.beginPath();
  ctx.arc(500, 500, 30 + 2.5 * breath, 0, TAU);
  ctx.stroke();
  ctx.restore();
}
function drawSoulLabel(cx, cy) {
  ctx.save();
  ctx.font = "600 12px system-ui, -apple-system, 'Noto Sans CJK SC', sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  const ly = cy + 20;
  ctx.lineJoin = "round";
  ctx.shadowColor = "rgba(0,0,0,0.9)";
  ctx.shadowBlur = 5;
  ctx.strokeStyle = "rgba(1,5,12,0.95)";
  ctx.lineWidth = 4;
  ctx.strokeText(SOUL_NAME, cx, ly);
  ctx.shadowBlur = 0;
  ctx.fillStyle = "rgba(232,243,255,0.92)";
  ctx.fillText(SOUL_NAME, cx, ly);
  ctx.restore();
}
function spawnMeteor() {
  const angle = 0.70 + meteorRng() * 0.10;
  const dist = Math.max(180, Math.min(cssW, cssH) * (0.55 + meteorRng() * 0.25));
  const x0 = cssW * (0.70 + meteorRng() * 0.34);
  const y0 = -Math.max(24, cssH * 0.04) + meteorRng() * cssH * 0.18;
  meteors.push({
    x0, y0,
    x1: x0 - Math.cos(angle) * dist,
    y1: y0 + Math.sin(angle) * dist,
    age: 0, life: 0.8,
    width: 1.3 + meteorRng() * 0.8,
    alpha: 0.72 + meteorRng() * 0.24
  });
}
function updateMeteors(dt) {
  meteorNextIn -= dt;
  if (meteorNextIn <= 0) {
    spawnMeteor();
    meteorNextIn = 25 + meteorRng() * 20;
  }
  for (let i = meteors.length - 1; i >= 0; i--) {
    meteors[i].age += dt;
    if (meteors[i].age >= meteors[i].life) meteors.splice(i, 1);
  }
}
function drawMeteors() {
  if (!meteors.length) return;
  ctx.save();
  ctx.setTransform(view.dpr, 0, 0, view.dpr, 0, 0);
  ctx.globalCompositeOperation = "lighter";
  for (const m of meteors) {
    const u = clamp(m.age / m.life, 0, 1);
    const env = Math.sin(Math.PI * u);
    if (env <= 0.001) continue;
    const vx = m.x1 - m.x0, vy = m.y1 - m.y0;
    const vl = Math.hypot(vx, vy) || 1;
    const hx = m.x0 + vx * u, hy = m.y0 + vy * u;
    const tail = Math.min(vl * 0.55, Math.max(90, Math.min(cssW, cssH) * 0.24));
    const tx = hx - vx / vl * tail, ty = hy - vy / vl * tail;
    const grad = ctx.createLinearGradient(hx, hy, tx, ty);
    grad.addColorStop(0, "rgba(240,247,255," + (0.95 * env * m.alpha).toFixed(3) + ")");
    grad.addColorStop(0.25, "rgba(185,220,255," + (0.50 * env * m.alpha).toFixed(3) + ")");
    grad.addColorStop(1, "rgba(130,175,255,0)");
    ctx.strokeStyle = grad;
    ctx.lineWidth = m.width;
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(hx, hy);
    ctx.lineTo(tx, ty);
    ctx.stroke();
    const glow = ctx.createRadialGradient(hx, hy, 0, hx, hy, 9);
    glow.addColorStop(0, "rgba(255,255,255," + (0.9 * env * m.alpha).toFixed(3) + ")");
    glow.addColorStop(0.35, "rgba(190,225,255," + (0.38 * env * m.alpha).toFixed(3) + ")");
    glow.addColorStop(1, "rgba(150,190,255,0)");
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(hx, hy, 9, 0, TAU);
    ctx.fill();
  }
  ctx.restore();
}
function draw() {
  const w = cssW, h = cssH;
  if (bgCanvas) {
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.drawImage(bgCanvas, 0, 0);
  } else {
    ctx.setTransform(view.dpr, 0, 0, view.dpr, 0, 0);
    ctx.fillStyle = "#07111f";
    ctx.fillRect(0, 0, w, h);
  }
  ctx.setTransform(view.dpr, 0, 0, view.dpr, 0, 0);
  const { cx, cy, scale } = updatePositions();
  const selected = selectedId ? byId.get(selectedId) : null;
  const neighbors = selected ? neighborsOf(selected.id) : null;
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(view.rotation);
  ctx.scale(scale, scale);
  ctx.translate(-500, -500);

  ctx.lineWidth = 0.35 / scale;
  ctx.strokeStyle = "rgba(140,180,225,0.015)";
  ctx.setLineDash([1.2 / scale, 10 / scale]);
  for (const rr of ringRadii) {
    ctx.beginPath();
    ctx.arc(500, 500, rr, 0, TAU);
    ctx.stroke();
  }

  for (const e of DATA.edges || []) {
    const a = byId.get(e.source);
    const b = byId.get(e.target);
    if (!a || !b || !kindOk(a) || !kindOk(b)) continue;
    const sa = stateById.get(e.source);
    const sb = stateById.get(e.target);
    if (!sa || !sb) continue;
    let incident = false;
    let op;
    if (selected) {
      incident = e.source === selectedId || e.target === selectedId;
      op = incident ? 0.95 : 0.06;
    } else if (activeTag) {
      op = (tagOk(a) && tagOk(b)) ? 0.75 : 0.05;
    } else {
      const len = Math.hypot(sa.x - sb.x, sa.y - sb.y);
      const farR = Math.max(Math.hypot(sa.x - 500, sa.y - 500), Math.hypot(sb.x - 500, sb.y - 500));
      const longDim = len > 240 ? Math.max(0.18, 1 - ((len - 240) / 260) * 0.65) : 1;
      const outerDim = farR > 330 ? 0.55 : 1;
      op = 0.45 * longDim * outerDim;
    }
    if (op <= 0.001) continue;
    ctx.globalAlpha = op;
    ctx.strokeStyle = edgeColor[e.type] || "#88aacc";
    ctx.lineWidth = (incident ? 1.4 : 0.9) / scale;
    ctx.setLineDash((edgeDash[e.type] || []).map(v => v / scale));
    ctx.beginPath();
    ctx.moveTo(sa.x, sa.y);
    ctx.lineTo(sb.x, sb.y);
    ctx.stroke();
    const light = edgeLightByEdge.get(e);
    const lightSprite = light && edgeLightSprites[e.type];
    if (light && lightSprite) {
      const local = ((time + light.phase) % light.period + light.period) % light.period;
      if (local < light.travel) {
        const u = local / light.travel;
        const env = Math.sin(Math.PI * u);
        const lightOp = Math.min(1, op * 1.8) * env;
        if (lightOp > 0.002) {
          const vx = sb.x - sa.x, vy = sb.y - sa.y;
          ctx.globalCompositeOperation = "lighter";
          for (let k = 2; k >= 0; k--) {
            const tu = u - k * 0.035;
            if (tu <= 0) continue;
            const size = k === 0 ? 15 : (k === 1 ? 11 : 8);
            ctx.globalAlpha = lightOp * (k === 0 ? 0.95 : (k === 1 ? 0.34 : 0.15));
            ctx.drawImage(lightSprite, sa.x + vx * tu - size / 2, sa.y + vy * tu - size / 2, size, size);
          }
          ctx.globalCompositeOperation = "source-over";
        }
      }
    }
  }
  ctx.setLineDash([]);

  for (const st of nodeStates) {
    const n = st.n;
    if (!kindOk(n)) continue;
    const dim = nodeDim(n, selected, neighbors || new Set());
    if (dim <= 0.001) continue;
    const x = st.x, y = st.y;
    const color = st.color;
    if (st.layer === "star") {
      const pulse = 0.5 + 0.5 * Math.sin(time * st.breathSpeed + st.breathPhase);
      const spriteSet = starSprites[color] || starSprites["#c9d8ff"];
      const spriteMeta = spriteSet && spriteSet[st.tier];
      if (spriteMeta && spriteMeta.canvas) {
        const size = (st.r * spriteMeta.coreScale / spriteMeta.coreRatio) * (1 + 0.12 * (pulse - 0.5));
        const tierAlpha = st.tier === "hero" ? 1 : (st.tier === "mid" ? 0.86 : 0.78);
        ctx.globalCompositeOperation = "lighter";
        ctx.globalAlpha = dim * (0.82 + 0.18 * pulse) * tierAlpha;
        ctx.drawImage(spriteMeta.canvas, x - size / 2, y - size / 2, size, size);
        ctx.globalCompositeOperation = "source-over";
        if ((Number(n.weight) || 0) >= 3.5) {
          const raySprite = raySprites[color];
          if (raySprite) {
            const rayPulse = 0.5 + 0.5 * Math.sin(time * 0.95 + (st.breathPhase || 0) * 1.7);
            const raySize = st.r * (st.pinned ? 10.5 : 8.5) * (1 + 0.08 * (rayPulse - 0.5));
            ctx.globalCompositeOperation = "lighter";
            ctx.globalAlpha = dim * (0.32 + 0.48 * rayPulse);
            ctx.drawImage(raySprite, x - raySize / 2, y - raySize / 2, raySize, raySize);
            ctx.globalCompositeOperation = "source-over";
          }
        }
        if (st.tier === "hero" && st.pinned) {
          ctx.globalAlpha = dim * 0.55;
          ctx.strokeStyle = "rgba(255,255,255,0.75)";
          ctx.lineWidth = 0.7 / scale;
          ctx.beginPath();
          ctx.arc(x, y, st.r + 2.0, 0, TAU);
          ctx.stroke();
        }
      } else {
        ctx.globalAlpha = dim * 0.9;
        ctx.fillStyle = color;
        ctx.beginPath();
        ctx.arc(x, y, st.r, 0, TAU);
        ctx.fill();
      }
    } else if (st.layer === "planet") {
      ctx.globalAlpha = dim * (0.36 + 0.56 * (Number(n.brightness) || 0.5));
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.arc(x, y, st.r, 0, TAU);
      ctx.fill();
    } else {
      const alpha = st.alpha * dim;
      if (alpha <= 0.008) continue;
      ctx.globalAlpha = alpha * 0.16;
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.arc(x, y, st.r * 2.8, 0, TAU);
      ctx.fill();
      ctx.globalAlpha = alpha;
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.arc(x, y, st.r, 0, TAU);
      ctx.fill();
      if (n.dead) {
        ctx.globalAlpha = alpha * 0.95;
        ctx.strokeStyle = color;
        ctx.lineWidth = 0.9 / scale;
        ctx.setLineDash([1.5 / scale, 2 / scale]);
        ctx.stroke();
        ctx.setLineDash([]);
      }
    }
    if (n.id === selectedId || n.id === hoverId) {
      ctx.globalAlpha = n.id === selectedId ? 1 : 0.8;
      ctx.strokeStyle = "#ffffff";
      ctx.lineWidth = (n.id === selectedId ? 1.3 : 0.9) / scale;
      ctx.beginPath();
      ctx.arc(x, y, st.r + 2.4, 0, TAU);
      ctx.stroke();
    }
  }
  drawSoul(scale);
  ctx.globalAlpha = 1;
  ctx.restore();
  drawMeteors();
  drawSoulLabel(cx, cy);
}
function hitTest(clientX, clientY) {
  const soulHit = Math.max(16, 24 * (Math.min(cssW, cssH) / 1000 * 0.94 * view.zoom));
  if (Math.hypot(clientX - cssW / 2, clientY - cssH / 2) <= soulHit) {
    return { id: SOUL_ID, label: SOUL_NAME, soul: true };
  }
  let best = null;
  let bestD = Infinity;
  for (const st of nodeStates) {
    if (!kindOk(st.n)) continue;
    const d = Math.hypot(clientX - st.sx, clientY - st.sy);
    const hit = Math.max(12, st.sr + 6);
    if (d <= hit && d < bestD) { best = st; bestD = d; }
  }
  return best ? best.n : null;
}
function renderDetail(n) {
  detail.innerHTML = "";
  const close = document.createElement("button");
  close.className = "close";
  close.type = "button";
  close.textContent = "×";
  close.setAttribute("aria-label", "关闭");
  close.addEventListener("click", (ev) => { ev.stopPropagation(); selectNode(null); });
  detail.appendChild(close);
  addLine(detail, "detail-title", n.label);
  addLine(detail, "detail-meta", n.kind + " · " + layerName(n) + " · " + n.source + " · weight " + Number(n.weight).toFixed(3) + (n.dead ? " · 已过时/死卡" : (n.closed ? " · 已闭合" : "")));
  addLine(detail, "detail-meta", "last_hit: " + (n.last_hit ? new Date(n.last_hit).toISOString().slice(0, 16).replace("T", " ") + " UTC" : "无") + " · 度数 " + n.degree);
  if (n.tags && n.tags.length) addLine(detail, "detail-tags", "tags: " + n.tags.join(" · "));
  if (n.quote) addLine(detail, "detail-quote", "原话：" + n.quote);
  else if (n.excerpt) addLine(detail, "detail-quote", "正文：" + n.excerpt);
  const rel = (DATA.edges || []).filter(e => e.source === n.id || e.target === n.id);
  if (rel.length) {
    addLine(detail, "detail-meta", "真实边（" + rel.length + "）：");
    for (const e of rel) {
      const other = e.source === n.id ? byId.get(e.target) : byId.get(e.source);
      addLine(detail, "detail-edge", e.type + " · " + (other ? other.label : "?") + " — " + e.evidence.text);
    }
  } else {
    addLine(detail, "detail-meta", "无边卡（星尘）：只有标签/元数据，不画假边。");
  }
}
function renderSoulStats() {
  detail.innerHTML = "";
  const close = document.createElement("button");
  close.className = "close";
  close.type = "button";
  close.textContent = "×";
  close.setAttribute("aria-label", "关闭");
  close.addEventListener("click", (ev) => { ev.stopPropagation(); selectNode(null); });
  detail.appendChild(close);
  addLine(detail, "detail-title", SOUL_NAME + " · 记忆星图");
  const stats = DATA.stats || {};
  const counts = { star: 0, planet: 0, fade: 0 };
  for (const n of DATA.nodes || []) counts[layerOf(n)]++;
  addLine(detail, "detail-meta", "卡片 " + (stats.cards || 0) + " · 真边 " + (stats.edges || 0) + " · 无真边 " + (stats.noEdge || 0));
  addLine(detail, "detail-meta", "恒星 " + counts.star + " / 行星 " + counts.planet + " / 快淡忘 " + counts.fade + (stats.dead != null ? " · 死卡 " + stats.dead : ""));
  const today = stats.todayRecall != null ? stats.todayRecall : (stats.recallsToday != null ? stats.recallsToday : null);
  if (today != null) addLine(detail, "detail-meta", "今天记起 " + today + " 次");
  else addLine(detail, "detail-meta", "今天记起次数：数据未带");
  if (DATA.generatedAt) addLine(detail, "detail-meta", "生成时间 " + String(DATA.generatedAt).replace("T", " ").slice(0, 19) + " UTC");
}
function addLine(parent, cls, text) {
  const div = document.createElement("div");
  div.className = cls;
  div.textContent = text;
  parent.appendChild(div);
  return div;
}
function selectNode(id) {
  if (id === SOUL_ID) {
    selectedId = null;
    renderSoulStats();
    detail.classList.add("show");
    ensureDraw();
    return;
  }
  selectedId = id;
  if (!id) { detail.classList.remove("show"); ensureDraw(); return; }
  const n = byId.get(id);
  if (!n) { selectedId = null; detail.classList.remove("show"); ensureDraw(); return; }
  renderDetail(n);
  detail.classList.add("show");
  ensureDraw();
}
function stopLoop() {
  if (rafId !== null) { cancelAnimationFrame(rafId); rafId = null; }
}
function update(dt) {
  time += dt;
  updateMeteors(dt);
  if (pointers.size === 0 && Math.abs(angularVel) > 0.00001) {
    view.rotation += angularVel * dt;
    angularVel *= Math.pow(0.92, dt * 60);
    if (Math.abs(angularVel) < 0.00002) angularVel = 0;
  }
  view.rotation = ((view.rotation + Math.PI) % TAU + TAU) % TAU - Math.PI;
}
function loop(ts) {
  rafId = null;
  if (pausedByUser || document.hidden) return;
  if (lastTs === null) lastTs = ts;
  const dt = Math.min(0.05, Math.max(0, (ts - lastTs) / 1000));
  lastTs = ts;
  update(dt);
  draw();
  rafId = requestAnimationFrame(loop);
}
function startLoop() {
  if (pausedByUser || document.hidden || rafId !== null) return;
  lastTs = null;
  rafId = requestAnimationFrame(loop);
}
function ensureDraw() {
  if (pausedByUser || document.hidden) { draw(); return; }
  if (rafId === null) startLoop();
}
function onResize() {
  resizeCanvas();
  ensureDraw();
}

canvas.addEventListener("pointerdown", (ev) => {
  ev.preventDefault();
  canvas.setPointerCapture && canvas.setPointerCapture(ev.pointerId);
  pointers.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
  hideTip();
  if (pointers.size === 1) {
    const p = pointers.get(ev.pointerId);
    lastAngle = Math.atan2(p.y - innerHeight / 2, p.x - innerWidth / 2);
    lastMoveTime = performance.now();
    angularVel = 0;
    movedSinceDown = false;
    downX = ev.clientX;
    downY = ev.clientY;
    canvas.classList.add("dragging");
  } else if (pointers.size === 2) {
    const ps = [...pointers.values()];
    pinchStartDist = Math.max(1, Math.hypot(ps[0].x - ps[1].x, ps[0].y - ps[1].y));
    pinchStartZoom = view.zoom;
    movedSinceDown = true;
    angularVel = 0;
  }
});
canvas.addEventListener("pointermove", (ev) => {
  const p = pointers.get(ev.pointerId);
  if (!p) {
    const n = hitTest(ev.clientX, ev.clientY);
    const nextHover = n ? n.id : null;
    if (nextHover !== hoverId) { hoverId = nextHover; ensureDraw(); }
    if (n) showTip(n, ev); else hideTip();
    return;
  }
  p.x = ev.clientX;
  p.y = ev.clientY;
  if (Math.hypot(ev.clientX - downX, ev.clientY - downY) > 5) movedSinceDown = true;
  if (pointers.size === 1) {
    const angle = Math.atan2(p.y - innerHeight / 2, p.x - innerWidth / 2);
    const now = performance.now();
    const dt = Math.max(1, now - lastMoveTime) / 1000;
    let delta = angle - lastAngle;
    while (delta > Math.PI) delta -= TAU;
    while (delta < -Math.PI) delta += TAU;
    if (lastAngle !== null) {
      view.rotation += delta;
      angularVel = clamp(angularVel * 0.65 + (delta / dt) * 0.35, -MAX_ANGULAR_VEL, MAX_ANGULAR_VEL);
    }
    lastAngle = angle;
    lastMoveTime = now;
    ensureDraw();
  } else if (pointers.size === 2) {
    const ps = [...pointers.values()];
    const dist = Math.max(1, Math.hypot(ps[0].x - ps[1].x, ps[0].y - ps[1].y));
    view.zoom = clamp(pinchStartZoom * dist / pinchStartDist, MIN_ZOOM, MAX_ZOOM);
    movedSinceDown = true;
    ensureDraw();
  }
});
function endPointer(ev) {
  if (!pointers.has(ev.pointerId)) return;
  pointers.delete(ev.pointerId);
  if (canvas.hasPointerCapture && canvas.hasPointerCapture(ev.pointerId)) {
    try { canvas.releasePointerCapture(ev.pointerId); } catch (e) {}
  }
  if (pointers.size === 0) {
    canvas.classList.remove("dragging");
    if (!movedSinceDown) {
      const n = hitTest(ev.clientX, ev.clientY);
      selectNode(n ? n.id : null);
    }
    lastAngle = null;
    ensureDraw();
  } else if (pointers.size === 1) {
    const p = [...pointers.values()][0];
    lastAngle = Math.atan2(p.y - innerHeight / 2, p.x - innerWidth / 2);
    lastMoveTime = performance.now();
    angularVel = 0;
    movedSinceDown = true;
  }
}
canvas.addEventListener("pointerup", endPointer);
canvas.addEventListener("pointercancel", endPointer);
canvas.addEventListener("pointerleave", () => {
  if (pointers.size === 0) {
    hoverId = null;
    hideTip();
    ensureDraw();
  }
});
canvas.addEventListener("wheel", (ev) => {
  ev.preventDefault();
  const factor = Math.exp(-ev.deltaY * 0.0012);
  view.zoom = clamp(view.zoom * factor, MIN_ZOOM, MAX_ZOOM);
  ensureDraw();
}, { passive: false });
document.addEventListener("visibilitychange", () => {
  if (document.hidden) stopLoop();
  else if (!pausedByUser) { startLoop(); draw(); }
});
window.addEventListener("resize", onResize);

const playBtn = document.getElementById("togglePlay");
function syncPlayButton() {
  playBtn.textContent = pausedByUser ? "继续" : "暂停";
  playBtn.setAttribute("aria-pressed", String(pausedByUser));
}
playBtn.addEventListener("click", () => {
  pausedByUser = !pausedByUser;
  syncPlayButton();
  if (pausedByUser) { stopLoop(); draw(); }
  else startLoop();
});
syncPlayButton();
if (reduceMotionMQ && typeof reduceMotionMQ.addEventListener === "function") {
  reduceMotionMQ.addEventListener("change", () => {
    if (reduceMotionMQ.matches) {
      pausedByUser = true;
      syncPlayButton();
      stopLoop();
      draw();
    }
  });
}
const resetBtn = document.getElementById("resetView");
resetBtn.addEventListener("click", () => {
  view.rotation = 0;
  view.zoom = 1;
  angularVel = 0;
  hoverId = null;
  hideTip();
  ensureDraw();
});

const kindBar = document.getElementById("kindFilter");
function syncKindButtons() {
  for (const b of kindBar.querySelectorAll("button")) b.classList.toggle("active", (b.dataset.kind || "all") === activeKind);
}
function makeKindButton(label, kind, color) {
  const btn = document.createElement("button");
  btn.type = "button";
  btn.textContent = label;
  btn.dataset.kind = kind || "all";
  if (color) btn.style.borderColor = color;
  btn.addEventListener("click", () => { activeKind = kind || "all"; syncKindButtons(); ensureDraw(); });
  kindBar.appendChild(btn);
}
makeKindButton("全部", "all", "");
(DATA.kinds || []).forEach(k => makeKindButton(k.name + " " + k.count, k.name, k.color));
syncKindButtons();

const tagSelect = document.getElementById("tagFilter");
const tagCounts = new Map();
for (const n of DATA.nodes || []) for (const t of (n.tags || [])) tagCounts.set(t, (tagCounts.get(t) || 0) + 1);
const optAll = document.createElement("option");
optAll.value = "";
optAll.textContent = "全部标签";
tagSelect.appendChild(optAll);
[...tagCounts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).forEach(([t, c]) => {
  const o = document.createElement("option");
  o.value = t;
  o.textContent = t + " (" + c + ")";
  tagSelect.appendChild(o);
});
tagSelect.addEventListener("change", () => { activeTag = tagSelect.value; ensureDraw(); });

buildLayout();
buildStarSprites();
buildEdgeLights();
resizeCanvas();
draw();
startLoop();
</script>
</body>
</html>
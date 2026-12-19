#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const argv = process.argv.slice(2);
function opt(name, fallback) {
  const i = argv.indexOf(name);
  return i >= 0 && argv[i + 1] !== undefined ? argv[i + 1] : fallback;
}
const dshRoot = process.env.DSH_HOME || path.join(os.homedir(), ".dsh");
const defaultNotes = path.join(dshRoot, "huixiang", "notes");
const legacyNotes = path.join(dshRoot, "cyber-hippocampus", "notes");
const dataDir = path.resolve(opt("--data-dir", !fs.existsSync(defaultNotes) && fs.existsSync(legacyNotes) ? legacyNotes : defaultNotes));
const defaultOutDir = process.env.HC_STARMAP_OUT_DIR || (fs.existsSync("/sdcard/Download/DSH-Go") ? "/sdcard/Download/DSH-Go/starmap" : path.join(dshRoot, "huixiang", "starmap"));
const outDir = path.resolve(opt("--out-dir", defaultOutDir));
const seed = Number(opt("--seed", "20261219")) >>> 0;
function defaultSoulName() {
  try {
    const cfg = JSON.parse(fs.readFileSync(path.join(dshRoot, "starmap.json"), "utf8"));
    const n = cfg && typeof cfg.soulName === "string" ? cfg.soulName.trim() : "";
    if (n) return n;
  } catch {}
  return "回响";
}
const soulName = String(opt("--soul-name", defaultSoulName())).trim() || "回响";
const now = Date.now();

function safeCut(text, n) {
  const s = String(text ?? "");
  const k = Math.max(0, Math.trunc(Number(n) || 0));
  if (k <= 0) return "";
  if (k >= s.length) return s;
  const code = s.charCodeAt(k - 1);
  return s.slice(0, code >= 0xd800 && code <= 0xdbff ? k - 1 : k);
}

function expiryMs(validUntil) {
  const s = String(validUntil || "").trim();
  if (!s) return 0;
  const day = s.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (day) {
    const d = new Date(Number(day[1]), Number(day[2]) - 1, Number(day[3]), 23, 59, 59, 999);
    const rolled = d.getFullYear() !== Number(day[1]) || d.getMonth() !== Number(day[2]) - 1 || d.getDate() !== Number(day[3]);
    if (rolled) return 0;
    return Number.isFinite(d.getTime()) ? d.getTime() : 0;
  }
  const t = Date.parse(s);
  return Number.isFinite(t) ? t : 0;
}

const KIND_COLORS = {
  knowledge: "#9bd8ff",
  experience: "#c6a9ff",
  insight: "#6fe3c2",
  commitment: "#ffd08a"
};
const KIND_ORDER = ["knowledge", "experience", "insight", "commitment"];
const CLOSED_STATUS = new Set(["done", "cancelled", "rescheduled", "partial"]);

function mulberry32(a) {
  return function () {
    a |= 0;
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function splitList(s) {
  const txt = String(s ?? "");
  const out = [];
  let cur = "";
  const esc = new Set([",", "\"", "\'", "\\"]);
  for (let i = 0; i < txt.length; i++) {
    const ch = txt[i];
    if (ch === "\\" && esc.has(txt[i + 1])) { cur += txt[++i]; continue; }
    if (ch === ",") { out.push(cur.trim()); cur = ""; continue; }
    cur += ch;
  }
  out.push(cur.trim());
  return out.filter(Boolean);
}

const boolField = (v) => v === true || String(v).trim().toLowerCase() === "true" || String(v).trim() === "1";

function parseCard(id, raw, mtimeMs) {
  raw = String(raw).replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  const m = raw.match(/^---\n([\s\S]*?)\n---\n?([\s\S]*)$/);
  const meta = {};
  if (m) {
    for (const line of m[1].split("\n")) {
      const i = line.indexOf(":");
      if (i < 0) continue;
      meta[line.slice(0, i).trim()] = line.slice(i + 1).trim().replace(/^["']|["']$/g, "");
    }
  }
  const body = (m ? m[2] : raw).trim();
  const list = (key) => (meta[key] ? splitList(meta[key]) : []);
  const tags = meta.tags ? splitList(meta.tags) : [];
  const links = list("links");
  const sourceIds = list("sourceIds");
  const supersedes = list("supersedes");
  const superseded_by = list("superseded_by");
  const weightRaw = meta.weight;
  const weight = (weightRaw === undefined || weightRaw === "" || !Number.isFinite(Number(weightRaw))) ? 1 : Number(weightRaw);
  const created = Date.parse(meta.created || "") || 0;
  const rawLastHit = meta.last_hit;
  const lastHitNum = rawLastHit !== undefined && rawLastHit !== "" ? Number(rawLastHit) : NaN;
  const lastHit = Number.isFinite(lastHitNum) ? lastHitNum : (Date.parse(rawLastHit || "") || created || Number(mtimeMs) || 0);
  const validUntilMs = expiryMs(meta.valid_until || "");
  const deadReasons = [];
  if (superseded_by.length) deadReasons.push("superseded");
  if (validUntilMs > 0 && validUntilMs < now) deadReasons.push("expired");
  const dead = deadReasons.length > 0;
  const closed = CLOSED_STATUS.has(String(meta.status || "").trim().toLowerCase());
  const ageDays = lastHit ? Math.max(0, (now - lastHit) / 86400000) : null;
  const recency = ageDays === null ? 0 : 1 / (1 + ageDays / 30);
  const brightness = dead ? 0.24 : Math.max(0.32, Math.min(1, 0.32 + 0.68 * recency));
  const excerpt = safeCut(body.replace(/\s+/g, " ").trim(), 140);
  const shortId = id.replace(/^m-/, "");
  const title = meta.title || id;
  return {
    id, shortId, title, label: shortId + " · " + title,
    kind: meta.kind || "experience",
    source: meta.source || "self",
    weight,
    tags, links, sourceIds, supersedes, superseded_by,
    quote: meta.quote || "",
    excerpt: excerpt.length >= 140 ? excerpt + "…" : excerpt,
    created, last_hit: lastHit, last_write: Date.parse(meta.last_write || "") || 0,
    valid_until: meta.valid_until || "",
    status: meta.status || "",
    pinned: boolField(meta.pinned),
    conflict: boolField(meta.conflict),
    dead, deadReasons, closed,
    ageDays: ageDays === null ? null : Number(ageDays.toFixed(1)),
    recency: Number(recency.toFixed(3)),
    brightness: Number(brightness.toFixed(3)),
    r: Number(Math.max(2, Math.min(11, 2.2 + 2.4 * Math.sqrt(Math.max(0, weight)))).toFixed(2)),
    degree: 0, hasEdges: false, x: 0, y: 0
  };
}

if (!fs.existsSync(dataDir)) {
  console.error("data dir not found: " + dataDir);
  process.exit(1);
}
const files = fs.readdirSync(dataDir).filter((f) => f.endsWith(".md")).sort();
if (!files.length) {
  console.error("no cards in: " + dataDir);
  process.exit(1);
}
const nodes = files.map((f) => {
  const full = path.join(dataDir, f);
  const raw = fs.readFileSync(full, "utf8");
  const st = fs.statSync(full);
  return parseCard(f.slice(0, -3), raw, st.mtimeMs);
});
const byId = new Map(nodes.map((n) => [n.id, n]));
const edges = [];
const edgeSeen = new Set();
const dangling = [];
const selfLoops = [];
const rawEdgeCounts = { links: 0, sourceIds: 0, supersedes: 0, superseded_by: 0 };
let rawEdgeCount = 0;

function addEdge({ from, to, type, field, value, fieldCard, fieldTarget }) {
  rawEdgeCount++;
  if (from === to) { selfLoops.push({ from, to, type, field, value }); return; }
  const ec = fieldCard || byId.get(from);
  const et = fieldTarget || byId.get(to);
  const fromNode = byId.get(from);
  const toNode = byId.get(to);
  if (!fromNode || !toNode || !ec || !et) {
    dangling.push({ from, to, type, field, value });
    return;
  }
  const key = from + "->" + to + ":" + type;
  if (edgeSeen.has(key)) return;
  edgeSeen.add(key);
  const quote = ec.quote || "";
  const directionNote = field === "superseded_by" ? "（新卡接替旧卡；字段记在旧卡 " + ec.shortId + "）" : "";
  const text = "依据：" + ec.shortId + "「" + ec.title + "」的 " + field + " 指向 " + et.shortId + "「" + et.title + "」" + directionNote + (quote ? "；原话：" + quote : "；卡面字段，无 quote");
  edges.push({
    source: from, target: to, type, field,
    evidence: {
      text, field, value,
      fromId: fromNode.id, fromShort: fromNode.shortId, fromTitle: fromNode.title,
      toId: toNode.id, toShort: toNode.shortId, toTitle: toNode.title,
      fieldOwnerId: ec.id, fieldOwnerShort: ec.shortId, fieldOwnerTitle: ec.title,
      fieldTargetId: et.id, fieldTargetShort: et.shortId, fieldTargetTitle: et.title,
      quote
    }
  });
  fromNode.degree += 1;
  toNode.degree += 1;
  fromNode.hasEdges = true;
  toNode.hasEdges = true;
}

for (const c of nodes) {
  for (const target of c.links) {
    rawEdgeCounts.links++;
    const bothConflict = c.conflict && byId.get(target) && byId.get(target).conflict === true;
    addEdge({ from: c.id, to: target, type: bothConflict ? "conflict" : "links", field: "links", value: target });
  }
  for (const target of c.sourceIds) {
    rawEdgeCounts.sourceIds++;
    addEdge({ from: c.id, to: target, type: "sourceIds", field: "sourceIds", value: target });
  }
  for (const target of c.supersedes) {
    rawEdgeCounts.supersedes++;
    addEdge({ from: c.id, to: target, type: "supersedes", field: "supersedes", value: target });
  }
  for (const target of c.superseded_by) {
    rawEdgeCounts.superseded_by++;
    addEdge({ from: target, to: c.id, type: "supersedes", field: "superseded_by", value: target, fieldCard: c, fieldTarget: byId.get(target) });
  }
}

const edgeTypes = {};
for (const e of edges) edgeTypes[e.type] = (edgeTypes[e.type] || 0) + 1;
const kindCounts = {};
for (const n of nodes) kindCounts[n.kind] = (kindCounts[n.kind] || 0) + 1;
const kindNames = [...KIND_ORDER.filter((k) => kindCounts[k]), ...Object.keys(kindCounts).filter((k) => !KIND_ORDER.includes(k)).sort()];
const kindList = kindNames.map((k) => ({ name: k, color: KIND_COLORS[k] || "#c9d8ff", count: kindCounts[k] }));
const noEdge = nodes.filter((n) => !n.hasEdges).length;
const stats = { cards: nodes.length, edges: edges.length, rawEdgeCount, rawEdgeCounts, danglingEdges: dangling.length, selfLoopEdges: selfLoops.length, noEdge, dead: nodes.filter((n) => n.dead).length, closed: nodes.filter((n) => n.closed).length, edgeTypes, kinds: kindCounts, seed };

const rng = mulberry32(seed);
const edgeNodes = nodes.filter((n) => n.hasEdges);
const noEdgeNodes = nodes.filter((n) => !n.hasEdges);
for (const n of edgeNodes) {
  const a = rng() * Math.PI * 2;
  const rad = 50 + rng() * 260;
  n.x = 500 + Math.cos(a) * rad;
  n.y = 500 + Math.sin(a) * rad;
}
for (const n of noEdgeNodes) {
  const a = rng() * Math.PI * 2;
  const roll = rng();
  const rad = roll < 0.15 ? 330 + rng() * 60 : 370 + Math.pow(rng(), 0.7) * 120;
  n.x = 500 + Math.cos(a) * rad;
  n.y = 500 + Math.sin(a) * rad;
}
const edgeNodeSet = new Set(edgeNodes.map((n) => n.id));
const centralEdges = edges.filter((e) => edgeNodeSet.has(e.source) && edgeNodeSet.has(e.target));
const disp = new Map();
for (let iter = 0; iter < 260; iter++) {
  for (const n of edgeNodes) disp.set(n.id, { x: 0, y: 0 });
  for (let i = 0; i < edgeNodes.length; i++) {
    for (let j = i + 1; j < edgeNodes.length; j++) {
      const a = edgeNodes[i];
      const b = edgeNodes[j];
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      let dist = Math.hypot(dx, dy);
      if (dist < 1) dist = 1;
      const f = Math.min(6, 1800 / (dist * dist));
      const ux = dx / dist;
      const uy = dy / dist;
      const da = disp.get(a.id);
      const db = disp.get(b.id);
      da.x -= ux * f;
      da.y -= uy * f;
      db.x += ux * f;
      db.y += uy * f;
    }
  }
  for (const e of centralEdges) {
    const a = byId.get(e.source);
    const b = byId.get(e.target);
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    let dist = Math.hypot(dx, dy);
    if (dist < 0.1) dist = 0.1;
    const f = Math.max(-6, Math.min(6, (dist - 55) * 0.004));
    const ux = dx / dist;
    const uy = dy / dist;
    const da = disp.get(a.id);
    const db = disp.get(b.id);
    da.x += ux * f;
    da.y += uy * f;
    db.x -= ux * f;
    db.y -= uy * f;
  }
  for (const n of edgeNodes) {
    const d = disp.get(n.id);
    d.x += (500 - n.x) * 0.0015;
    d.y += (500 - n.y) * 0.0015;
    n.x += Math.max(-6, Math.min(6, d.x));
    n.y += Math.max(-6, Math.min(6, d.y));
    const dx = n.x - 500;
    const dy = n.y - 500;
    const dist = Math.hypot(dx, dy);
    if (dist > 335) { n.x = 500 + (dx / dist) * 335; n.y = 500 + (dy / dist) * 335; }
  }
}
for (const n of nodes) {
  n.x = Number(Math.max(12, Math.min(988, n.x)).toFixed(1));
  n.y = Number(Math.max(12, Math.min(988, n.y)).toFixed(1));
}

const data = {
  version: 1,
  title: "回响 · 记忆星图",
  soulName,
  generatedAt: new Date(now).toISOString(),
  sourceDir: dataDir,
  note: "只读导出；节点来自全部卡片，边只来自 frontmatter 真字段 links/sourceIds/supersedes/superseded_by/conflict；tags 只做筛选，不画共现边；无边卡按固定种子撒在外圈。",
  seed,
  stats,
  kinds: kindList,
  nodes,
  edges
};

fs.mkdirSync(outDir, { recursive: true });
const dataPath = path.join(outDir, "data.json");
const htmlPath = path.join(outDir, "starmap.html");
fs.writeFileSync(dataPath, JSON.stringify(data, null, 2));
const template = fs.readFileSync(path.join(__dirname, "hc-starmap.html.tpl"), "utf8");
const safeJson = JSON.stringify(data).replace(/</g, "\\u003c").replace(/>/g, "\\u003e").replace(/&/g, "\\u0026").replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029");
fs.writeFileSync(htmlPath, template.replace("__STARMAP_DATA__", () => safeJson));
console.log(JSON.stringify({ outDir, dataPath, htmlPath, cards: nodes.length, edges: edges.length, rawEdges: rawEdgeCount, rawEdgeCounts, dangling: dangling.length, noEdge, edgeTypes, kinds: kindCounts, dataJsonBytes: fs.statSync(dataPath).size, htmlBytes: fs.statSync(htmlPath).size }, null, 2));
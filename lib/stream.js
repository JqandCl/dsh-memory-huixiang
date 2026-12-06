// 原话流水：一句一句落盘，只增不改。
// 摘要会骗人，原话不会 —— 记不清当时怎么说的，就来这里按行号回查（借 dsh-hippocampus 0.2.40 的思路）。
import { appendFileSync, closeSync, openSync, readFileSync, readSync, statSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { join } from 'node:path'
import { tokenize, truncate, tokenWeight, containsToken } from './recall.js'
import { withLock } from './lock.js'

export const STREAM_FILE = 'stream.jsonl'
const COUNT_FILE = 'stream.count'
const MAX_CHARS = 4000 // 单条上限：整段视频转写那种不塞，只留开头

// 里屋隔离（2026-11-29 主人定）：private.json 里列的目录 / 会话，原话一律不落盘。
// 背景：私聊窗（cwd=/sdcard/下载）说过的话不该进 stream.jsonl / causal.md / handover。
// 只按 cwd 管未来：历史上两个会话在 n 7643-8023 段交叉互记，那段靠人工抹，别指望这条判据回溯。
const PRIVATE_FILE = 'private.json'
let privateCfg = { dir: '', at: 0, data: null }

function readPrivateConfig(store) {
  const now = Date.now()
  if (privateCfg.dir === store.dir && now - privateCfg.at < 10000) return privateCfg.data
  let data = null
  try {
    const raw = JSON.parse(readFileSync(join(store.dir, PRIVATE_FILE), 'utf8'))
    const norm = (list) => (Array.isArray(list) ? list.map((s) => String(s || '').replace(/\/+$/, '')).filter(Boolean) : [])
    data = { workdirs: norm(raw && raw.workdirs), sids: norm(raw && raw.sids) }
  } catch {
    data = null // 文件不在 / 不是合法 JSON => 不过滤，绝不能因为配置坏了把正经记录堵死
  }
  privateCfg = { dir: store.dir, at: now, data }
  return data
}

// 这个会话是不是「里屋」：cwd 命中 workdirs（含子目录），或 sid 命中 sids（前缀）。
export function isPrivateSession(session, store) {
  if (!session || !store || !store.dir) return false
  const cfg = readPrivateConfig(store)
  if (!cfg) return false
  const cwd = String((session.header && session.header.cwd) || session.cwd || session.workspaceDir || '').replace(/\/+$/, '')
  if (cwd) {
    for (const dir of cfg.workdirs) {
      if (cwd === dir || cwd.startsWith(dir + '/')) return true
    }
  }
  const sid = String(session.id || (session.header && session.header.id) || '')
  if (sid) {
    for (const s of cfg.sids) {
      if (sid === s || sid.startsWith(s)) return true
    }
  }
  return false
}

const pathOf = (store) => join(store.dir, STREAM_FILE)
const countPathOf = (store) => join(store.dir, COUNT_FILE)

const TAIL_BYTES = 65536

function nextNo(store) {
  // 原来先写计数文件再 append：两步之间被杀 → 计数虚高、行号跳号；计数文件被截断 → 归零重号。
  // 之后改成「整读全文件数行数」：每落一句 O(n)，几千行后每条消息要读几百 KB，平方级增长（2026-11-21 B11）。
  // 现在只看尾部 64KB：最后一行里记着 n，+1 就是新行号；读不出来再退回整读兜底。
  try {
    const path = pathOf(store)
    const size = statSync(path).size
    if (size === 0) return 1
    const len = Math.min(size, TAIL_BYTES)
    const buf = Buffer.alloc(len)
    const fd = openSync(path, 'r')
    try {
      readSync(fd, buf, 0, len, size - len)
    } finally {
      closeSync(fd)
    }
    const last = buf.toString('utf8').split('\n').filter(Boolean).pop()
    const n = Number(JSON.parse(last).n)
    if (Number.isSafeInteger(n) && n > 0) return n + 1
  } catch { /* 尾部不可用就退回整读 */ }
  try {
    const all = readFileSync(pathOf(store), 'utf8')
    return all ? all.split('\n').filter(Boolean).length + 1 : 1
  } catch {
    return 1
  }
}

/** 落一行原话，返回行号（从 1 开始）。空话不落。 */
export function appendStream(store, { role = 'owner', text = '', sessionId = '', at = Date.now() } = {}) {
  const clean = String(text || '').replace(/\r/g, '').trim()
  if (!clean) return 0
  const body = clean.length > MAX_CHARS ? `${clean.slice(0, MAX_CHARS)}…(截断)` : clean
  // 「读尾部算下一个号 + 追加」必须是一个原子动作：几个进程同时写时，各自读到的最后一个号一样，
  // 落盘就会重号（2026-11-21 #29 实测 8 进程 200 行只用了 88 个号，hc_evidence 按号回查会指错行）。
  return withLock(pathOf(store), () => {
    const n = nextNo(store)
    const line = JSON.stringify({ n, at: new Date(at).toISOString(), role, sid: String(sessionId || ''), text: body })
    // 上一次写到一半被杀，文件尾会留半行；直接拼上去会把新旧两条粘成一整行不可解析的垃圾，
    // hc_evidence 按行回查就永远找不到那两句（2026-11-21 三合一复核 B2 / 千问 R1）。先补一个换行再写。
    const path = pathOf(store)
    appendFileSync(path, `${tailMissingNewline(path) ? '\n' : ''}${line}\n`, { mode: 0o600 })
    return n
  })

function tailMissingNewline(path) {
  try {
    const size = statSync(path).size
    if (size <= 0) return false
    const buf = Buffer.alloc(1)
    const fd = openSync(path, 'r')
    try {
      readSync(fd, buf, 0, 1, size - 1)
    } finally {
      closeSync(fd)
    }
    return buf[0] !== 0x0a
  } catch {
    return false
  }
}
}

export function streamLines(store) {
  try {
    return readFileSync(pathOf(store), 'utf8').split('\n').filter(Boolean)
  } catch {
    return []
  }
}

/** 头读/尾读各一小段（2026-12-06 第七轮，千问 M4 / Kimi）：streamStats 原来为了拿三样
 *  一次整读整个 stream.jsonl（本机 11MB / 11,063 行），而它是「每条消息都问一次」的路径。
 *  n 只在追加时变、单调递增，末行 n 就是行数；首行指纹只读文件头一小段。 */
function headLine(store, bytes = TAIL_BYTES) {
  try {
    const path = pathOf(store)
    const size = statSync(path).size
    if (size === 0) return ''
    const len = Math.min(size, bytes)
    const buf = Buffer.alloc(len)
    const fd = openSync(path, 'r')
    try { readSync(fd, buf, 0, len, 0) } finally { closeSync(fd) }
    return buf.toString('utf8').split('\n')[0] || ''
  } catch { return '' }
}
function tailLine(store, bytes = TAIL_BYTES) {
  try {
    const path = pathOf(store)
    const size = statSync(path).size
    if (size === 0) return ''
    const len = Math.min(size, bytes)
    const buf = Buffer.alloc(len)
    const fd = openSync(path, 'r')
    try { readSync(fd, buf, 0, len, size - len) } finally { closeSync(fd) }
    return buf.toString('utf8').split('\n').filter(Boolean).pop() || ''
  } catch { return '' }
}
/** 小文件直接整读：256KB 以内读一遍比任何快速路径都便宜，还能挡住「用户手删过流水」
 *  之后末行 n 不再等于行数（2026-12-06 复核观察 b：2 行、n=4/5 的文件，快速路径会说 5 行）。
 *  大文件用「尾号 − 头号 + 1」：删过前几句时首行不再是第 1 条，减掉就跟行数对齐了
 *  （复核第二轮观察 a：真流水 11MB 删掉前 5000 行后仍有 6.5MB，只看尾号会多报 5000）。
 *  还剩的偏差只有「从中间删」——那个形状只能整读才知道，不在这里兜。 */
const SMALL_STREAM = 256 * 1024
/** 一行流水里的序号 n；坏行或没有 n 返回 0。 */
function 行号(线) {
  if (!线) return 0
  try {
    const n = Number(JSON.parse(线).n)
    return Number.isSafeInteger(n) && n > 0 ? n : 0
  } catch { return 0 }
}
export function streamSize(store) {
  try {
    if (statSync(pathOf(store)).size <= SMALL_STREAM) return streamLines(store).length
  } catch { /* 读不到就走快速路径，最后仍兜到 streamLines */ }
  const 尾号 = 行号(tailLine(store))
  const 头号 = 行号(headLine(store))
  if (尾号 > 0) {
    if (头号 > 1 && 头号 <= 尾号) return 尾号 - 头号 + 1
    return 尾号
  }
  return streamLines(store).length
}

/** 第一行的落盘时间（毫秒）。判「流水被删/重建」用：正常追加时第一行永远是最早那句。 */
export function streamFirstAt(store) {
  const line = streamLines(store)[0]
  if (!line) return 0
  try {
    const at = Date.parse(JSON.parse(line).at || '')
    return Number.isFinite(at) ? at : 0
  } catch {
    return 0
  }
}

/** 首行身份（首行原文的短摘要）。判「流水被删/重建」用：只比「第一行还是不是原来那一行」，
 *  不看时钟先后 —— 同毫秒重建、或首行时间戳落在未来，都不会让水位判错（2026-11-21 千问第二轮 N1/B6R/N2）。 */
export function streamFirstKey(store) {
  const line = streamLines(store)[0]
  if (!line) return ''
  return createHash('sha1').update(line).digest('hex').slice(0, 16)
}

/** 行数 + 首行指纹 + 首行时间，一次读全拿。
 *  原来 autoDream 每条消息先 streamSize 再 streamFirstKey，两个函数各自整读一遍 7MB；2026-11-28 复核又发现
 *  store.streamStats 里连 streamFirstAt 一起是三次独立全读。这里改成一次 streamLines 之后在同一条数组上算。 */
export function streamStats(store) {
  // 三样各自小读：行数取末行 n，指纹与首行时间取文件头。整读只当兜底（2026-12-06 第七轮）。
  const first = headLine(store)
  let firstAt = 0
  try {
    const at = Date.parse(JSON.parse(first).at || '')
    if (Number.isFinite(at)) firstAt = at
  } catch { /* 首行坏了按 0：重建判断另有行数与指纹兜底 */ }
  return {
    lines: streamSize(store),
    firstKey: first ? createHash('sha1').update(first).digest('hex').slice(0, 16) : '',
    firstAt,
  }
}

/** 按线索回查原话；命中按「词重合度 + 越新越靠前」排。 */
export function searchStream(store, cue, opts = {}) {
  const limit = opts.limit ?? 3
  const q = tokenize(cue)
  if (q.size === 0) return []
  const hits = []
  for (const raw of streamLines(store)) {
    let line
    try {
      line = JSON.parse(raw)
    } catch {
      continue
    }
    const bag = tokenize(line.text)
    let overlap = 0
    for (const t of q) if (bag.has(t)) overlap += 1
    if (overlap === 0) continue
    hits.push({
      no: line.n,
      at: line.at,
      role: line.role,
      score: Number((overlap / q.size).toFixed(2)),
      excerpt: truncate(line.text, 180) + (line.role === 'self' ? '〔本鲸自己说的，不是主人原话〕' : ''),
    })
  }
  hits.sort((a, b) => b.score - a.score || b.no - a.no)
  return hits.slice(0, limit)
}

/** 本地日期（UTC+8 的 23:30 与次日 00:30 不该算同一天；2026-11-14 复核指出只切 UTC 会少计场合）。 */
export function localDay(at) {
  try {
    return new Date(at).toLocaleDateString('en-CA')
  } catch {
    return String(at || '').slice(0, 10)
  }
}

/** 某件事在原话里出现过几个「不同日子」（2026-11-14 写卡门槛用）。
 *  判据：卡里的实词（两字以上）同一行里至少命中 minHit 个；到处都有的词（df > maxDf）先剔掉，
 *  免得「今天」「一次」把任何一句话都凑成「又碰到一次」（复核实测：逐字重复才数得出、同义复述数成 0）。
 *  收的是「同义复述也能凑够」这一侧：只要两个实词撞上就算碰到过。 */
export function occasionDays(store, text, { minHit = 2, maxDf = 0.3, maxTokens = 12 } = {}) {
  const tokens = [...new Set([...tokenize(text)].filter((t) => tokenWeight(t) >= 0.8))].slice(0, maxTokens)
  if (tokens.length === 0) return { days: [], tokens: [] }
  const lines = []
  for (const raw of streamLines(store)) {
    try {
      lines.push(JSON.parse(raw))
    } catch {}
  }
  if (lines.length === 0) return { days: [], tokens }
  const df = new Map(tokens.map((t) => [t, 0]))
  const rows = []
  for (const line of lines) {
    const s = String(line.text || '').toLowerCase()
    const hit = tokens.filter((t) => containsToken(s, t))
    for (const t of hit) df.set(t, df.get(t) + 1)
    rows.push({ at: line.at, hit })
  }
  // 小库（<20 行）不做 df 过滤，否则新环境永远凑不齐。
  const kept = lines.length >= 20 ? tokens.filter((t) => df.get(t) / lines.length <= maxDf) : tokens
  // 只剩一个实词时不算「见过多次」：单 token 太容易撞上（复核实测「测试门槛甲」就因为「测试」两字在多天出现而误放行）。
  // 降级成临时卡是保守方向——卡还在，30 天后还在就给长期。
  if (kept.length < minHit) return { days: [], tokens: kept }
  const need = minHit
  const days = new Set()
  for (const { at, hit } of rows) {
    if (hit.filter((t) => kept.includes(t)).length < need) continue
    days.add(localDay(at))
  }
  return { days: [...days], tokens: kept, need }
}

/** 兜底用的「原话线索」：用实词在流水里找，命中过半才算（2026-11-14 复核后从 searchStream 挪出来——
 *  那个函数会把单字也算进分母，'南极 企鹅 绒鸭' 这种词明明同时在，却永远够不到 0.5）。
 *  门槛是「至少撞上一个罕见词」：线索本来就是低置信的，宁可给一句带 case 的原话，也别因为另一个词不在就全丢。 */
export function streamLeads(store, cue, { limit = 3, minHit = 1, maxDf = 0.15 } = {}) {
  const tokens = [...new Set([...tokenize(cue)].filter((t) => tokenWeight(t) >= 0.8))].slice(0, 10)
  if (tokens.length === 0) return []
  const lines = []
  for (const raw of streamLines(store)) {
    try {
      lines.push(JSON.parse(raw))
    } catch {}
  }
  if (lines.length === 0) return []
  const df = new Map(tokens.map((t) => [t, 0]))
  const rows = []
  for (const line of lines) {
    const s = String(line.text || '').toLowerCase()
    const hit = tokens.filter((t) => containsToken(s, t))
    for (const t of hit) df.set(t, df.get(t) + 1)
    rows.push({ line, hit })
  }
  const kept = lines.length >= 20 ? tokens.filter((t) => (df.get(t) || 0) / lines.length <= maxDf) : tokens
  if (kept.length === 0) return []
  const need = Math.min(minHit, kept.length)
  const hits = []
  for (const { line, hit } of rows) {
    const matched = hit.filter((t) => kept.includes(t))
    if (matched.length < need) continue
    hits.push({
      from: 'stream',
      lowConfidence: true,
      no: line.n,
      at: line.at,
      role: line.role,
      score: Number((matched.length / kept.length).toFixed(2)),
      matched,
      excerpt: truncate(line.text, 180) + (line.role === 'self' ? '〔本鲸自己说的，不是主人原话〕' : ''),
    })
  }
  hits.sort((a, b) => b.score - a.score || b.no - a.no)
  return hits.slice(0, limit)
}
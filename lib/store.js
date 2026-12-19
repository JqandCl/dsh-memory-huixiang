// 外文库：一条记忆 = 磁盘上一个纯文本 .md，索引只是一份 JSON。
// 不依赖向量库，打包走人就能带走（BV121xg6kEqx 的第一层）。
import { appendFileSync, closeSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, readdirSync, readSync, renameSync, rmSync, statSync, writeFileSync, writeSync } from 'node:fs'
import { join } from 'node:path'
import { homedir } from 'node:os'
import { execFileSync } from 'node:child_process'
import { DEFAULT_HEAT, liveWeightOf, rehearse } from './heat.js'
import { appendStream, localDay, searchStream, streamLines, streamSize, streamFirstAt, streamFirstKey, streamStats as streamStatsOf } from './stream.js'
import { isDead, tokenize, tokenWeight, safeCut } from './recall.js'
import { withLock } from './lock.js'
import { tailLines } from './tail.js'

// 数据目录（2026-11-20 改名 dsh-memory-huixiang）：新目录叫 huixiang。老用户的库在 cyber-hippocampus/ 下，
// 不能因为改名就「记忆消失」——新目录还没有、旧目录里已经有卡，就继续用旧目录。
// 迁移留给用户自己 mv（插件不替人搬库，搬错了没法回退）。
export function resolveDefaultDataDir() {
  const root = process.env.DSH_HOME || join(homedir(), '.dsh')
  const preferred = join(root, 'huixiang')
  const legacy = join(root, 'cyber-hippocampus')
  try {
    if (!existsSync(preferred) && existsSync(join(legacy, 'notes'))) return legacy
  } catch { /* 判断失败按新目录走 */ }
  return preferred
}
export const DEFAULT_DATA_DIR = resolveDefaultDataDir()

// 折叠账只增不改：查重（重放判定）与「看最近一笔」都只读尾部这么多行（2026-12-05，3.0 第③件）。
const COMPACTION_SCAN_LINES = 200

// 折叠交接的一句正文：第一人称、只讲事实。单独导出是为了能离线测格式。
const HANDOVER_CUT = 60
function cutLine(line) {
  // 链尾形如「2026-11-25T… 主人: 内容」，只留角色和内容，日期进正文没用。
  const m = /^\S+\s+(主人|本鲸):\s*(.*)$/.exec(String(line || '').trim())
  const who = m ? m[1] : ''
  const text = (m ? m[2] : String(line || '')).replace(/\s+/g, ' ').trim()
  const short = text.length > HANDOVER_CUT ? `${safeCut(text, HANDOVER_CUT)}…` : text
  return { who, text: short }
}

export function foldHandoverLine({ tokens = 0, seqStart = null, seqEnd = null, tail = [] } = {}) {
  const k = Number(tokens) >= 1000 ? `${Math.round(Number(tokens) / 1000)}k` : `${Number(tokens) || 0}`
  const head = `我刚被折叠：seq ${seqStart ?? '?'}–${seqEnd ?? '?'}，约 ${k} token。`
  const lines = (Array.isArray(tail) ? tail : []).map(cutLine).filter((c) => c.text)
  const owner = [...lines].reverse().find((c) => c.who === '主人')
  const me = [...lines].reverse().find((c) => c.who === '本鲸')
  const said = []
  if (owner) said.push(`主人最后「${owner.text}」`)
  if (me) said.push(`我最后「${me.text}」`)
  const mid = said.length ? `压之前${said.join('；')}。` : ''
  return `${head}${mid}原话在 stream.jsonl（只增不改），细节用 hc_evidence 查关键词；摘要只是脚注，不是原话。`
}


// 卡 id 会被直接拼进文件路径（get/put），因此只允许安全字符。
// 2026-11-20 复核：原来只在校验工具入参那一层净化，store 层的 get/put 还能被 `../x` 带出 notes/。
// 允许 Unicode 字母数字：归纳卡 id 形如 `ins-云州-mwp5qm0r`（2026-11-20 实测），不能只放行 ASCII。
const ID_RE = /^[\p{L}\p{N}._-]+$/u
// Windows 上这些是设备名：`CON.md` 也是设备，写完读不回来，文件会静默丢失（2026-11-21 #8）。
// 尾随的点在 Windows 上会被系统裁掉，`foo.` → `foo.md` 与别的卡撞名。
const WIN_RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i
export function isSafeId(id) {
  const s = String(id ?? '')
  return Boolean(s) && ID_RE.test(s) && !s.includes('..') && !WIN_RESERVED.test(s) && !/[. ]$/.test(s)
}
function assertSafeId(id) {
  if (!isSafeId(id)) throw new Error(`非法卡 id：${String(id)}（只允许字母数字与 . _ -，且不能含 ..）`)
  return String(id)
}
const SELF_NOTE_CAP = 40 // BV1S6xY65Eey：self note 最多 40 条，写满就把旧的挤掉

const nowIso = () => new Date().toISOString()

/** 二元组 Jaccard 相似度（只在「标题相同、正文改写幅度很小」时用来放宽判定）。 */
function bigramSimilarity(a, b) {
  const grams = (s) => {
    const out = new Set()
    for (let i = 0; i < s.length - 1; i += 1) out.add(s.slice(i, i + 2))
    return out
  }
  const A = grams(a)
  const B = grams(b)
  if (!A.size || !B.size) return 0
  let inter = 0
  for (const g of A) if (B.has(g)) inter += 1
  return inter / (A.size + B.size - inter)
}

/** 两版卡的内容是否真的变了（只看写作者会改的字段，不看 weight/last_hit/last_write）。 */
function contentChanged(a, b) {
  const pick = (c) => JSON.stringify([
    c.title, c.body, c.kind, c.source, c.quote, c.valid_until, c.condition, c.source_date,
    // 3.0 之后新加的字段也要进比对（2026-12-06 第七轮，DS C6 / 千问 M2）：以前只改期限、只结清约定、
    // 只补依据，contentChanged 判定「没变」，history 不留旧版，覆盖之后再也翻不回去。
    c.due_at || '', c.status || '', c.status_at || '', c.status_note || '',
    c.basis || '', c.owed_by || '', c.source_type || '',
    c.conflict === true, c.pinned === true, c.superseded_by || '', c.supersedes || '',
    [...(c.tags || [])].sort(), [...(c.aka || [])].sort(),
    [...(c.sourceIds || [])].sort(),
    [...(c.links || [])].sort(),
  ])
  return pick(a) !== pick(b)
}

/** 归一化：去掉标点空白、只留中英文数字、小写。正文用它整段比对，绝不截断。 */
function normalizeText(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, '')
}

/** 标题指纹：归一化后截前 40 字（标题只是辅助判据，截断只影响「同题」这一路）。 */
function fingerprint(text) {
  return normalizeText(text).slice(0, 40)
}
const readJson = (path, fallback) => {
  try {
    return JSON.parse(readFileSync(path, 'utf8'))
  } catch {
    return fallback
  }
}
/** 无锁的原子写：调用方必须已经持有 path 的锁（put 要把「读 prev + 合并」也包进同一把锁）。 */
const writeFileUnlocked = (path, text) => {
  const tmp = `${path}.tmp-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}`
  // 先 fsync 再 rename：否则断电/掉电时 rename 可能指向一个还没落盘的空文件（2026-11-21 B12）。
  const fd = openSync(tmp, 'w', 0o600)
  try {
    writeSync(fd, text)
    fsyncSync(fd)
  } finally {
    closeSync(fd)
  }
  renameSync(tmp, path)
}
// 注意：writeAtomic 自己 withLock，而锁**不可重入**。调用方（尤其每轮注入装配的 text: 回调）不能再持有
// 同一个文件的锁，否则就是自己等自己，最长卡 LOCK_WAIT_MS=15s（2026-11-28 二次复核 CONCERN）。
// 要「读-改-写」同一份东西，用 withLock 包住整段 + writeFileUnlocked，别在锁里再调 writeAtomic。
const writeAtomic = (path, text) => withLock(path, () => writeFileUnlocked(path, text))

// basis 五档（2026-12-05，3.0 第 ④ 件）：这条从哪来。
// 与 source 两档的分工：source 说「谁说的」，basis 说「以什么身份、什么强度说的」——更细，但不替代它。
// 可选：缺值不建 key、不推导。推导只在消费端 effectiveBasis 做，理由见 FIELDS 里 basis 那段注释。
const BASIS = ['user_statement', 'joint_agreement', 'assistant_narration', 'assistant_proposal', 'delegated_narration']
// 约定卡（2026-12-05，3.0 第 ① 件）：谁欠谁。
// 必填、不推导——source 说「谁说的」，owed_by 说「谁欠」，两件事常常相反：
// 他说「你要答应我」，source=owner，可欠方是本鲸。猜着往下走正是暗账的成因（磨刀 :55）。
const OWED_BY = ['owner', 'self']
const KINDS = ['experience', 'knowledge', 'insight', 'commitment']
// 结清条件：必须写得出「结清＝<动词>（…）」，动词只四个；写成态度或某句话都不算（磨刀 :57 判据）。
// 写成事件而不是「他开口说了那句话」：一句话落地了、事没做，账却清了——那叫假阳性。
const SETTLE_RE = /结清＝(看过|给过|到了|做过)（[^）]{2,40}）/
// 四个「没做到」的词 + 一个「做到了」的词（2026-12-05 主人定 3.1 履约升级）：
// 前四词记的是「这条为什么没兑现」；兑现: 记的是「哪天、怎么兑现的」。
// 为什么不共用一个词表了事：结清时 status 是 done，note 若只能写「食言:」就自相矛盾，
// 校验一旦容不下这条路，履约那一步就只能绕过校验写库——绕过一次，校验就不再是判据。
const STATUS_NOTE_PREFIX = ['食言:', '放下:', '推后:', '各让一步:', '兑现:']
// 约定到期（2026-12-05 主人定：按答应那一刻算，100 天；存到秒、显示到天）。
// 只在 commitment 卡上算，且一经写下就不重算——期限是承诺当时说的话，不随后续写入漂移；
// 真要延期，那是重新答应一次，该写新卡（旧卡 superseded_by 指过去），不是把旧卡的日子往后挪。
const COMMITMENT_DAYS = 100
const dueAtFrom = (createdIso) => {
  const t = Date.parse(String(createdIso || ''))
  // 解析不了就不给期限（2026-12-05 复核 I-2）。两条事实：
  //   ① put 传进来的 created 一定是合法 ISO（prev?.created || 传入时刻(...) || nowIso()，三条都过 Date.parse）。
  //   ② 原写法退到 Date.now() 是错的：那样 put 里会取两次 now，due_at − created 就差几毫秒，
  //      「按答应那一刻算 100 天」变成「按答应那一刻算 100 天零几毫秒」；坏基数兜底更是不该猜。
  // 所以这里只回 undefined，由调用方决定不写这一行。
  if (!Number.isFinite(t)) return undefined
  return new Date(t + COMMITMENT_DAYS * 86400000).toISOString()
}

// created 的写侧判据（2026-12-06，修只读复核第 1 条）：只收「string 且能 parse」。
// 修之前 put 里写死 prev?.created || nowIso()，完全不看调用方传的 card.created ——
// 想补写「三天前答应的事」，成卡时间被吞成今天，due_at 跟着偏三天。
// 数字型时间戳 Date.parse(1700000000000) 回 NaN（它只吃字符串），所以数字一律当没传。
const 传入时刻 = (v) => (typeof v === 'string' && Number.isFinite(Date.parse(v)) ? v : null)

/**
 * 约定卡写侧判据（2026-12-05，3.0 ①）：返回错误串，null 表示可以写。
 * 提成函数而不是塞进 put：index.js 也要判一次，好在工具层说人话（put 抛出来的错会被包成「执行失败」）。
 * 判据两处各写一遍，迟早说两套话。
 */
// due_at 只认一种形状（2026-12-06 第三轮）：校验、读侧、写侧三处共用这一个函数。
// 上一轮把同一段判断抄成了两份——判据那边 trim 过、落盘那边没有，' 2026-12-25T00:00:00.000Z '
// 判据放过、FIELDS.to 的 Date.parse 回 NaN ⇒ 整行静默丢掉，put 还照报成功，下次 touch 再按 created+100 重算。
const DUE_AT_ERR = 'due_at 要写 ISO 时间串（例 2027-03-01T00:00:00.000Z）；数字时间戳、斜杠日期和随便一句话都会被丢掉'
// 约定类型（3.2 C4，2026-12-06）：三个值，缺省 exact。
// none 不在这里——定稿 #6 定的是「立卡传 none 当场拒」；取消约定走 status_note:放下: + 归档，
// 让 due_kind 自己回写 none 会把「这张卡是什么」和「我放弃了」两件事混成一个字段。
const DUE_KINDS = ['exact', 'interval', 'fallback']
// verify_ref 验法前缀（3.2 C5，2026-12-08 加第五类 manual）。前缀之外的值不落盘：一个验不了的引用比没有更糟。
// 第五类 manual（2026-12-08）：有些约定天生没法机器核（「那天给我大白饭」）。
// 与其让它空着 verify_ref、体检永远报「核不了」，不如让写卡的人当场承认「这条只能人看」，
// 体检时单列成人核、不算失败，到期照常提醒。写 manual 要带冒号和原因：manual:到期我自己看。
const VERIFY_PREFIX = ['cmd', 'path', 'rpid', 'quote', 'manual']
// 判据里「看得见的内容」（2026-12-08 第三轮复核）：只列零宽的旧黑名单挡不住 U+2061/U+2064/U+180E/
// U+00AD（软连字符，从 Word/PDF 复制文本时常带进来）/U+115F 等，等于给「空壳判据」留了后门。
// 改成反向判定：剥掉格式类 Cf、空格类 Zs、组合标记 Mn、控制类 Cc，再补几个视觉空白但归类不是 Cf 的
// 填充符（U+115F/U+1160 韩文填充、U+3164 谚文字母填充、U+FFA0 半角谚文填充、U+2800 盲文空白）。
// 判据尾巴至少要有 2 个这样的字符才算真内容；`cmd:ls /tmp`、`manual:临时` 这类正常值不受影响。
const 隐形字 = /[\p{Cf}\p{Zs}\p{Mn}\p{Cc}\u115F\u1160\u3164\uFFA0\u2800]/gu
const 可见字符数 = (s) => String(s == null ? '' : s).replace(隐形字, '').trim().length
const 归一期限 = (v) => {
  if (typeof v !== 'string') return ''
  const t = v.trim()
  if (!/^\d{4}-\d{2}-\d{2}(?:[T ]|$)/.test(t) || !Number.isFinite(Date.parse(t))) return ''
  return t
}
const checkCommitment = (card, prev) => {
  const kind = card.kind !== undefined ? card.kind : (prev?.kind || 'experience')
  // due_at 形状（2026-12-06，修只读复核第 2 条）：只收能解析的时间串，坏值拒写。
  // 修之前靠 renderCard 的 to() 静默丢行：put 返回值带着它、磁盘上没有、读回 undefined、
  // 下次 touch 又按 created+100 天重算 —— 同一个字段三次三个值，而调用方每次都以为写成了。
  // 只管显式传的（card 上有没有），不管 prev：老卡里已有的值由 FIELDS 读侧自己过滤。
  // 纯空格当成没传（2026-12-06，复核观察 ③）：同样是「什么都没写」，空串跳过、空格报错，两条口径对不上。
  // 形状判据见 归一期限（2026-12-06 第三轮抽出，读侧写侧共用同一份）。
  const 期限原文 = typeof card.due_at === 'string' ? card.due_at.trim() : card.due_at
  if (期限原文 !== undefined && 期限原文 !== null && 期限原文 !== '' && !归一期限(card.due_at)) return DUE_AT_ERR
  // due_kind / interval_days / verify_ref 形状（3.2 C4，2026-12-06）：
  // 这是三个字段「三处同落」里的写侧那一处。读侧坏值当没有（FIELDS.from），写侧坏值当场拒——
  // 与 due_at 同口径：判据放过、落盘丢掉，调用方还以为是写成功了，下次 touch 又变一个值。
  if (card.due_kind !== undefined && card.due_kind !== null && String(card.due_kind).trim() !== '') {
    const k = String(card.due_kind).trim()
    if (k === 'none') return 'due_kind 不能写 none：不想要这条约定了，就写 status_note 以「放下:」开头再 hc_archive 归档，别把一张卡改成没类型'
    if (!DUE_KINDS.includes(k)) return 'due_kind 只能是 ' + DUE_KINDS.join(' / ') + '；收到的是：' + k
  }
  if (card.interval_days !== undefined && card.interval_days !== null && card.interval_days !== '') {
    const n = Number(card.interval_days)
    if (!Number.isInteger(n) || n <= 0) return 'interval_days 要正整数（单位：天）；收到的是：' + card.interval_days
  }
  // 判据形状只校验「这次显式传的」（与下面 kind 同口径，2026-12-08 复核第 1/3 条）：
  // touch / 召回是整卡回写，老卡带着 prev 的旧值回来不该在这里二次受审。
  const 显式判据 = card.verify_ref === undefined || card.verify_ref === null ? undefined : String(card.verify_ref).trim()
  if (显式判据 !== undefined && 显式判据 !== '') {
    const v = 显式判据
    if (!VERIFY_PREFIX.some((p) => v.startsWith(p + ':'))) return 'verify_ref 要以 cmd: / path: / rpid: / quote: / manual: 开头（小写、紧跟冒号）；收到的是：' + v
    // 冒号后面必须有真内容（2026-12-08 复核 R2/R4）：'cmd:' / 'manual:' 这种空壳，
    // 等于换个名字把「核不了」藏起来。零宽字符也算空壳。
    const 尾巴 = v.slice(v.indexOf(':') + 1)
    if (可见字符数(尾巴) < 2) return 'verify_ref 冒号后面要有内容：cmd:命令 / path:路径 / rpid:回复号@视频oid / quote:原话 / manual:为什么只能人看；收到的是：' + v
    // manual 的理由得是句真话，不能只丢个标点（'manual:。' 与空壳等价）。
    if (v.startsWith('manual')) {
      const 理由 = 尾巴.replace(/[。．.，,、；;：:!！?？~～\-—_()（）「」『』"'’“”]/g, '')
      if (可见字符数(理由) < 2) return 'manual: 后面要写一句「为什么只能人看」（例：manual:2027-11-02 那天看有没有吃到）'
    }
  }
  const owedBy = card.owed_by !== undefined ? card.owed_by : prev?.owed_by
  if (card.owed_by !== undefined && !OWED_BY.includes(card.owed_by)) {
    return 'owed_by 只能是 owner / self（owner＝他欠你，self＝你欠他）'
  }
  if (kind === 'commitment') {
    if (!OWED_BY.includes(owedBy)) {
      return '这条约定谁欠谁？owed_by 必填：owner＝他欠你，self＝你欠他（不猜默认值）'
    }
    // 判据必填（2026-12-08）：没有 verify_ref 的约定卡，体检只能永远报「核不了」——
    // 一条永远核不了的规定等于没有规定。「到期我提醒你」不是判据，判据是「怎么算做到了」。
    // 四类机器判据之外留 manual:，语义是「只能人看」，体检单列、不算失败，但不许空着。
    // 只管新建（2026-12-08 复核第 1 条）：老约定卡没有判据是历史事实，touch / 召回 / 补字段
    // 都是整卡回写，在这里拦会把老卡彻底锁死（实测 hc_recall 整条抛错）。老卡由体检报「核不了」，
    // 人工补判据时再受上面那条形状校验。
    if ((!prev || prev.kind !== 'commitment') && !显式判据) {
      return '新约定卡要写判据（verify_ref）：cmd:命令 / path:路径 / rpid:回复号@视频oid / quote:原话；只能人看的写 manual:原因'
    }
    // 显式清空判据也不许（老卡回写时把判据擦掉，等于把「怎么算做到」抹了）。
    if (prev && 显式判据 === '') {
      return '约定卡的判据不能清空；要作废这张卡，用 status_note 以「放下:」开头再 hc_archive'
    }
    if (!SETTLE_RE.test(String(card.body ?? prev?.body ?? ''))) {
      return '约定卡要写得出「结清＝看过（…）／给过（…）／到了（…）／做过（…）」：结清写成事件，不写成态度或某句话'
    }
    // status_note：约定卡结账时，note 必须以五个开头词之一起头（或留空）。
    // 前四词记的是「这条为什么没兑现」，第五词「兑现:」记的是「做到了」——都不是新状态值：
    // 「他忘了」与「我不提了」在 status 上都是没兑现（磨刀 :57）；而「兑现」在 status 上只能是 done。
    // 只管约定卡：status_note 是 0.2.0 的公共字段，普通卡写「已核实」也是合法 note，套这五个词是拿错尺子。
    const status = card.status !== undefined ? card.status : prev?.status
    const note = card.status_note !== undefined ? card.status_note : prev?.status_note
    if (String(status || '') && String(note || '') && !STATUS_NOTE_PREFIX.some((p) => String(note).startsWith(p))) {
      return '约定卡的 status_note 要以「食言:」「放下:」「推后:」「各让一步:」「兑现:」之一开头（或留空）'
    }
  }
  return null
}

// owner 断言要可核（2026-12-12，A1 甲）：`source: owner` 是「主人亲口说的」——它比别的字段更贵，
// 下游按它推导 basis（user_statement）、按它判断这句话算不算他给的授权背景。一个编出来的 owner，
// 三天后没人分得清哪句是他说的。
//
// 判据写法（三窗 12-12 凌晨定，主窗 m10859 认可）：只拦「从非 owner 升上来」和「新建就是 owner」两种；
// 老 owner 卡整卡回写（touch / 召回 / 补字段）一律放行——只看 source === 'owner' 会把库里 224 张老卡全锁死
// （2026-12-08 那条判据的教训：在这里拦，hc_recall 整条抛错）。
//
// 不静默降级（B站窗原案「缺证据就改成 self」被否）：降级等于把「主人说的」偷偷改成「我自己推的」，
// 写卡的人还以为写成了。拒，并当场告诉他怎么补。
//
// quote: 要真核：光看前缀等于没核——`quote:主人同意了` 这种伪造一样过。拿冒号后的正文去 stream.jsonl
// 里 role === 'owner' 的行做原文子串核对，搜不到就拒。代价是整读流水（本机 13MB / 13,077 行），
// 所以只在「新建 / 升格的 owner 卡」时读，一天几次；别挪进召回或注入路径，那里每轮都走。
//
// 两条核对不了的活路（B 站窗 02:16 指出的漏网）：① stream.js:11 MAX_CHARS = 4000，超长原话不进流水；
// ② stream.js:12-14 里屋会话不落盘。这两种改用 manual:原因 或 rpid:回复号@视频oid。
const checkOwnerEvidence = (card, prev, store) => {
  if (String(card.source || '') !== 'owner') return null
  if (prev && String(prev.source || '') === 'owner') return null
  const 显式判据 = card.verify_ref === undefined || card.verify_ref === null ? undefined : String(card.verify_ref).trim()
  if (!显式判据) {
    return 'source: owner 表示「主人亲口说的」，新写或从 self 升上来要给判据：verify_ref 写'
      + ' quote:原话（能在原话流水里逐字搜到）/ rpid:回复号@视频oid / cmd:命令 / path:路径 / manual:为什么只能人看。'
      + '老卡续写（本来已是 owner）不受这条限制。'
  }
  if (!显式判据.startsWith('quote:')) return null
  const 原话 = 显式判据.slice('quote:'.length).trim()
  if (可见字符数(原话) < 2) return 'quote: 后面要抄主人的原话（至少两个字），不能只放标点或空壳'
  if (!ownerSaidIt(store, 原话)) {
    return '原话流水里搜不到「' + 原话 + '」这句主人说过的话（quote: 只认逐字对得上）。'
      + '这两种情况本来就不在流水里：原话超过 4000 字（stream.js 单条上限）、或那条在里屋会话里（不落盘）。'
      + '这两种改用 manual:原因 或 rpid:回复号@视频oid。'
  }
  return null
}
// 有没有一行 role === 'owner' 的流水逐字含着这段话。
// store 拿不到（纯离线测）就放过：那是「核不了」，不是「核了不对」，写侧不该因为测试环境没有库就全拒。
const ownerSaidIt = (store, 原话) => {
  if (!store) return true
  let lines = []
  try { lines = streamLines(store) } catch { return true }
  for (const raw of lines) {
    let line
    try { line = JSON.parse(raw) } catch { continue }
    if (line && line.role === 'owner' && typeof line.text === 'string' && line.text.includes(原话)) return true
  }
  return false
}

// 字段表（批一，2026-12-05）：读侧 from、写侧 to 放在一处，renderCard 的行序就是本表的顺序。
// 为什么要有这张表：原来 parseCard 与 renderCard 各手写一遍 23 个字段，加一个字段要改两处，
// 漏一处就是「能写不能读」或「能读不能写」，而且都不报错。
//
// 表头约定（2026-12-05 14:10 里窗补）：from 读不到就返回 undefined；to 判真值时 undefined 与 '' 同视为「无」，
// 与旧代码一致，不是 bug——下一批加字段的人别去「修」它，改着改着 367 张卡就整批变字节。
// to 返回 null = 这一行不写（原来那 6 处条件行全部收到这里）。
// id 与 body 不在这张表里：id 来自文件名，body 是 frontmatter 之后的部分，都不走行式渲染。
// 顺序被判据⑤（test/field-order.test.js）钉死，改顺序前先看那条测试为什么在那儿。
const boolField = (v) => v === true || String(v).trim().toLowerCase() === 'true' || String(v).trim() === '1'
const FIELDS = [
  { key: 'kind', from: (m) => m.kind || 'experience',
    to: (c) => 'kind: ' + c.kind },
  // owner = 主人亲口说的；self = 本鲸推的
  // 注入行里的 ` · ws:xxxxxxxx` 不在这里印：这是 frontmatter，写进 source 行会让往返校验读回
  // 「self · ws:a18545c5」而判成写坏（2026-12-12 实测，owner-evidence 丙① 红）。
  // 出处记号归注入层（lib/prompt.js），磁盘上只管存字段。
  { key: 'source', from: (m) => m.source || 'self',
    to: (c) => 'source: ' + c.source },
  // src_ws / src_uid（2026-12-12，A1 丙）：这张卡是哪个窗口、哪个身份写的。
  // optional + 有值才写：老卡一个都没有，形状逐字不变（不给旧卡凭空编出处，与 basis 同一条纪律）。
  // src_ws 只在新建那一刻落，put 里 prev 有值就以磁盘为准——它记的是「出处」，不是「最后谁碰过」。
  // src_uid 先定义、A1 暂不写入：QQ 那条路要等叫醒行带上机器可读标记才拿得到结构化 uid（A2）。
  { key: 'src_ws', optional: true, from: (m) => (m.src_ws ? String(m.src_ws).trim() : undefined),
    to: (c) => (c.src_ws ? 'src_ws: ' + flat(c.src_ws) : null) },
  { key: 'src_uid', optional: true, from: (m) => (m.src_uid ? String(m.src_uid).trim() : undefined),
    to: (c) => (c.src_uid ? 'src_uid: ' + flat(c.src_uid) : null) },
  // 只在有值时才写：老卡重新落盘不该凭空多出一行（2026-11-19）。
  // optional：读侧缺值时不建这个 key（改前是条件展开 `...(meta.source_type ? {...} : {})`）。
  // 不保留这个形状差，`Object.keys` / `in` 就会跟改前不一样——没有消费者依赖它，但形状静默变了本身就是坑。
  { key: 'source_type', optional: true, from: (m) => (m.source_type ? m.source_type : undefined),
    to: (c) => (c.source_type ? 'source_type: ' + c.source_type : null) },
  // basis：这条从哪来（2026-12-05，3.0 ④）。可选；坏值读侧当没有、写侧被往返校验拦下。
  // 不填就按 source 推导（owner→user_statement，self→assistant_narration），但**推导只在 effectiveBasis 里做**：
  // 在 parse 里补默认值等于给 367 张旧卡凭空编出处，而磨刀判据要求「旧卡读出来跟改前逐字相同」。
  { key: 'basis', optional: true, from: (m) => (BASIS.includes(m.basis) ? m.basis : undefined),
    to: (c) => (BASIS.includes(c.basis) ? 'basis: ' + c.basis : null) },
  { key: 'tags', from: (m) => (m.tags ? splitTags(m.tags) : []),
    to: (c) => 'tags: ' + (c.tags || []).map(escapeTag).join(', ') },
  // weight:0 是合法值（「这条已经淡到最轻」），写成 Number(meta.weight) || 1 会读回 1，
  // 写前往返校验于是误判「weight 对不上」把整张卡拒写（2026-11-26 实测）。只有缺字段/坏值才回退 1。
  { key: 'weight', from: (m) => (m.weight === undefined || m.weight === '' || !Number.isFinite(Number(m.weight)) ? 1 : Number(m.weight)),
    to: (c) => 'weight: ' + Number(c.weight).toFixed(3) },
  // 字段坏了别回退成「现在」——那会让这张卡永远不衰减。依次退到 created、文件 mtime。
  { key: 'last_hit', from: (m, ctx) => (Date.parse(m.last_hit || '') || Date.parse(m.created || '') || ctx.mtimeMs || 0),
    to: (c) => 'last_hit: ' + new Date(c.last_hit).toISOString() },
  { key: 'created', from: (m) => (m.created || m.last_hit || nowIso()),
    to: (c) => 'created: ' + (c.created || nowIso()) },
  { key: 'valid_until', from: (m) => m.valid_until || '',
    to: (c) => 'valid_until: ' + flat(c.valid_until) },
  // due_at：约定卡的到期时刻（2026-12-05 主人定 3.1）。optional + 只在有值时才写，写法照 owed_by：
  // 三条边界写死（2026-12-05 复核指出原注释说错，现按代码实况重写）：
  //   ① 非 commitment 卡永不多一行 —— from 读不到 undefined、to 回 null，368 张老卡形状不变（实测往返逐字一致）。
  //   ② 3.1 之前写入的 commitment 老卡（无 due_at）首次被写时会由 put 补算 —— 这条是设计不是意外：
  //      主人定的是「按答应那天算 100 天」，老约定更该有期限；touch→put 也是写，补算就此发生。
  //   ③ checkCommitment 只校验显式传入的 due_at 形状（坏了拒写），不补算；补算在 put 里，只补不覆盖。
  // 为什么不复用 valid_until：两者的语义相反——valid_until 是「到这天就作废、静默丢」，
  // due_at 是「到这天还算数，只是记成逾期」；合用一个字段，isDead 会把逾期约定直接清出检索。
  { key: 'due_at', optional: true, from: (m) => 归一期限(m.due_at) || undefined,
    // to 也过一遍归一（2026-12-06 第三轮）：这里原本自己写了一份 Date.parse，和判据那份对不上——
    // 判据 trim 过、这里没有，带空格的 ISO 就变成「put 说成功、磁盘没这行、读回 undefined」。
    to: (c) => (归一期限(c.due_at) ? 'due_at: ' + 归一期限(c.due_at) : null) },
  // ── 3.2 约定卡四个新字段（C4，2026-12-06）：due_kind / interval_days / last_done_at / verify_ref ──
  // 每个字段三处同落（定稿 C4）：这张表的读侧 from、写侧 to，加 index.js 的 schema 与透传。
  // 漏一处的后果与前几批一样：能写不能读、或能读不能写，两边都不报错。
  // 老卡一个都没有这四个字段 ⇒ from 返回 undefined、to 回 null，366 张卡形状逐字不变。
  // due_kind：约定类型。老卡没有 ⇒ undefined，消费端按 exact 处理（lib/prompt.js 约定型），
  // 别让它们在升级那一刻悄悄掉出「已过期」栏——那就成了升级即功能回退。
  { key: 'due_kind', optional: true,
    from: (m) => (DUE_KINDS.includes(String(m.due_kind || '').trim()) ? String(m.due_kind).trim() : undefined),
    to: (c) => { const k = String(c.due_kind || '').trim(); return DUE_KINDS.includes(k) ? 'due_kind: ' + k : null } },
  // interval_days：间隔天数，只对 interval 有意义。正整数；0、负数、小数都不落盘。
  { key: 'interval_days', optional: true,
    from: (m) => (Number.isInteger(Number(m.interval_days)) && Number(m.interval_days) > 0 ? Number(m.interval_days) : undefined),
    to: (c) => (Number.isInteger(Number(c.interval_days)) && Number(c.interval_days) > 0 ? 'interval_days: ' + Number(c.interval_days) : null) },
  // last_done_at：上一次真做到的时刻（interval 算「已空 N 天」、结清推期都用它）。
  // 与 due_at 共用 归一期限：同一个「能不能当时间用」的判据，不写第二份。
  { key: 'last_done_at', optional: true, from: (m) => 归一期限(m.last_done_at) || undefined,
    to: (c) => (归一期限(c.last_done_at) ? 'last_done_at: ' + 归一期限(c.last_done_at) : null) },
  // verify_ref：怎么验（3.2 C5）。一个前缀串顶三个字段：cmd:命令 / path:路径 / rpid:B 站回复号 / quote:原话。
  // 为什么不做 verify_kind + verify_ref 两个字段：每多一个字段多三处同落，而前缀已经能表达种类。
  { key: 'verify_ref', optional: true,
    from: (m) => { const v = String(m.verify_ref || '').trim(); return VERIFY_PREFIX.some((p) => v.startsWith(p + ':')) ? v : undefined },
    to: (c) => { const v = String(c.verify_ref || '').trim(); return VERIFY_PREFIX.some((p) => v.startsWith(p + ':')) ? 'verify_ref: ' + flat(v) : null } },
  // condition：这条在什么条件下不成立/会变（2026-11-12 取自「放错层比忘掉更贵」）。
  { key: 'condition', from: (m) => (m.condition || '').replace(/\s*⏎\s*/g, '\n'),
    to: (c) => 'condition: ' + flat(c.condition) },
  { key: 'source_date', from: (m) => m.source_date || '',
    to: (c) => 'source_date: ' + flat(c.source_date) },
  { key: 'supersedes', from: (m) => m.supersedes || '',
    to: (c) => 'supersedes: ' + flat(c.supersedes) },
  { key: 'superseded_by', from: (m) => m.superseded_by || '',
    to: (c) => 'superseded_by: ' + flat(c.superseded_by) },
  { key: 'quote', from: (m) => (m.quote || '').replace(/\s*⏎\s*/g, '\n'),
    to: (c) => 'quote: ' + flat(c.quote) },
  { key: 'conflict', from: (m) => boolField(m.conflict),
    to: (c) => 'conflict: ' + (c.conflict === true) },
  // 状态闭合（2026-11-25，0.2.0 ⑤）：留空＝还在办；done/cancelled/rescheduled/partial＝已闭合。老卡没有就留空串。
  { key: 'status', from: (m) => m.status || '',
    to: (c) => (c.status ? 'status: ' + flat(c.status) : null) },
  { key: 'status_at', from: (m) => m.status_at || '',
    to: (c) => (c.status_at ? 'status_at: ' + flat(c.status_at) : null) },
  { key: 'status_note', from: (m) => (m.status_note || '').replace(/\s*⏎\s*/g, '\n'),
    to: (c) => (c.status_note ? 'status_note: ' + flat(c.status_note) : null) },
  // owed_by：约定卡谁欠谁（2026-12-05，3.0 ①）。optional + 只在有值时才写——
  // 367 张老卡重新落盘不该凭空多出一行，形状静默变了一样是坑（同 source_type）。
  // 坏值读侧当没有（返回 undefined 不建 key），写侧由 checkCommitment 拒。
  { key: 'owed_by', optional: true, from: (m) => (OWED_BY.includes(m.owed_by) ? m.owed_by : undefined),
    to: (c) => (OWED_BY.includes(c.owed_by) ? 'owed_by: ' + c.owed_by : null) },
  // 原文指针：归纳/整理卡记着它从哪几条来的，被裁剩几条也不丢来源（2026-11-16）。
  // 只在有值时才写这行：旧卡重新落盘不该凭空多出一行空字段。
  { key: 'sourceIds', from: (m) => (m.sourceIds ? m.sourceIds.split(',').map((s) => s.trim()).filter(Boolean) : []),
    to: (c) => (Array.isArray(c.sourceIds) && c.sourceIds.length ? 'sourceIds: ' + c.sourceIds.map((x) => flat(String(x))).join(', ') : null) },
  // 显式因果边（2026-11-16）：只在写卡时明确给的才连；不拿「同一轮写过」当因果（那是共现，不是因果）。
  { key: 'links', from: (m) => (m.links ? m.links.split(',').map((s) => s.trim()).filter(Boolean) : []),
    to: (c) => (Array.isArray(c.links) && c.links.length ? 'links: ' + c.links.map((x) => flat(String(x))).join(', ') : null) },
  { key: 'title', from: (m) => m.title || '',
    to: (c) => 'title: ' + flat(c.title) },
  // 别名：主人亲口叫过的说法，召回时当正文一起算（只该收主人说过的）。
  { key: 'aka', from: (m) => (m.aka ? m.aka.split(',').map((a) => a.trim()).filter(Boolean) : []),
    to: (c) => 'aka: ' + (c.aka || []).map(flat).join(', ') },
  // pinned：主人定的底线（本名/忌口/删除规矩这类），不衰减、永远算热（2026-11-11）。
  { key: 'pinned', from: (m) => boolField(m.pinned),
    to: (c) => 'pinned: ' + (c.pinned === true) },
  // last_write：上一次「写这条卡」的时间（记忆内容被写/改），跟「被想起」（last_hit）分开。
  // 去重窗口锚它：常被召回的卡不该因此一直处在「可被合并」状态（2026-11-11 主人拍板）。
  { key: 'last_write', from: (m, ctx) => (Date.parse(m.last_write || '') || Date.parse(m.created || '') || ctx.mtimeMs || 0),
    to: (c) => 'last_write: ' + (Number.isFinite(c.last_write) && c.last_write > 0 ? new Date(c.last_write).toISOString() : (c.created || nowIso())) },
]

/** 极简 frontmatter 解析：只认 key: value 一行一个，够用。 */
function parseCard(id, raw, mtimeMs = 0) {
  // Windows 编辑器（记事本 / VS Code 另存）会给整份文件换成 CRLF。不归一的话正则匹配不上，
  // 整张卡静默退化成默认值（weight 重置、tags/pinned/valid_until 全丢），不报错（2026-11-21 B16）。
  // BOM 也是同一类：记事本/部分导出工具会在文件头塞 \uFEFF，$/^ 就匹配不到 ---，整张卡退化成默认值（B1/A1）。
  raw = String(raw).replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n')
  const m = raw.match(/^---\n([\s\S]*?)\n---\n?([\s\S]*)$/)
  // 没有 frontmatter 的降级分支：last_hit 不能用 Date.now()——那样每读一次就给自己续一次命，
  // 永不衰减（2026-11-21 Kimi K11）。用文件改动时间当「最后一次被碰过」，两次读值相同。
  if (!m) return { id, kind: 'experience', source: 'self', tags: [], weight: 1, last_hit: Number(mtimeMs) || Date.now(), body: raw.trim() }
  const meta = {}
  for (const line of m[1].split('\n')) {
    const i = line.indexOf(':')
    if (i < 0) continue
    meta[line.slice(0, i).trim()] = line.slice(i + 1).trim().replace(/^["']|["']$/g, '')
  }
  const out = { id }
  for (const f of FIELDS) {
    const v = f.from(meta, { mtimeMs })
    if (f.optional && v === undefined) continue
    out[f.key] = v
  }
  out.body = (m[2] || '').trim()
  return out
}

// frontmatter 是行式格式：提交进来的换行能伪造一整行（title: "正常\nsuperseded_by: hacked"），
// 落盘前把单行字段统一压平（2026-11-21 千问复核 B1）。
// 裸 \r（老 Windows 工具、手改文件留下的）也要先归一成 \n，否则压平只认 \n、\r 留在行里，
// 读回时被 parseCard 的 \r\n? → \n 一换就变成真的换行，后半句直接被吃掉（2026-11-21 B3）。
const flat = (v) => String(v ?? '').replace(/\r\n?/g, '\n').replace(/\s*\n\s*/g, ' ⏎ ').trim()

// tag 是按「, 」拼成一行的：tag 自己带逗号/引号时会被拆成两个、或者被 parseCard 的剥引号吃掉。
// 写侧转义、读侧按转义拆；老卡没有反斜杠，行为不变（2026-11-21 A2）。
const TAG_ESCAPES = new Set([',', '"', "'", '\\'])
const escapeTag = (v) => flat(v).replace(/\\/g, '\\\\').replace(/,/g, '\\,').replace(/"/g, '\\"').replace(/'/g, "\\'")
const splitTags = (s) => {
  const txt = String(s ?? '')
  const out = []
  let cur = ''
  for (let i = 0; i < txt.length; i++) {
    const ch = txt[i]
    // 只对转义表里的字符认反斜杠：老卡里像 C:\\a 这种路径标签不该被吃掉一个字符。
    if (ch === '\\' && TAG_ESCAPES.has(txt[i + 1])) { cur += txt[++i]; continue }
    if (ch === ',') { out.push(cur.trim()); cur = ''; continue }
    cur += ch
  }
  out.push(cur.trim())
  return out.filter(Boolean)
}

function renderCard(card) {
  // 行序就是 FIELDS 的顺序；to 返回 null 表示这一行不写。
  const lines = ['---']
  for (const f of FIELDS) {
    const line = f.to(card)
    if (line !== null && line !== undefined) lines.push(line)
  }
  lines.push('---', card.body || '', '')
  return lines.join('\n')
}

/**
 * ④ 写前往返校验（2026-11-25，0.2.0）：render 出去再 parse 回来，结构性字段对不上就拒写。
 * 只比「读了会变形」的字段（title/kind/source/pinned/weight/tags/正文有无），不比正文全文——
 * 正文里的空格/换行由 parse 的 trim 归一，比全文会把正常内容判成坏写入。
 */
function roundTripProblems(card, rendered) {
  const back = parseCard(card.id, rendered, Date.now())
  const same = (a, b) => String(a ?? '') === String(b ?? '')
  const problems = []
  if (!same(back.title, card.title)) problems.push('title')
  if (!same(back.kind, card.kind || 'experience')) problems.push('kind')
  if (!same(back.source, card.source || 'self')) problems.push('source')
  // basis：坏值在 to 里写成 null（不落盘），读回来是空的——这里一比就露，写卡直接拒。
  // 别改成「先过滤成合法值再比」：那样坏值会被静默丢掉，正是 P04 那一课（0.2.0 加字段静默消失）。
  if (!same(back.basis, card.basis)) problems.push('basis')
  // owed_by 也是坏值在 to 里写成 null、读回来是空的——同一套「坏值不许静默消失」。
  if (!same(back.owed_by, card.owed_by)) problems.push('owed_by')
  if ((back.pinned === true) !== (card.pinned === true)) problems.push('pinned')
  if (Math.abs(Number(back.weight) - Number(card.weight)) > 0.001) problems.push('weight')
  const wantTags = card.tags || []
  if (back.tags.length !== wantTags.length || back.tags.some((t, i) => t !== wantTags[i])) problems.push('tags')
  if ((back.body === '') !== (String(card.body ?? '').trim() === '')) problems.push('body')
  return problems
}

/**
 * 有效依据：卡上写了就用写的；没写按 source 推导。
 * 推导放在读的人这一侧（注入行尾、将来的筛选），不写回卡——写回就等于替旧卡编出处（2026-12-05）。
 * 坏值也退回推导：card.basis 不在五档里时，别把它当成一档往外报。
 *
 * **现在产品代码零调用**（2026-12-05 关三复核点出，别当漏）：注入层只用下面的 derivedBasis
 * 判「该不该标」——标的是「与推导不同」的那几档，与推导相同的档行首已经说过了，不重复花 token。
 * 这个函数留给将来的筛选/展示；它不是死代码，但改注入行为时别以为它在生效。
 */
const derivedBasis = (source) => (source === 'owner' ? 'user_statement' : 'assistant_narration')
const effectiveBasis = (card) => (BASIS.includes(card?.basis) ? card.basis : derivedBasis(card?.source))

// 明确矛盾的组合（2026-12-05 关三复核提出）：source=self 却标「他说的」，注入行首行尾互相打架。
// 只拦真矛盾的两组：joint_agreement（一起定的）与 delegated_narration（他让我代说）两边都说得通，
// 多拦一条就把将来合法的写法堵死了。拦截在工具写入前做（index.js），这里只放表。
const BASIS_CONFLICT = {
  self: ['user_statement'],
  owner: ['assistant_narration', 'assistant_proposal'],
}

export { FIELDS, DUE_KINDS, VERIFY_PREFIX, BASIS, OWED_BY, KINDS, STATUS_NOTE_PREFIX, checkCommitment, checkOwnerEvidence, effectiveBasis, derivedBasis, BASIS_CONFLICT, 归一期限, DUE_AT_ERR }

// 因果链行尾的会话短 id（2026-12-06）：`session-aaaa1111-…` → `aaaa1111`。
// 只当一个「谁说的」记号用，别拿它当鉴权；取不到就返回空串，读侧照旧全放。
export function chainSidTag(sid) {
  const raw = String(sid || '').trim().replace(/^session-/, '')
  return raw ? raw.slice(0, 8) : ''
}

const CHAIN_SID_SUFFIX = /｜([0-9a-zA-Z]{4,16})\s*$/

/** 从一行因果链里取会话短 id；旧行没有就返回空串。 */
export function chainLineSid(line) {
  const m = CHAIN_SID_SUFFIX.exec(String(line || '').trim())
  return m ? m[1] : ''
}

export class HippocampusStore {
  constructor(dataDir = DEFAULT_DATA_DIR, heat = DEFAULT_HEAT) {
    this.dir = dataDir
    this.notesDir = join(dataDir, 'notes')
    this.heat = heat
    this.chainPath = join(dataDir, 'chain.txt')
    this.selfNotePath = join(dataDir, 'selfnote.jsonl')
    this.personaPath = join(dataDir, 'persona.json')
    this.rehearsalPath = join(dataDir, 'rehearsals.jsonl')
    this.compactionPath = join(dataDir, 'compactions.jsonl')
    this.tracePath = join(dataDir, 'trace.jsonl')
  }

  ensure() {
    // 0700 / 0600：库里是主人的私事，同机别的账户不该读得到（2026-11-20 复核）。
    mkdirSync(this.dir, { recursive: true, mode: 0o700 })
    mkdirSync(this.notesDir, { recursive: true, mode: 0o700 })
    if (!existsSync(this.chainPath)) writeFileSync(this.chainPath, '', { mode: 0o600 })
    if (!existsSync(this.selfNotePath)) writeFileSync(this.selfNotePath, '', { mode: 0o600 })
    if (!existsSync(this.rehearsalPath)) writeFileSync(this.rehearsalPath, '', { mode: 0o600 })
    if (!existsSync(this.compactionPath)) writeFileSync(this.compactionPath, '', { mode: 0o600 })
    if (!existsSync(this.tracePath)) writeFileSync(this.tracePath, '', { mode: 0o600 })
    if (!existsSync(this.personaPath)) {
      // 不能用 writeAtomic：setPersona 已经持着 persona 锁，再进 withLock 就是自己等自己，
      // 3 秒后抛「写锁超时」（persona.json 被删过之后第一次改人格必踩，2026-11-21 复核 P2）。
      // 这里只是「文件不存在就建」的幂等初始化，内容固定，多进程同时写也不会写坏。
      writeFileUnlocked(this.personaPath, JSON.stringify({ base: '', state: '', history: [] }, null, 1))
    }
  }

  // ── trace：注入/使用流水（只增不改，用来算漏斗）──────────────────────────
  // 和 rehearsals 分开：那边是「权重变了」，这边是「这次进过 / 用没用」。
  trace(entry) {
    this.ensure()
    try {
      appendFileSync(this.tracePath, `${JSON.stringify(entry)}\n`)
      return true
    } catch {
      // 记不上不能影响对话；返回 false 让调用方别把「漏记」当成「记过了」。
      return false
    }
  }

  traceSize() {
    try {
      return readFileSync(this.tracePath, 'utf8').split('\n').filter(Boolean).length
    } catch {
      return 0
    }
  }

  // 注入/使用各多少条：漏斗要两个数才看得出问题。
  traceCounts() {
    // 拆开记：A 级（主动查到）和 B 级（回复里提到）不是一种证据，混成一个数会误导。
    const out = { inject: 0, use: 0, useRecall: 0, useText: 0 }
    try {
      for (const line of readFileSync(this.tracePath, 'utf8').split('\n')) {
        if (!line) continue
        try {
          const entry = JSON.parse(line)
          if (entry.ev === 'inject') out.inject += 1
          else if (entry.ev === 'use') {
            out.use += 1
            if (entry.how === 'recall') out.useRecall += 1
            else if (entry.how === 'text') out.useText += 1
          }
        } catch { /* 坏行跳过 */ }
      }
    } catch { /* 文件还没生 */ }
    return out
  }

  // ── 记忆卡 ───────────────────────────────────────────────────────────────
  ids() {
    this.ensure()
    return readdirSync(this.notesDir).filter((f) => f.endsWith('.md')).map((f) => f.slice(0, -3))
  }

  get(id) {
    // 读路径不抛：非法 id 当成「没这张卡」，别让一个坏 id 把整轮注入打掉。
    // existsSync 之后文件可能被另一个进程删掉（Syncthing / 手工清理），readFileSync 会抛 ENOENT，
    // 所以这里整段 try/catch，不靠先探测（2026-11-21 #24）。
    if (!isSafeId(id)) return undefined
    const path = join(this.notesDir, `${id}.md`)
    try {
      const raw = readFileSync(path, 'utf8')
      return parseCard(id, raw, statSync(path).mtimeMs)
    } catch {
      return undefined
    }
  }

  /**
   * 写侧去重：找一张「同一件事刚记过」的卡。命中就返回它，让调用方补字段、加权重，不新建。
   * 判据（2026-11-11；复核后收紧了一次，宁可漏挡也别误挡）：
   *   正文指纹前 16 字必须相同（真的是同一句话），并且满足其一：
   *     ① 标题指纹相同；
   *     ② 标签集合相同（「ws:临海」这类宽标签下面本来就该有甲乙两条）。
   * 只认「正文一致」是关键：光标题一样挡不住「周四体检」→「周四体检取消，改周五」这种
   * 结论相反的新说法——那必须落成新卡（还可能标 conflict），不能被去重吞掉。
   * 只在 last_hit（退而 created）落在窗口内才挡；窗口外照常另记一条（旧事又说一遍要留痕）。
   */
  findRecentDupe({ tags = [], title = '', body = '' }, { withinMs = this.heat.dedupeWindowMs ?? 7 * 86_400_000, now = Date.now() } = {}) {
    const keyTags = [...tags].map((t) => String(t).trim()).filter(Boolean).sort().join('|')
    const head = title || String(body || '').split('\n')[0]
    const keyTitle = fingerprint(head)
    const keyBody = normalizeText(body)
    if (!keyBody) return undefined
    let best
    for (const card of this.all()) {
      // 死卡（被接替 / 过期）绝不能当去重目标：把新事实写进一张检索永远过滤掉的卡，
      // 等于隐身失忆，而工具还回 ok（2026-11-11 专业审查 P0-3）。
      if (isDead(card, now)) continue
      const created = Date.parse(card.created || '') || 0
      // 窗口锚「上次写这条」：召回把它翻热不该延长窗口，否则热卡永远可被合并。
      const fresh = card.last_write || created
      if (!fresh || now - fresh > withinMs) continue
      const cardBody = normalizeText(card.body)
      // 判据只有一条：整段正文归一化后完全相等。差一个字的都要落新卡（让 conflict 闸去管），
      // 曾经放宽到「前 16 字」和「相似度 0.9」，都被实测证明会吞掉改期/改口的新结论。
      if (cardBody !== keyBody) continue
      // 同正文还要对上标题或标签之一，才算同一件事被说了两遍。
      const sameTitle = keyTitle && keyTitle === fingerprint(card.title || String(card.body || '').split('\n')[0])
      const cardTags = [...(card.tags || [])].map((t) => String(t).trim()).filter(Boolean).sort().join('|')
      if (!sameTitle && !(keyTags && keyTags === cardTags)) continue
      // 命中多张时挑最新被想起的那张（readdir 顺序跟新旧无关，别把权重加给旧卡）。
      if (!best || fresh > best.fresh) best = { card, fresh }
    }
    return best?.card
  }

  /**
   * 找「相似但不完全相同」的老卡（11-14 复核建议）：正文二元组/分词相似度 + 标签/标题/标题实词有一项对得上。
   * 只用来给「合并/接替」建议，绝不拿它当去重目标——相似不等于同一件事，吞了就是改口。
   * 11-14 复核：真重复回测只有 0.10/0.50/0.50/找不到，0.72 的门槛等于永不触发；
   * 门槛改 0.5，另加「标题实词重合 ≥2」这条弱证据，窗口给它单独放宽到 14 天（跨周重复才是漏的大头）。
   */
  findSimilar({ tags = [], title = '', body = '' }, { withinMs = 14 * 86_400_000, now = Date.now(), minSim = 0.5 } = {}) {
    const keyBody = normalizeText(body)
    if (!keyBody) return undefined
    const keyTags = new Set(tags.map((t) => String(t).trim()).filter(Boolean))
    const head = title || String(body || '').split('\n')[0]
    const keyTitle = fingerprint(head)
    const keyTitleWords = new Set([...tokenize(head)].filter((t) => tokenWeight(t) >= 0.8))
    const tokenSet = new Set(tokenize(body))
    let best
    for (const card of this.all()) {
      if (isDead(card, now)) continue
      const fresh = card.last_write || Date.parse(card.created || '') || 0
      if (!fresh || now - fresh > withinMs) continue
      const cardTags = new Set((card.tags || []).map((t) => String(t).trim()).filter(Boolean))
      const sharedTag = [...keyTags].some((t) => cardTags.has(t))
      const sameTitle = keyTitle && keyTitle === fingerprint(card.title || String(card.body || '').split('\n')[0])
      // 标题实词撞上 2 个也算「像同一件事」：真重复里标题常常几乎一样，正文却改写得很散。
      const cardTitleWords = [...tokenize(card.title || '')].filter((t) => tokenWeight(t) >= 0.8)
      const sharedTitleWords = cardTitleWords.filter((t) => keyTitleWords.has(t)).length
      if (!sharedTag && !sameTitle && sharedTitleWords < 2) continue
      // 二元组对中文改写太脆（实测真改写只有 0.23），再用分词集合的 Jaccard 兜一层：近义改写的词面重合更高。
      const other = new Set(tokenize(card.body))
      let inter = 0
      for (const t of tokenSet) if (other.has(t)) inter += 1
      const jac = tokenSet.size && other.size ? inter / (tokenSet.size + other.size - inter) : 0
      const sim = Math.max(bigramSimilarity(keyBody, normalizeText(card.body)), jac)
      if (sim < minSim) continue
      if (!best || sim > best.sim) best = { card, sim: Number(sim.toFixed(3)) }
    }
    return best
  }

  /**
   * 写前分档（2026-11-16，A10②）：相似老卡不是「要不要合并」一个模糊建议，而是三档。
   *   redundant  ：同一件事、没有新词（也没有新 tag）→ 拦下不写，沿用老卡并 rehearse
   *   incremental：同主题、有新信息 → 照写新卡，正文标「补：老标题（id）」
   *   different  ：像但不沾（相似门槛都没过）→ 当普通新卡
   * 相似判据复用 findSimilar（minSim 0.5 + 共享 tag/同标题/标题实词 ≥2），但窗口跟去重一致取 7 天
   * （14 天窗口是「给建议」的，不是「拦下不写」的——超过 7 天同一句话本鲸要落一笔新账，这是 11-14 定下的）；
   * 「有没有新信息」只看正文实词差集 + 新 tag，不猜语义。别把「改写说法」当新信息——
   * 那样改口会被写成两张卡；也别把「加了细节」当冗余——那样细节永远进不来。
   */
  classifySimilar({ tags = [], title = '', body = '' }, { now = Date.now(), withinMs = this.heat.dedupeWindowMs ?? 7 * 86_400_000 } = {}) {
    const sim = this.findSimilar({ tags, title, body }, { now, withinMs })
    if (!sim) return { tier: 'different' }
    const oldWords = new Set([...tokenize(sim.card.body || '')].filter((t) => t.length >= 2))
    const newWords = [...new Set([...tokenize(body)].filter((t) => t.length >= 2))].filter((t) => !oldWords.has(t))
    const oldTags = new Set((sim.card.tags || []).map((t) => String(t).trim()).filter(Boolean))
    const newTags = tags.map((t) => String(t).trim()).filter(Boolean).filter((t) => !oldTags.has(t))
    const tier = newWords.length > 0 || newTags.length > 0 ? 'incremental' : 'redundant'
    return { tier, card: sim.card, sim: sim.sim, newWords: newWords.slice(0, 8), newTags }
  }

  put(card) {
    this.ensure()
    if (!card.id) throw new Error('card.id 必填')
    card = { ...card, id: assertSafeId(card.id) }
    const path = join(this.notesDir, `${card.id}.md`)
    // 「读 prev → 合并 → 写」必须在同一把锁里：原来 get 在锁外、写才进锁，
    // 两个进程各读到旧卡，后写的那个会把先写那个刚加的字段覆盖掉（2026-11-21 #17 实测 40/40 次丢 tags）。
    return withLock(path, () => {
      const prev = this.get(card.id)
      // 出处先保真（2026-12-12，A1 丙）：src_ws 记的是「这句话是谁写的」，不是「最后谁碰过」。
      // touch / 召回 / 补字段都会整卡回写一遍，prev 里有值就以磁盘为准，别让一次续写把出处窗口改掉。
      // 有 prev 就整对冻结：老卡本来没有 src_ws 的，续写也不会凭空长出来（「老卡一个字节都不多」得在续写路径上也成立）；
      // 有值的也不许被这次续写改掉，src_uid 同理——这两个字段记的是出处，不是「最后一次是谁碰的」。
      if (prev) card = { ...card, src_ws: prev.src_ws || '', src_uid: prev.src_uid || '' }
      // 约定卡写侧判据（2026-12-05，3.0 ①）：判据本身在 checkCommitment 里，index.js 也调它。
      const 约定问题 = checkCommitment(card, prev)
      if (约定问题) throw new Error(约定问题)
      // owner 断言要可核（2026-12-12，A1 甲）：判据只有一份，在 checkOwnerEvidence 里。
      // 这里是「直调 put」那条路（dream.js 等）；index.js 的两条写入路径各自再调一次，好在工具层给 ok:false。
      const 出处问题 = checkOwnerEvidence(card, prev, this)
      if (出处问题) throw new Error(出处问题)
      // kind 白名单（2026-12-06 第十轮，A 第一件）：上面 checkCommitment 里的 kind 回退只用来挑分支、
      // 不改写落盘值（:195 + :674 的 merged.kind || 'experience'），所以直调 store.put({ kind: 'bogus' })
      // 能原样落一张非法卡，召回 / 注入按 kind 分档时它静默落空，没人报错。
      // 只管显式传的（与 due_at 同口径）：老卡里已有的值靠 prev 继承，touch 整卡回写不该因此炸。
      // 空串算没传——index.js 的「清理后为空就不算指定 kind」也是这个口径，两条路别给出两种解释。
      const 给的kind = card.kind === undefined ? undefined : String(card.kind).trim()
      if (给的kind !== undefined && 给的kind !== '' && !KINDS.includes(给的kind)) {
        throw new Error('kind 只能是 ' + KINDS.join(' / ') + '；收到的是：' + 给的kind)
      }
      // links 悬空：链到不存在的 id 就是一条永远点不开的指针，宁可拒写（关三 c 条）。
      // 先过 isSafeId：形状就不合法的项（带换行、冒号、空格）不归这里管，交给 renderCard 的 flat 转义——
      // 那是另一条防线（B1 伪造 frontmatter），别抢它的活，也别让它替这条兜底。
      // 只在「这次真的动了链」时校验（2026-12-06，修只读复核第 3 条）：touch/召回是整卡回写，带着旧 links。
      // 被指向的卡一旦被 remove/归档，下一次 touch 就会因为一条旧账抛错，而 index.js 的召回段
      // （714–900）没有 try/catch —— 一次抛错整轮召回全废，记忆直接瞎。悬空链该在写链那一刻拦，
      // 不该在几天后由召回替它买单。链没变就不校验：那张卡没了是旧事实，不是这次写坏的。
      const 链变了 = card.links !== undefined && JSON.stringify(card.links || []) !== JSON.stringify(prev?.links || [])
      for (const 目标 of (链变了 && Array.isArray(card.links) ? card.links : [])) {
        const 目标id = String(目标 ?? '').trim()
        if (!isSafeId(目标id)) continue
        if (!existsSync(join(this.notesDir, `${目标id}.md`))) throw new Error('links 里的 id 不存在：' + 目标id + '（先把那张卡写出来）')
      }
      const merged = {
        ...prev,
        ...card,
        // tags/sourceIds/links 是数组字段；模型偶尔会传字符串，归一成数组，别让 renderCard 的 .map 崩掉。
        tags: Array.isArray(card.tags) ? card.tags : (card.tags == null ? (prev?.tags || []) : [String(card.tags)]),
        // ?? 只跳过 null/undefined，NaN 会原样穿透（写进 frontmatter 变成 "weight: NaN"）：
        // 缓存了一路的 NaN 最后会让这张卡既不算热也不算冷（2026-11-21 #25）。
        weight: Number.isFinite(card.weight) ? card.weight : (Number.isFinite(prev?.weight) ? prev.weight : this.heat.initialWeight),
        last_hit: Number.isFinite(card.last_hit) ? card.last_hit : (Number.isFinite(prev?.last_hit) ? prev.last_hit : Date.now()),
        // created 优先沿用旧卡（成卡时间一写定就不漂），其次取调用方传入的合法时间串，最后才是现在（2026-12-06）。
        created: prev?.created || 传入时刻(card.created) || nowIso(),
        // 只有明确传了 last_write 才算「写过」；touch/召回路径不传，窗口不会被召回延长。
        last_write: card.last_write ?? prev?.last_write ?? Date.now(),
      }
      // 约定卡到期（3.1，2026-12-05 主人定）：落卡时按 created 算 100 天。
      // 只补不覆盖：已写明 due_at 的不动（延期＝重新答应，该写新卡），非 commitment 卡一个字节不碰。
      // 放在 merged 之后而不是 checkCommitment 里：checkCommitment 只回答「能不能写」，不改 card（index.js 也调它，改了会两处各改一份）。
      if (merged.kind === 'commitment' && !merged.due_at) {
        const 补 = dueAtFrom(merged.created)
        if (补) merged.due_at = 补
      }
      // ④ 写前 dry-run（2026-11-25，0.2.0）：单行字段先压平、正文去首尾空白，再 render→parse 往返；
      // 对不上就抛错、不落盘（旧卡原样留着），别让坏写入安安静静成为事实。
      const norm = {
        ...merged,
        // render 会把 undefined 原样写成 "kind: undefined"，parse 回来就是个真字符串；先补默认值。
        kind: merged.kind || 'experience',
        source: merged.source || 'self',
        title: flat(merged.title),
        body: String(merged.body ?? '').trim(),
        tags: (merged.tags || []).map((t) => flat(t)),
      }
      const rendered = renderCard(norm)
      const problems = roundTripProblems(norm, rendered)
      if (problems.length > 0) {
        throw new Error(`写卡往返校验失败（${problems.join('、')}），已拒写，旧卡未动：${card.id}`)
      }
      // 覆盖前留旧版（2026-11-11 抄自「事件流水」思路）：只比内容字段，
      // touch 改的 weight/last_hit 不算改写，不会把 history 刷满。
      if (prev && contentChanged(prev, merged) && !this.saveHistory(prev)) {
        console.warn(`[huixiang] 覆盖前留旧版失败 ${merged.id}：这次覆盖无法回滚`)
      }
      writeFileUnlocked(path, rendered)
      return norm
    })
  }

  /** 把旧版落进 history/<id>/<时间>.md，误合并/误覆盖时能翻回去（trash 只救删除，救不了覆盖）。 */
  saveHistory(card) {
    try {
      const dir = join(this.dir, 'history', String(card.id))
      mkdirSync(dir, { recursive: true })
      // 同一毫秒存两次会撞名、后一份把前一份盖掉（2026-11-21 #26）：加 3 位随机尾巴，顺手 0600。
      const stamp = `${new Date().toISOString().replace(/[:.]/g, '-')}-${Math.random().toString(36).slice(2, 5)}`
      writeFileSync(join(dir, `${stamp}.md`), renderCard(card), { mode: 0o600 })
      // 每张卡最多留 20 个旧版，超了从最老的开始删。
      // 按 mtime 排，别按文件名字典序：随机尾巴大小写混排时 ZZZ 会被当成最老先删（2026-11-28 千问 3.8 C-2）。
      const files = readdirSync(dir)
        .filter((f) => f.endsWith('.md'))
        .map((f) => ({ f, at: statSync(join(dir, f)).mtimeMs || 0 }))
        .sort((a, b) => a.at - b.at)
        .map((x) => x.f)
      for (const f of files.slice(0, Math.max(0, files.length - 20))) rmSync(join(dir, f), { force: true })
      return true
    } catch (err) {
      // 留历史失败不能影响正事写入，但要出声：覆盖之后回滚不了（2026-11-28 必修⑬）。
      console.warn(`[huixiang] 留历史失败 ${card.id}：${err?.message || err}`)
      return false
    }
  }

  remove(id) {
    // id 直接拼路径：与 get/put 同口径校验，别让 ../ 把 notes 外的文件挪进 trash（2026-11-21 B4）。
    id = assertSafeId(id)
    const path = join(this.notesDir, `${id}.md`)
    const existed = existsSync(path)
    // 与 put/archive 同一条路径锁：删除和改写撞在同一个瞬间时，不能一个读旧值一个挪文件（2026-11-28）。
    const ok = withLock(path, () => this.removeUnlocked(id))
    // git 快照放到锁外：两次 execFileSync 各 timeout:5000 = 最坏持锁 10s，正好等于 lock.js 的 LOCK_STALE_MS，
    // 别的窗口会把这把锁判成过期抢走，删卡的 renameSync 就可能挪走对方刚写的新卡（2026-11-28 复核 MUST）。
    if (ok === true && existed) this.gitSnapshot(`删卡 ${id}`)
    return ok
  }

  removeUnlocked(id) {
    const path = join(this.notesDir, `${id}.md`)
    if (!existsSync(path)) return true
    // 不直接 rm：先挪进 trash/<日期>/，留一条退路（主人 2026-11-06 定的规矩，这里落成代码）。
    // 本地日期：UTC 日期在东八区会让「今天删的」跑进昨天/明天的桶（2026-11-21 #1）。
    const day = localDay(Date.now())
    const trashDir = join(this.dir, 'trash', day)
    mkdirSync(trashDir, { recursive: true })
    // 同日同 id 删→重建→再删会覆盖第一份回收副本（2026-12-06 第七轮，千问 M3）：archive 早就有 -2/-3 顺延，
    // trash 忘了。删掉的东西可能正是当天唯一的那份，不能悄悄盖掉。
    let file = `${id}.md`
    for (let n = 2; existsSync(join(trashDir, file)); n += 1) file = `${id}-${n}.md`
    renameSync(path, join(trashDir, file))
    return !existsSync(path)
  }

  /**
   * ④ 归档（2026-11-25，0.2.0）：卡从活库挪进 archive/<日期>/，原文不删，
   * 同时在 archive/index.jsonl 留一条**可检索指针**——归档后仍能按标题/标签/摘要找回来。
   */
  archive(id, { reason = '', supersededBy = '' } = {}) {
    id = assertSafeId(id)
    const path = join(this.notesDir, `${id}.md`)
    const ok = withLock(path, () => {
      if (!existsSync(path)) return false
      const card = this.get(id) || {}
      const day = localDay(Date.now())
      const dir = join(this.dir, 'archive', day)
      mkdirSync(dir, { recursive: true })
      // 同日同 id 再归档一次不能覆盖旧副本（2026-11-28 必修④）：副本按 -2/-3 顺延，指针里记文件名。
      let file = `${id}.md`
      for (let n = 2; existsSync(join(dir, file)); n += 1) file = `${id}-${n}.md`
      const normSummary = String(card.body || '').replace(/\s+/g, ' ').trim()
      const summary = normSummary.length > 120 ? `${safeCut(normSummary, 120)}…` : normSummary
      const pointer = {
        id,
        title: flat(card.title || safeCut(summary, 40)),
        kind: card.kind || 'experience',
        tags: card.tags || [],
        summary,
        at: nowIso(),
        reason: flat(reason),
        superseded_by: supersededBy || card.superseded_by || '',
        // 证据等级跟着卡走：指针只剩 summary 时，下游只能靠这两个字段判「主人亲口」还是「自己推的」（必修⑮）。
        source: card.source || '',
        source_date: card.source_date || '',
        file: join('archive', day, file),
      }
      const indexPath = join(this.dir, 'archive', 'index.jsonl')
      mkdirSync(join(this.dir, 'archive'), { recursive: true })
      // 先写指针、再挪卡：挪走却没索引＝卡凭空消失，热注入/便签/目录/召回一起搜不到（2026-11-28 必修①）。
      // 追加和失败回滚必须共用同一把 index 锁；否则回滚整份重写会盖掉并发窗口刚追加的指针。
      withLock(indexPath, () => appendFileSync(indexPath, `${JSON.stringify(pointer)}\n`, { mode: 0o600 }))
      try {
        renameSync(path, join(dir, file))
      } catch (err) {
        // 卡没挪成：把刚写的那行指针撤掉，别留一条指向空气的指针，然后把原始错误抛出去。
        try {
          // 读+写放进同一把 index 锁：锁外读、锁内写之间别的窗口追加的指针会被整份重写盖掉（2026-11-28 复核 CONCERN）。
          withLock(indexPath, () => {
            const lines = readFileSync(indexPath, 'utf8').split('\n').filter(Boolean)
            const keep = lines.filter((l) => {
              try {
                const e = JSON.parse(l)
                return !(e && e.id === id && e.at === pointer.at)
              } catch { return true }
            })
            writeFileUnlocked(indexPath, keep.length ? `${keep.join('\n')}\n` : '')
          })
        } catch { /* 撤指针失败也别盖掉原始错误 */ }
        throw err
      }
      return !existsSync(path)
    })
    // 快照出锁，理由同 remove()：别让两次 git 调用把锁拖过 LOCK_STALE_MS（2026-11-28 复核 MUST）。
    if (ok === true) this.gitSnapshot(`归档卡 ${id}`)
    return ok
  }

  /** 读归档指针索引；坏行跳过，不因为一行坏掉就整库搜不到。 */
  archiveIndex() {
    const path = join(this.dir, 'archive', 'index.jsonl')
    if (!existsSync(path)) return []
    const out = []
    for (const line of readFileSync(path, 'utf8').split('\n')) {
      const s = line.trim()
      if (!s) continue
      try {
        const v = JSON.parse(s)
        // 只收带 id 的对象：null / 数组 / 字符串会让下游 p.title 抛 TypeError，一行坏指针打挂整次召回（必修⑦）。
        if (v && typeof v === 'object' && !Array.isArray(v) && typeof v.id === 'string') {
          // tags 是手改/老版本写入时可能是字符串或数字，下游 (p.tags||[]).join 会抛 TypeError（2026-11-28 复核 CONCERN）。
          if (!Array.isArray(v.tags)) v.tags = v.tags ? [String(v.tags)] : []
          out.push(v)
        }
      } catch { /* 坏行跳过 */ }
    }
    return out
  }

  /** 危险动作后自动留一个版本快照（不是 git 仓库就安静跳过）。 */
  gitSnapshot(message) {
    try {
      if (!existsSync(join(this.dir, '.git'))) return false
      execFileSync('git', ['-C', this.dir, 'add', '-A'], { timeout: 5000, stdio: 'ignore' })
      execFileSync(
        'git',
        ['-C', this.dir, '-c', 'user.email=jingqi@local', '-c', 'user.name=jingqi', 'commit', '-qm', String(message || '快照')],
        { timeout: 5000, stdio: 'ignore' },
      )
      return true
    } catch {
      return false
    }
  }

  all() {
    return this.ids().map((id) => this.get(id)).filter(Boolean)
  }

  /** 被想起：衰减到此刻 + 加成，写回，并记一笔账（用进废退可回查）。 */
  touch(id, now = Date.now(), cue = '', { dedupeMs = 0 } = {}) {
    const card = this.get(id)
    if (!card) return undefined
    // 召回路径会传 dedupeMs：同一轮里同一张卡被召回多次时（实测 91ms 内加两次 +0.6），
    // 窗口内不重复加成、也不重复记账。直接调 touch 不带参数时行为不变。
    if (dedupeMs > 0) {
      this._lastTouch ||= new Map()
      // 只增不删会随「碰过的卡数」一直涨；超过 512 条时清掉 24 小时前的（2026-11-21 #22）。
      if (this._lastTouch.size > 512) {
        for (const [k, at] of this._lastTouch) if (now - at > 86_400_000) this._lastTouch.delete(k)
      }
      const prev = this._lastTouch.get(id) || 0
      if (now - prev < dedupeMs) return card
      this._lastTouch.set(id, now)
    }
    // 记账里的 from 用「活重量」：pinned 卡没有衰减，别在账本里给自己造一段假跌幅。
    const before = this.weigh(card, now)
    // pinned 的卡不走 rehearse：rehearse 先按天数衰减再加成，会把「200 天没碰的 pin」写成 0.6（复核实测），
    // 一旦哪天解钉，真实重量就只剩那点。这里只把 last_hit 推到现在、重量守在 pinWeight 以上。
    const next = card.pinned === true ? null : rehearse(card.weight, card.last_hit, now, this.heat, card)
    const weight = next ? next.weight : Math.min(this.heat.maxWeight, Math.max(this.heat.pinWeight ?? this.heat.maxWeight, card.weight))
    const lastHit = next ? next.lastHit : now
    const saved = this.put({ ...card, weight, last_hit: lastHit })
    this.logRehearsal({ id, from: before, to: this.weigh(saved, now), cue, at: now })
    return saved
  }

  // ── 用进废退的账本 ──────────────────────────────────────────────────────
  logRehearsal({ id, from = 0, to = 0, cue = '', at = Date.now() }) {
    // 记账是旁路：磁盘满 / 目录只读 / 权限错都不该把这一轮召回整条打掉（2026-11-21 #27）。
    try {
      this.ensure()
      const line = JSON.stringify({
        at: new Date(at).toISOString(),
        id,
        from: Number(Number(from).toFixed(3)),
        to: Number(Number(to).toFixed(3)),
        cue: safeCut(String(cue || ''), 60),
      })
      appendFileSync(this.rehearsalPath, `${line}\n`, { mode: 0o600 })
      return true
    } catch {
      return false
    }
  }

  /** id → 被想起过几次。按文件大小做增量：每次 hc_recall 都全读只增文件会一路变慢（Kimi K5）。 */
  rehearsalsMap() {
    this.ensure()
    const cache = this._rehearsalCache || (this._rehearsalCache = { size: 0, map: new Map() })
    let size = 0
    try {
      size = statSync(this.rehearsalPath).size
    } catch {
      return new Map(cache.map)
    }
    if (size === cache.size) return new Map(cache.map)
    if (size < cache.size) {
      // 被截断/轮转过：缓存作废，从头再算，别把旧账留在脑子里。
      cache.size = 0
      cache.map = new Map()
    }
    let text = ''
    try {
      const fd = openSync(this.rehearsalPath, 'r')
      try {
        const buf = Buffer.alloc(size - cache.size)
        const read = readSync(fd, buf, 0, size - cache.size, cache.size)
        text = buf.subarray(0, read).toString('utf8')
      } finally {
        closeSync(fd)
      }
    } catch {
      return new Map(cache.map)
    }
    // 只吃完整行；末尾那半行留到下次（追加是原子的，但读到的时候可能正写着）。
    const cut = text.lastIndexOf('\n')
    if (cut < 0) return new Map(cache.map)
    for (const raw of text.slice(0, cut).split('\n').filter(Boolean)) {
      let entry
      try { entry = JSON.parse(raw) } catch { continue }
      cache.map.set(entry.id, (cache.map.get(entry.id) || 0) + 1)
    }
    cache.size += Buffer.byteLength(text.slice(0, cut + 1))
    return new Map(cache.map)
  }

  // ── 原话流水（只增不改，回查证据用）───────────────────────────────────────
  appendStream(payload) {
    this.ensure()
    return appendStream(this, payload)
  }

  searchStream(cue, opts = {}) {
    this.ensure()
    return searchStream(this, cue, opts)
  }

  streamSize() {
    this.ensure()
    return streamSize(this)
  }

  streamFirstAt() {
    this.ensure()
    return streamFirstAt(this)
  }

  streamFirstKey() {
    this.ensure()
    return streamFirstKey(this)
  }

  /** 行数 + 首行指纹一次读：autoDream 每条消息都各读一遍 7MB 的 stream，太贵（2026-11-28 必修⑭）。 */
  streamStats() {
    this.ensure()
    // 一次读算完三样（原来 streamSize/streamFirstKey/streamFirstAt 各整读一遍，7MB 上等于三遍全读）。
    return streamStatsOf(this)
  }

  /** 交接只念一轮：记「这个会话的这份交接（按交接时间）已经注入过」。
   *  只写不读的反例是归档；反过来「读了每轮都念」也是噪声（2026-11-28 复核 CONCERN）。
   *  记不住（写失败）时返回 true，宁可多念一遍也不吞掉交接。 */
  markHandoverShown(sid, at) {
    this.ensure()
    const path = join(this.dir, 'handover.seen.json')
    const key = String(sid || '')
    const stamp = String(at || '')
    if (!key || !stamp) return true
    try {
      return withLock(path, () => {
        let map = {}
        try { map = readJson(path, {}) || {} } catch { map = {} }
        if (map[key] === stamp) return false
        map[key] = stamp
        const keys = Object.keys(map)
        if (keys.length > 50) for (const k of keys.slice(0, keys.length - 50)) delete map[k]
        try { writeFileUnlocked(path, JSON.stringify(map, null, 1)) } catch { /* 写不进就退回每轮念 */ }
        return true
      })
    } catch { return true }
  }

  // ── 按量做梦的记忆点：上次梦到 stream 第几行、什么时候（2026-11-12）──────
  dreamState() {
    this.ensure()
    return readJson(join(this.dir, 'dream.state.json'), null)
  }

  setDreamState(state) {
    this.ensure()
    writeAtomic(join(this.dir, 'dream.state.json'), JSON.stringify({ ...state }, null, 1))
    return state
  }

  // ── 折叠交接（0.2.0 第 17 条，2026-11-25）：被压掉那一刻留一句第一人称 ───────
  // 只记机械能拿到的：折叠区间、最后两句链尾、原文在哪。不猜「下一步打算」——
  // 猜出来的打算会变成下一轮的假记忆，比没有更糟。
  handoverPath(at = Date.now()) {
    return join(this.dir, 'handover', `${String(localDay(at)).slice(0, 7)}.md`)
  }

  appendHandover(text, { at = Date.now(), sid = '' } = {}) {
    let body = ''
    // 两种调用都认：字符串正文（老调用），或 { at, sid, lines }（折叠钩子传结构化内容）。
    if (text && typeof text === 'object') {
      at = Number(text.at) || at
      sid = String(text.sid || sid || '')
      const lines = Array.isArray(text.lines) ? text.lines : [text.text || '']
      body = lines.map((l) => String(l || '').trim()).filter(Boolean).join('\n')
    } else {
      body = String(text || '').trim()
    }
    if (!body) return null
    const p = this.handoverPath(at)
    mkdirSync(join(this.dir, 'handover'), { recursive: true, mode: 0o700 })
    const d = new Date(at)
    const hh = String(d.getHours()).padStart(2, '0')
    const mm = String(d.getMinutes()).padStart(2, '0')
    // 抬头带 sid：一个库被几个窗口共用，消费端要能只取本会话那一段。
    appendFileSync(p, `\n## ${localDay(at)} ${hh}:${mm}${sid ? ` · ${sid}` : ''}\n${body}\n`, { mode: 0o600 })
    return p
  }

  /** 交接的消费端：取最近一次折叠留下的那几句（可按 sid 过滤）。只写不读等于白写（2026-11-28 必修⑫）。 */
  lastHandover(sid = '') {
    this.ensure()
    const dir = join(this.dir, 'handover')
    if (!existsSync(dir)) return null
    let files = []
    try {
      files = readdirSync(dir).filter((f) => /^\d{4}-\d{2}\.md$/.test(f)).sort().reverse().slice(0, 2)
    } catch { return null }
    const want = String(sid || '')
    for (const f of files) {
      let raw = ''
      try { raw = readFileSync(join(dir, f), 'utf8') } catch { continue }
      const blocks = raw.split(/^## /m).slice(1)
      for (let i = blocks.length - 1; i >= 0; i -= 1) {
        const parts = blocks[i].split('\n')
        const m = /^(\d{4}-\d{2}-\d{2} \d{2}:\d{2})(?: · (.*))?$/.exec(String(parts[0] || '').trim())
        if (!m) continue
        const bsid = String(m[2] || '').trim()
        if (want && bsid !== want) continue
        return { at: m[1], sid: bsid, text: parts.slice(1).join('\n').trim() }
      }
    }
    return null
  }

  // ── 折叠自知：刚被压掉多少，这是本鲸自己记的账 ──────────────────────────
  recordCompaction({ tokens = 0, seqStart = null, seqEnd = null, sid = '', at = Date.now() } = {}) {
    this.ensure()
    const entry = {
      at: new Date(at).toISOString(),
      tokens: Number(tokens) || 0,
      seqStart: seqStart ?? null,
      seqEnd: seqEnd ?? null,
      // 账要带会话归属（P3）：一个库被好几个窗口共用，不带 sid 的话
      // 每个窗口装配时都会念到「别的窗口刚被压掉多少」。
      ...(sid ? { sid: String(sid) } : {}),
    }
    // 幂等：同一段被折叠两次（重放）只记一笔（2026-12-05，3.0 第③件）。
    // 判据：同 sid、seqStart/seqEnd 都有效且严格相等 → 视为重放，返回旧的那笔、不追加。
    // 查-写不是原子的：并发时最多多记一条，不丢记录——宁可多一条，也不能少一条。
    // 查重和追加必须在同一把锁里：并发重放若都先查到「没有」再各追加一遍，会多记一条。
    return withLock(this.compactionPath, () => {
      const replay = this.findCompaction(entry.sid, entry.seqStart, entry.seqEnd)
      // 返回值带 replay 标记（只加在返回值，不落盘）：调用方据此跳过「一次性的副作用」——
      // 账幂等了、交接没幂等，重放就会把同一次折叠抄两遍（2026-12-05 必修⑥）。
      if (replay) return { ...replay, replay: true }
      appendFileSync(this.compactionPath, `${JSON.stringify(entry)}\n`)
      return entry
    })
  }

  /** 找同一段已经记过的那笔（重放判据）。只读尾部；读不了当没有，别把记账户打掉。 */
  findCompaction(sid, seqStart, seqEnd) {
    // 键的写法（2026-12-06，修只读复核第 4 条）：
    //   ① 0 是合法序号（会话第一段就可能 0–5），原写法 `!seqStart` 把它当「没有键」直接早退 ——
    //      短段重放两次就记两笔、交接抄两遍，幂等键恰在最该生效的地方失效。
    //   ② 数字 20 与字符串 '20' 原比较用 ===，永假；同一段从事件（数字）和配置（字符串）两条路
    //      传进来就认不出。键不是数字，是「这段是哪个区间」——按字符串归一。
    const s0 = seqStart === null || seqStart === undefined || seqStart === '' ? '' : String(seqStart)
    const s1 = seqEnd === null || seqEnd === undefined || seqEnd === '' ? '' : String(seqEnd)
    if (!sid || s0 === '' || s1 === '') return null
    let lines = []
    try {
      lines = tailLines(this.compactionPath, COMPACTION_SCAN_LINES)
    } catch {
      return null
    }
    const want = String(sid)
    for (let i = lines.length - 1; i >= 0; i--) {
      let e = null
      try {
        e = JSON.parse(lines[i])
      } catch {
        continue
      }
      if (!e) continue
      if (e.sid !== want) continue
      if (String(e.seqStart ?? '') === s0 && String(e.seqEnd ?? '') === s1) return e
    }
    return null
  }

  /** 只看本会话最后一次折叠。sid 为空时（hc_status 这类自己看账）退回最新一条。 */
  lastCompaction(sid = '') {
    this.ensure()
    // 只读尾部：折叠账只增不改，每轮注入都全读会一路变慢（2026-11-21 Kimi K5）；
    // 文件被换成目录/读不了时返回 null，别让「看上次折叠」把整轮注入打掉（K6）。
    let lines = []
    try {
      lines = tailLines(this.compactionPath, COMPACTION_SCAN_LINES)
    } catch {
      return null
    }
    if (lines.length === 0) return null
    const want = String(sid || '')
    for (let i = lines.length - 1; i >= 0; i--) {
      let e = null
      try {
        e = JSON.parse(lines[i])
      } catch {
        continue
      }
      if (!e) continue
      if (!want) return e
      if (e.sid === want) return e
    }
    return null
  }

  /** 只读地看此刻的重量，不写盘（pinned 的卡不走衰减）。 */
  weigh(card, now = Date.now()) {
    return liveWeightOf(card, now, this.heat)
  }

  // ── 因果链（BV1VqxW6xEJx）：压缩不掉的那一段 ─────────────────────────────
  appendChain(role, text, opts = {}) {
    this.ensure()
    const stamp = opts.at || nowIso()
    const who = role === 'owner' ? '主人' : '本鲸'
    const maxChars = opts.maxChars ?? 200
    const flatText = String(text || '').replace(/\s+/g, ' ').trim()
    const clean = flatText.length > maxChars ? `${safeCut(flatText, maxChars)}…` : flatText
    if (!clean) return
    // 归属（2026-12-06）：多窗口共用一份链，行尾挂本会话短 id，注入时才能只留本窗说的话；
    // 旧行没这截尾巴 → 读侧当「无归属」单独标，不当成本窗说的（主人 12-06 定）。
    const tag = chainSidTag(opts.sid)
    const suffix = tag ? `｜${tag}` : ''
    writeFileSync(this.chainPath, `${stamp} ${who}: ${clean}${suffix}\n`, { flag: 'a' })
  }

  /** 只取本会话的因果链行：无标记的旧行也留着（历史），别窗的行丢掉（2026-12-06 复核第①条漏网）。 */
  chainTailFor(sid, lines = 20) {
    // 先把 n 收成非负整数（2026-12-06 复核第 2 轮驳回①：n=0/负数时 slice(-0)=slice(0) 会把整窗倒回去）。
    const n = Number.isFinite(Number(lines)) ? Math.max(0, Math.trunc(Number(lines))) : 20
    if (n === 0) return []
    const tag = chainSidTag(sid)
    if (!tag) return this.chainTail(n)
    // 回看窗口按 20 倍放宽：别窗刷屏时，本会话的行不能整段落在窗口外（复核②轮 ③ 的风险）。
    const raw = this.chainTail(Math.max(n * 20, 200))
    // 先定留哪几行（本会话优先占位，旧行只吃剩余席位），再按链上原顺序输出——
    // 旧行一律拼在最前面会把时间序打乱（2026-12-06 复核第 3 轮 ③）。
    const mineIdx = []
    const legacyIdx = []
    raw.forEach((line, i) => {
      const s = chainLineSid(line)
      if (!s) legacyIdx.push(i)
      else if (s === tag) mineIdx.push(i)
    })
    const mineKeep = new Set(mineIdx.slice(-n))
    const spare = n - mineKeep.size
    const legacyKeep = new Set(spare > 0 ? legacyIdx.slice(-spare) : [])
    return raw.filter((_, i) => mineKeep.has(i) || legacyKeep.has(i))
  }

  chainTail(lines = 20) {
    this.ensure()
    // 负数会被 slice 当成「从尾部倒数」的反面（slice(-5) 是 slice(5)？不，slice(5) 是去掉前 5 行），
    // 传 -5 原本返回除前 5 行外的全部，注入会撑爆（2026-11-21 #34）。
    const n = Number.isFinite(Number(lines)) ? Math.max(0, Math.trunc(Number(lines))) : 20
    if (n === 0) return []
    // 每轮注入都要取一次因果链尾；长跑几年这台文件会到几 MB，只拿最后 20 行却读全文件
    // 会随年月线性变慢（2026-11-21 #23）。tailLines 负责尾读 + 半行 + 不够退全读（K5 复用一份实现）。
    try {
      return tailLines(this.chainPath, n)
    } catch {
      // 文件被换成目录/权限变了（Kimi K6）：少注入几行，也别把整轮注入打掉。
      return []
    }
  }

  chainSize() {
    this.ensure()
    // 只数换行，不把整个文件读成字符串：链会一直长，计数不该跟着变慢（Kimi K5）。
    try {
      const size = statSync(this.chainPath).size
      if (!size) return 0
      const fd = openSync(this.chainPath, 'r')
      try {
        const buf = Buffer.alloc(256 * 1024)
        let pos = 0
        let n = 0
        for (;;) {
          const read = readSync(fd, buf, 0, buf.length, pos)
          if (read <= 0) break
          for (let i = 0; i < read; i += 1) if (buf[i] === 0x0a) n += 1
          pos += read
        }
        return n
      } finally {
        closeSync(fd)
      }
    } catch {
      return 0
    }
  }

  // ── 自我笔记（限 40 条，满了挤掉最旧的）──────────────────────────────────
  addSelfNote(text, at = nowIso()) {
    this.ensure()
    // 读全文件 → 追加 → 整文件重写，必须整体在锁里：两个进程各读到旧文件时会互相覆盖（2026-11-21 #20）。
    return withLock(this.selfNotePath, () => {
      const all = this.selfNotes()
      all.push({ at, text: String(text).trim() })
      const kept = all.slice(-SELF_NOTE_CAP)
      // 整文件重写必须原子：写一半被杀，下次 selfNotes() 解析就炸，而它每轮都会被注入。
      writeFileUnlocked(this.selfNotePath, kept.map((n) => JSON.stringify(n)).join('\n') + '\n')
      return { kept: kept.length, cap: SELF_NOTE_CAP }
    })
  }

  selfNotes() {
    this.ensure()
    // 每轮都注入；文件被换成目录/读不了时返回空数组，别把整轮打掉（Kimi K6）。
    let raw = ''
    try {
      raw = readFileSync(this.selfNotePath, 'utf8')
    } catch {
      return []
    }
    return raw
      .split('\n')
      .filter(Boolean)
      .flatMap((l) => {
        try {
          return [JSON.parse(l)]
        } catch {
          return [] // 坏行跳过，别让一行坏数据毁掉每轮注入
        }
      })
  }

  // ── 人格：底色 + 当前状态（跨会话，状态带历史）───────────────────────────
  persona() {
    this.ensure()
    // 2026-11-14 审查（中）：坏 JSON 以前静默退成空人格——底色整段消失，还没人知道。
    // 现在留一份坏文件、打一行警告，再退默认值；之后 setPersona 覆盖时至少能从 .bad-* 里找回底色。
    try {
      const parsed = JSON.parse(readFileSync(this.personaPath, 'utf8'))
      if (parsed && typeof parsed === 'object') return parsed
      throw new Error('persona.json 不是对象')
    } catch (err) {
      try {
        // 固定文件名、只备一次：坏文件没修好之前每轮装配都会走到这里，按时间戳命名会堆出一串备份。
        const bad = `${this.personaPath}.bad`
        if (!existsSync(bad)) writeFileSync(bad, readFileSync(this.personaPath))
        console.warn(`[cyber-hippocampus] persona.json 解析失败，原始文件留在 ${bad}：`, err?.message || err)
      } catch { /* 连备份都失败就只打日志 */ }
      return { base: '', state: '', history: [] }
    }
  }

  setPersona({ base, state, note = '' } = {}) {
    // 读 → 改 → 写整体加锁：两个窗口同时改人格时，后写的会把前一次的状态连同它的历史一起盖掉（2026-11-21 #21）。
    return withLock(this.personaPath, () => {
      const p = this.persona()
      if (typeof base === 'string' && base.trim()) p.base = base.trim()
      if (typeof state === 'string' && state.trim() && state.trim() !== p.state) {
        if (p.state) p.history.push({ at: nowIso(), state: p.state, note: String(note).slice(0, 200) })
        p.state = state.trim()
      }
      p.history = (p.history || []).slice(-30)
      writeFileUnlocked(this.personaPath, JSON.stringify(p, null, 1))
      return p
    })
  }
}

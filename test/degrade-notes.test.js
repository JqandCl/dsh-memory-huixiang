import { test } from 'node:test'
import assert from 'node:assert/strict'
import { renderSnapshot } from '../lib/prompt.js'

// 批零（2026-12-05）：降级静默三处 —— 让每一次「少给了东西」都自己举手。
// 每一条都先在旧代码上跑出红，再接 lib/prompt.js 的改动。

const FIXED_NOW = Date.UTC(2026, 10, 19)
const NO_LOG = '/tmp/hc-no-such-compression-log'

const stubStore = (over = {}) => ({
  persona: () => ({ base: '底色一行。', state: '状态一行。' }),
  chainTail: () => [
    '2026-11-19T00:00:00.000Z 主人: 一',
    '2026-11-19T00:01:00.000Z 本鲸: 二',
    '2026-11-19T00:02:00.000Z 主人: 三',
    '2026-11-19T00:03:00.000Z 本鲸: 四',
    '2026-11-19T00:04:00.000Z 主人: 五',
  ],
  selfNotes: () => [],
  lastCompaction: () => null,
  all: () => [],
  ...over,
})

const baseArgs = (store, over = {}) => ({
  store, hot: [], briefs: [], catalog: [], catalogTotal: 0, totalCards: 9,
  chainLines: 12, now: FIXED_NOW, compressionLog: NO_LOG, ...over,
})

const withCap = (cap, fn) => {
  const old = process.env.HC_SNAPSHOT_MAX_CHARS
  process.env.HC_SNAPSHOT_MAX_CHARS = String(cap)
  try { return fn() } finally {
    if (old === undefined) delete process.env.HC_SNAPSHOT_MAX_CHARS
    else process.env.HC_SNAPSHOT_MAX_CHARS = old
  }
}

const brief = (id, title, over = {}) => ({ id, title, source: 'self', live_weight: 0.7, conflict: false, valid_until: '', ...over })
const cat = (id, title, pinned = false) => ({ id, title, pinned })

const LONGS = [
  brief('L1', '这是一条非常非常长的便签标题用来把整行撑过六十个字的门槛哦真的特别长', {
    conflict: true, valid_until: '2099-12-31', live_weight: 0.8,
  }),
  brief('L2', '第二条便签', { live_weight: 0.7 }),
]

// 用例①：只把便签截短、一条没丢 —— 原来这里 warn 是空的，等于静默丢字。
test('批零① 只 shrink 不丢时也要出声：报「便签有 N 条被截短」', () => {
  const store = stubStore()
  const full = renderSnapshot(baseArgs(store, { briefs: LONGS, catalog: [cat('c1', '目录一', true)] }))
  const stats = {}
  const text = withCap(full.length - 3, () => renderSnapshot(baseArgs(store, { briefs: LONGS, catalog: [cat('c1', '目录一', true)], stats })))
  // 警示行本身也占预算，加完之后可能顺势走到 truncate（宁可再切一点正文）——所以只要求「至少截过短」
  assert.ok(stats.degraded === 'shrink' || stats.degraded === 'truncate', '应至少置 shrink；实际 ' + stats.degraded)
  assert.match(stats.warn, /便签有 \d+ 条被截短/, 'shrink 时 warn 应报便签被截短；实际 warn=' + JSON.stringify(stats.warn))
  assert.ok(text.endsWith(stats.warn), '警示行应贴在快照末尾；实际结尾=' + JSON.stringify(text.slice(-60)))
})

// 用例②：因果链让位（还没到截断）—— 原来 degraded 仍是 false、warn 空、日志也不打，第三处静默。
test('批零② 只让位不截断时也要出声：报「因果链让位 N 行」', () => {
  const store = stubStore()
  const full = renderSnapshot(baseArgs(store, { chainLines: 5 }))
  let hit = null
  for (let d = 1; d <= 200 && !hit; d += 1) {
    const stats = {}
    withCap(full.length - d, () => renderSnapshot(baseArgs(store, { chainLines: 5, stats })))
    if (stats.degraded === false && /因果链让位 \d+ 行/.test(stats.warn)) hit = stats
  }
  assert.ok(hit, '扫了 200 个 cap 都没找到「只让位、不截断、且报了让位行数」的点；说明让位仍静默')
})

// 用例③：快照数据源读不出来（不是空）—— 原来分不出「本来就没有」与「读坏了」。
test('批零③ 源读不出来要出声，且只报 basename 不带全路径', () => {
  const stats = {}
  renderSnapshot(baseArgs(stubStore(), { brokenSources: ['/root/.dsh/cyber-hippocampus/notes/2026-12.md'], stats }))
  assert.match(stats.warn, /2026-12\.md 读不出来/, '源读失败时 warn 应点名哪个文件；实际 warn=' + JSON.stringify(stats.warn))
  assert.ok(!stats.warn.includes('/root/'), '注入里不许带全路径；实际 warn=' + JSON.stringify(stats.warn))
})

// 用例④：多档同时发生要封顶，注入尾部每轮都付。
test('批零④ 多条同时最多列三条，其余折成「等 N 项」', () => {
  const stats = {}
  renderSnapshot(baseArgs(stubStore(), { brokenSources: ['a.md', 'b.md', 'c.md', 'd.md'], stats }))
  const semis = (stats.warn.match(/；/g) || []).length
  assert.equal(semis, 3, '四条应折成「三条 + 等 1 项」共四段三逗号；实际 warn=' + JSON.stringify(stats.warn))
  assert.match(stats.warn, /等 1 项/, '被折掉的应写成「等 1 项」；实际 warn=' + JSON.stringify(stats.warn))
  assert.ok(!stats.warn.includes('d.md'), '第四条不该单独列出；实际 warn=' + JSON.stringify(stats.warn))
})

// 用例⑤（回归保护）：drop 的文案一字不动，且不许把 shrink 那句捎上（便签都丢了，再报截短是噪音）。
test('批零⑤ 回归：drop 时文案一字不变', () => {
  const stats = {}
  // 老用例的 store 只有两行因果链；这里跟着缩，否则丢完便签还会截断成 truncate
  const short = stubStore({ chainTail: () => ['2026-11-19T00:00:00.000Z 主人: 你好', '2026-11-19T00:01:00.000Z 本鲸: 在。'] })
  withCap(396, () => renderSnapshot(baseArgs(short, {
    briefs: LONGS,
    catalog: [cat('c1', '目录一', true), cat('c2', '目录二'), cat('c3', '目录三')],
    catalogTotal: 7, stats,
  })))
  assert.equal(stats.degraded, 'drop')
  assert.equal(stats.warn, '⚠️ 注入不完整：便签 0/2、目录 3/3（本鲸自己知道）')
})

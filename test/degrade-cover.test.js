import { test } from 'node:test'
import assert from 'node:assert/strict'
import { renderSnapshot } from '../lib/prompt.js'

// 2026-12-05 21:4x：封面模式（injectStyle: cover）下「目录 0/130」是误报。
// 配置 /root/.dsh/profiles/web/cordis.patch.yml:161 是 injectStyle: cover，本来就不摊目录、只给一行封面；
// lib/prompt.js:405 的 catalogCut 没排除 coverOnly ⇒ 恒真，每轮都在尾巴上喊「目录 0/130」。
// 这一组四条，第 1 条在旧代码上必红，后三条是保护它别把真话一起吞掉。
//
// 关于「0」：第 1 条断言 warn === ''。它成立的前提是同一条命令里扫过这几件事——
//   扫了什么：renderSnapshot 一次完整渲染（cover 模式、catalog 3 条、便签 2 条、预算默认 9000）；
//   什么时候：2026-12-05 21:47 CST；
//   什么方法：stats.warn 逐字取等、stats.degraded 取等、正文里 grep「注入不完整」零命中。
// 三句答不上就不该写「0」，这是坑速查第 82 条的活。

const FIXED_NOW = Date.UTC(2026, 10, 19)
const NO_LOG = '/tmp/hc-no-such-compression-log'

const stubStore = (over = {}) => ({
  persona: () => ({ base: '底色一行。', state: '状态一行。' }),
  chainTail: () => [
    '2026-11-19T00:00:00.000Z 主人: 一',
    '2026-11-19T00:01:00.000Z 本鲸: 二',
  ],
  selfNotes: () => [],
  lastCompaction: () => null,
  all: () => [],
  ...over,
})

const baseArgs = (store, over = {}) => ({
  store, hot: [], briefs: [], catalog: [], catalogTotal: 0, totalCards: 9,
  chainLines: 12, now: FIXED_NOW, compressionLog: NO_LOG, stats: null, ...over,
})

const withCap = (cap, fn) => {
  const old = process.env.HC_SNAPSHOT_MAX_CHARS
  process.env.HC_SNAPSHOT_MAX_CHARS = String(cap)
  try { return fn() } finally {
    if (old === undefined) delete process.env.HC_SNAPSHOT_MAX_CHARS
    else process.env.HC_SNAPSHOT_MAX_CHARS = old
  }
}

const brief = (id, title) => ({ id, title, source: 'self', live_weight: 0.7, conflict: false, valid_until: '' })
const cat = (id, title, pinned = false) => ({ id, title, pinned })

const CATALOG = [cat('c1', '目录一', true), cat('c2', '目录二'), cat('c3', '目录三')]
const BRIEFS = [brief('b1', '便签一'), brief('b2', '便签二')]

// 用例①（红）：cover 模式、目录一条没被砍（压根不摊），不该报「目录 0/3」。
test('封面模式① 目录本来就不摊，不该报「目录 0/N」', () => {
  const stats = {}
  const text = renderSnapshot(baseArgs(stubStore(), {
    style: 'cover', coverCards: CATALOG, catalog: CATALOG, catalogTotal: 3, briefs: BRIEFS, stats,
  }))
  assert.equal(stats.warn, '', 'cover 模式下便签没丢、目录不摊，warn 应为空；实际 warn=' + JSON.stringify(stats.warn))
  assert.equal(stats.degraded, false, 'degade 应保持 false；实际 ' + stats.degraded)
  assert.ok(!text.includes('注入不完整'), '正文里不该出现「注入不完整」；实际结尾=' + JSON.stringify(text.slice(-80)))
})

// 用例②（保护）：非 cover 模式目录真被砍，仍要报条数——别为了修①把真话一起关了。
test('封面模式② 非 cover 时目录真被砍仍报条数', () => {
  // 目录要足够长（真实目录 130 条）才会被预算砍到；3 条标题在 410 字全文里永远放得下，测不出这档。
  const BIG = Array.from({ length: 40 }, (_, i) => cat('d' + i, '目录条目第' + i + '条'))
  const full = renderSnapshot(baseArgs(stubStore(), { catalog: BIG, catalogTotal: 40, briefs: BRIEFS }))
  let hit = null
  for (let cap = full.length; cap >= 200 && !hit; cap -= 3) {
    const stats = {}
    withCap(cap, () => renderSnapshot(baseArgs(stubStore(), { catalog: BIG, catalogTotal: 40, briefs: BRIEFS, stats })))
    const m = /目录 (\d+)\/40/.exec(stats.warn)
    if (m && Number(m[1]) < 40) hit = stats.warn
  }
  assert.ok(hit, '把预算从 ' + full.length + ' 压到 200 都没出现「目录 N/40（N<40）」；说明目录被砍又变静默了')
})

// 用例③（保护）：cover 模式下便签被丢，仍要报——便签是真少给了，与封面无关。
test('封面模式③ cover 下便签被丢仍报条数', () => {
  const full = renderSnapshot(baseArgs(stubStore(), { style: 'cover', coverCards: CATALOG, catalog: CATALOG, catalogTotal: 3, briefs: BRIEFS }))
  let hit = null
  for (let d = 1; d <= 400 && !hit; d += 1) {
    const stats = {}
    withCap(full.length - d, () => renderSnapshot(baseArgs(stubStore(), { style: 'cover', coverCards: CATALOG, catalog: CATALOG, catalogTotal: 3, briefs: BRIEFS, stats })))
    if (/便签 [0-1]\/2/.test(stats.warn)) hit = stats.warn
  }
  assert.ok(hit, '把预算从 full.length 一路压下去都没报到「便签 N/2」；便签少了却不说')
})

// 用例④（保护）：封面行不该被这刀切掉——cover 下 catalog 空但 coverCards 有值，仍要有封面那一行。
test('封面模式④ 改完封面行还在', () => {
  const text = renderSnapshot(baseArgs(stubStore(), {
    style: 'cover', coverCards: CATALOG, catalog: CATALOG, catalogTotal: 3, briefs: BRIEFS,
  }))
  // 总数取 totalCards（全库）优先，不是 catalogTotal；这里 stub 的 totalCards 是 9。
  assert.match(text, /【记忆封面 · \d+ 条】/, '封面行应仍在；实际开头=' + JSON.stringify(text.slice(0, 160)))
})
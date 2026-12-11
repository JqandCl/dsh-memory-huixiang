// 批五（2026-12-05）：3.0 第 14 项 —— 注入首尾各放一遍钉住卡。
// 动机：钉住卡是主人钉的底线（本名、忌口、删除规矩），可它们在注入里只出现一次、在最开头。
// 长上下文里读到最后最容易忘的正是开头那几行，所以末尾再放一遍。
// 代价已量：现注入 4663 字 / 上限 9000 / 余量 4337；尾部块 121 字，加后 4786 / 余量 4214，不触发任何降级。
// 设计约束（写死在这里，别在实现时随手放宽）：
//   1. 尾部只放标题，不重复条件/重量/边界标记——重复修饰等于把 121 字变 400 字；
//   2. 只在**没超预算**时加（`!over()`）：它是免费才给的加餐，不许挤掉便签、目录或因果链；
//   3. 加在因果链之后、护栏之前；被截的是它，不是别的东西。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { gunzipSync } from 'node:zlib'
import { HippocampusStore } from '../lib/store.js'
import { renderSnapshot } from '../lib/prompt.js'

const HEAD = '【钉住的底线'

const stubStore = (chainTail = []) => ({
  persona: () => ({ base: '底色一行。', state: '' }),
  chainTail: () => chainTail,
  selfNotes: () => [],
  lastCompaction: () => null,
  all: () => [],
})

const mk = (id, over = {}) => ({
  id, title: '钉住卡 ' + id, source: 'owner', verify_ref: 'manual:测试夹具', pinned: true, live_weight: 4, conflict: false, valid_until: '', ...over,
})

const args = (hot, extra = {}) => ({
  store: stubStore(), hot, briefs: [], catalog: [], catalogTotal: 0, totalCards: hot.length,
  chainLines: 12, now: Date.UTC(2026, 10, 19), compressionLog: '/tmp/hc-no-such-compression-log', ...extra,
})

test('批五① 预算够时末尾出现【钉住的底线】，六条钉住卡一条不少', () => {
  const hot = [mk('p1'), mk('p2'), mk('p3')]
  const out = renderSnapshot(args(hot))
  assert.ok(out.includes(HEAD), '注入末尾应有【钉住的底线】段；实际注入：' + out)
  for (const c of hot) {
    const tail = out.slice(out.indexOf(HEAD))
    assert.ok(tail.includes(c.title), '尾部段应含 ' + c.title + '；实际尾部：' + tail)
  }
})

test('批五② 非钉住卡不进尾部段', () => {
  const hot = [mk('p1'), mk('n1', { pinned: false, live_weight: 3.9, title: '热卡但没钉住' })]
  const out = renderSnapshot(args(hot))
  const tail = out.slice(out.indexOf(HEAD))
  assert.ok(!tail.includes('热卡但没钉住'), '没钉住的卡不该出现在尾部段；实际尾部：' + tail)
})

test('批五③ 尾部段排在因果链之后、护栏之前', () => {
  const hot = [mk('p1')]
  const out = renderSnapshot(args(hot, { store: stubStore(['2026-12-05T07:00:00.000Z 主人: 因果链最后一行']) }))
  const iTail = out.indexOf(HEAD)
  const iChain = out.indexOf('因果链最后一行')
  const iGuard = out.indexOf('注入不完整') >= 0 ? out.indexOf('注入不完整') : out.length
  assert.ok(iChain >= 0, '测试自身构造失败：因果链那行没进注入；实际：' + out)
  assert.ok(iTail > iChain, '尾部段应排在因果链之后；实际位置 chain=' + iChain + ' tail=' + iTail)
  assert.ok(iTail < iGuard, '尾部段应排在降级警示之前；实际位置 tail=' + iTail + ' guard=' + iGuard)
})

test('批五④ 预算紧时整段不加，且不因此报「注入不完整」', () => {
  const hot = [mk('p1'), mk('p2')]
  const wide = renderSnapshot(args(hot))
  const cap = wide.length - HEAD.length - 2
  const stats = {}
  const narrow = renderSnapshot(args(hot, { stats }))
  const tight = (() => {
    const prev = process.env.HC_SNAPSHOT_MAX_CHARS
    process.env.HC_SNAPSHOT_MAX_CHARS = String(cap)
    try { return renderSnapshot(args(hot, { stats })) } finally {
      if (prev === undefined) delete process.env.HC_SNAPSHOT_MAX_CHARS; else process.env.HC_SNAPSHOT_MAX_CHARS = prev
    }
  })()
  assert.ok(wide.includes(HEAD), '宽预算下应出现尾部段（本测试的前置条件）；实际：' + wide)
  assert.ok(!tight.includes(HEAD), '预算不够时尾部段应整段不出现；实际：' + tight)
  // 判据收窄（2026-12-05 15:40）：预算是被别的块顶爆的，warn 里本来就会有那几档；
  // 这条只该问「尾部被跳过有没有在 warn 里留痕」，不是「warn 必须为空」。
  assert.ok(!/钉住|底线/.test(stats.warn || ''), '尾部段被跳过不该在 warn 里留痕；实际 warn=' + JSON.stringify(stats.warn))
})

test('批五⑤ 尾部只写标题，不重复重量与条件', () => {
  const hot = [mk('p1', { title: '删除先挪进 trash', condition: '只在不删别人的东西时', valid_until: '2027-01-01' })]
  const out = renderSnapshot(args(hot))
  const tail = out.slice(out.indexOf(HEAD))
  assert.ok(tail.includes('删除先挪进 trash'), '尾部应有标题；实际：' + tail)
  assert.ok(!tail.includes('重量'), '尾部不该重复重量（开头那行已经有）；实际：' + tail)
  assert.ok(!tail.includes('不成立'), '尾部不该重复条件；实际：' + tail)
})

test('批五⑥ 真库 367 张：尾部条数等于 pinned 张数', async () => {
  const gz = readFileSync(new URL('./fixtures/cards-367.json.gz', import.meta.url))
  const fixture = JSON.parse(gunzipSync(gz).toString('utf8'))
  const ids = Object.keys(fixture)
  const pinned = ids.filter((id) => fixture[id].parsed && fixture[id].parsed.pinned === true)
  const dir = mkdtempSync(join(tmpdir(), 'hc-pin-'))
  mkdirSync(join(dir, 'notes'), { recursive: true })
  for (const id of ids) writeFileSync(join(dir, 'notes', id + '.md'), fixture[id].raw)
  const store = new HippocampusStore(dir)
  const cards = store.all()
  const hot = cards.filter((c) => c.pinned === true)
  const out = renderSnapshot({ store, hot, briefs: [], catalog: [], catalogTotal: 0, totalCards: cards.length,
    chainLines: 12, now: Date.UTC(2026, 10, 19), compressionLog: '/tmp/hc-no-such-compression-log' })
  const tail = out.slice(out.indexOf(HEAD))
  const lineCount = tail.split('\n').filter((l) => l.startsWith('- ')).length
  assert.equal(lineCount, pinned.length, '尾部条数应等于钉住卡张数 ' + pinned.length + '；实际 ' + lineCount + '，尾部：' + tail)
  assert.ok(pinned.length >= 6, '快照里应至少有 6 张钉住卡；实际 ' + pinned.length)
})
test('批五⑦ 尾部只复述正文里出现过的钉住卡（cover 风格不许凭空列卡）', () => {
  // 关三 2026-12-05 15:48 驳回的对应用例：index.js 传的 coverCards 是全库 cards，
  // 正文只有 1 张时，尾部若按全库筛就会列出「正文里从没出现过」的卡——
  // 而那几行只剩 36 字标题，condition / valid_until 全丢，比不放更危险。
  const hot = [mk('p1')]
  const all = [mk('p1'), mk('p2'), mk('p3'), mk('p4'), mk('p5')]
  const out = renderSnapshot(args(hot, { coverCards: all }))
  const i = out.indexOf(HEAD)
  assert.ok(i >= 0, '正文里那 1 张是钉住的，尾部段应出现；实际注入：' + out)
  const tail = out.slice(i)
  assert.ok(tail.includes('钉住卡 p1'), '正文里出现过的钉住卡应进尾部；实际尾部：' + tail)
  assert.ok(!tail.includes('钉住卡 p2'), '尾部不许复述正文里没出现过的钉住卡（条件与有效期会丢）；实际尾部：' + tail)
})
test('批五⑧ 两张卡标题前缀相同时，尾部分得清谁在正文里（不许按前缀误放）', () => {
  // 2026-12-05 15:55 自测发现：判据若用「标题前 12 字指纹」，这两张卡前缀相同，
  // 正文只含 a，尾部却会列两条 b——而 b 的条件与有效期根本没在正文里出现过。
  const a = '主人不喜欢吃肥肉和内脏这类高油的东西'
  const b = '主人不喜欢吃肥肉和内脏这类清淡的也行'
  assert.equal(a.slice(0, 12), b.slice(0, 12), '本用例前提：两张卡前 12 字必须相同')
  const hot = [mk('p1', { title: a })]
  const all = [mk('p1', { title: a }), mk('p2', { title: b })]
  const out = renderSnapshot(args(hot, { coverCards: all }))
  const i = out.indexOf(HEAD)
  assert.ok(i >= 0, '正文里那张是钉住的，尾部段应出现；实际注入：' + out)
  const tail = out.slice(i)
  assert.ok(tail.includes(a.slice(0, 20)), '正文里出现过的卡应进尾部；实际尾部：' + tail)
  assert.ok(!tail.includes(b.slice(0, 20)), '前缀相同但正文里没出现过的那张不许进尾部（条件会丢）；实际尾部：' + tail)
})
test('批五⑨ 短标题是长标题的子串时不许冒充（身份靠 id，不靠文本包含）', () => {
  // bili-whale 第三轮 ④⑤：A=「关于回响」是 B=「关于回响的记忆策略第三版」的前缀/子串，
  // 正文只有 B，用「正文里包含这个标题」当判据会把 A 也放进去（P/Q 同理）。
  const A = '关于回响'
  const B = '关于回响的记忆策略第三版'
  const P = '关于回响的记忆'
  const Q = '关于回响的记忆策略'
  const hot = [mk('p2', { title: B }), mk('p4', { title: Q })]
  const all = [mk('p1', { title: A }), mk('p2', { title: B }), mk('p3', { title: P }), mk('p4', { title: Q })]
  const out = renderSnapshot(args(hot, { coverCards: all }))
  const i = out.indexOf(HEAD)
  assert.ok(i >= 0, '正文里有两张钉住卡，尾部段应出现；实际注入：' + out)
  const rows = out.slice(i).split('\n').filter((l) => l.startsWith('- '))
  assert.deepEqual(rows, ['- ' + B, '- ' + Q], '尾部应恰好复述正文里那两张，短标题不许冒充；实际：' + rows.join(' / '))
})
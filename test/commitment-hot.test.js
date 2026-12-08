// C3：逾期 ≥3 天的那张，有机会进热卡（2026-12-06，3.2 定稿 C3）
//
// 原来约定卡被整批 excludeIds 挡在热卡外：到期了反而不热，跟「到期该让它变热」正相反。
// 现在的口径：最多放 1 张，且必须是 owed_by=self（他欠的那张我什么都做不了）、逾期 ≥3 天、拖得最久先。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { HippocampusStore } from '../lib/store.js'
import * as pm from '../lib/prompt.js'
// namespace + 兜底：改前 lib/prompt.js 没有这个导出，静态解构会让整个文件加载失败，
// 那样改前只看见「一个 import 错」，看不出正向三条到底在测什么。
const pickUnfinished = pm.pickUnfinished
const pickOverdueForHot = pm.pickOverdueForHot || (() => null)
import * as rc from '../lib/recall.js'
const hotForInjection = rc.hotForInjection
// 改前 lib/recall.js 没有这个导出（复核 C3 驳回后才抽出来），兜底成恒等，让改前失败点落在断言而不是 import 上。
const reserveHotSeat = rc.reserveHotSeat || ((hot) => hot)

const NOW = Date.parse('2026-12-06T12:00:00.000Z')
const DAY = 86400000
const 逾期 = (id, 天, owed = 'self') => ({
  id, kind: 'commitment', verify_ref: 'manual:测试夹具', owed_by: owed, status: '',
  body: '核一遍 B 站那三条回复。结清＝做过（页面上能看见任意一条）。',
  due_at: new Date(NOW - 天 * DAY).toISOString(), created: new Date(NOW - 30 * DAY).toISOString(),
})

test('① 逾期 5 天、self：挑中', () => {
  const c = 逾期('m-a', 5)
  assert.equal(pickOverdueForHot([c], { now: NOW }).id, 'm-a')
})

test('② 逾期 2 天：还不够久（刚过期那张仍在「今天该做」的范围里）', () => {
  assert.equal(pickOverdueForHot([逾期('m-a', 2)], { now: NOW }), null)
})

test('③ owner 卡逾期 30 天：不挑（占热卡席位也白占）', () => {
  assert.equal(pickOverdueForHot([逾期('m-a', 30, 'owner')], { now: NOW }), null)
})

test('④ 两张都够久：挑拖得最久的那张', () => {
  const got = pickOverdueForHot([逾期('m-short', 4), 逾期('m-long', 20)], { now: NOW })
  assert.equal(got.id, 'm-long')
})

test('⑤ 没到期的那张不挑', () => {
  const c = { id: 'm-f', kind: 'commitment', verify_ref: 'manual:测试夹具', owed_by: 'self', status: '', due_at: new Date(NOW + 5 * DAY).toISOString(), body: 'x' }
  assert.equal(pickOverdueForHot([c], { now: NOW }), null)
})

test('⑥ 接上 index.js 的口径：这张卡真的能进热卡，其余约定仍被挡在外面', () => {
  const store = new HippocampusStore(mkdtempSync(join(tmpdir(), 'hc-hot-')))
  store.ensure()
  store.put(逾期('m-old', 9, 'self'))
  store.put(逾期('m-new', 20, 'self'))
  const cards = store.all()
  const unfinished = cards.filter((c) => c.kind === 'commitment' && !c.status)
  const 放热 = pickOverdueForHot(unfinished, { now: NOW })
  assert.equal(放热.id, 'm-new')
  const 约定优先 = [...pickUnfinished(unfinished, 3, NOW).ids].filter((id) => id !== 放热.id)
  assert.ok(!约定优先.includes('m-new'), '放出来的那张不许再被排除')
  assert.ok(约定优先.includes('m-old'), '没放的那张仍排除，免得约定栏和热卡各露一次')
  const hot = hotForInjection(store, { now: NOW, limit: 2, cards, excludeIds: 约定优先 })
  assert.ok(hot.some((c) => c.id === 'm-new'), '热卡里要有它，否则「到期变热」还是没做到')
})

test('⑦ 复核 C3 驳回后：放出来的那张真进 hot，不是只「没被排除」', () => {
  const store = new HippocampusStore(mkdtempSync(join(tmpdir(), 'hc-hot2-')))
  store.ensure()
  // 造一批近期高权重的活卡占满动态热卡前排（真实库 372 张，逾期卡排第 248 就是这么输的）
  for (let i = 0; i < 30; i += 1) {
    store.put({ id: 'm-fill' + i, kind: 'experience', title: '日常 ' + i, body: '平时的事 ' + i + '。', created: new Date(NOW - 2 * DAY + i * 60000).toISOString() })
  }
  store.put(逾期('m-od', 9, 'self'))
  const cards = store.all()
  const unfinished = cards.filter((c) => c.kind === 'commitment' && !c.status)
  const 放热 = pickOverdueForHot(unfinished, { now: NOW })
  assert.equal(放热.id, 'm-od')
  const 约定优先 = [...pickUnfinished(unfinished, 3, NOW).ids].filter((id) => id !== 放热.id)
  const before = hotForInjection(store, { now: NOW, limit: 3, cards, excludeIds: 约定优先 })
  const after = reserveHotSeat(before, 放热, 3)
  // 这张夹具里它 weight=1.00 本来就排得进；真库 372 张的实测是「排第 248、取前 3 进不去」（复核 2026-12-06）。
  // 造不出同权重 372 张（heat 会封顶到 1.00，tie-break 看 id），所以这里只锁两件能确定的事：接得上、不重复插。
  assert.ok(after.some((c) => c.id === 'm-od'), 'reserve 后必须在 hot 里，实际：' + after.map((c) => c.id).join(','))
  assert.ok(after.length <= Math.max(before.length, 3), '总数不许膨胀，实际 ' + after.length + ' vs ' + before.length)
  const again = reserveHotSeat(after, 放热, 3)
  assert.equal(again.length, after.length, '已经有席位时不许再插一张')
})

test('⑧ pinned 的席位一张不少（reserve 只顶掉动态段最弱那张）', () => {
  const pin = { id: 'm-pin', pinned: true, kind: 'knowledge', tier: 'hot' }
  const d1 = { id: 'm-d1', kind: 'knowledge', tier: 'hot' }
  const d2 = { id: 'm-d2', kind: 'knowledge', tier: 'hot' }
  const seat = { id: 'm-seat', kind: 'commitment', verify_ref: 'manual:测试夹具', tier: 'hot' }
  const got = reserveHotSeat([pin, d1, d2], seat, 2)
  assert.deepEqual(got.map((c) => c.id), ['m-pin', 'm-seat', 'm-d1'])
})

test('⑦b 装配里真的接上了 reserveHotSeat（不是只导出了没用）', async () => {
  const { readFileSync } = await import('node:fs')
  const src = readFileSync(new URL('../index.js', import.meta.url), 'utf8')
  assert.match(src, /hot = reserveHotSeat\(hot, 放热, hotLimit\)/, 'index.js 里没有给逾期卡留席位的调用')
})

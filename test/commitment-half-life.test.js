import test from 'node:test'
import assert from 'node:assert/strict'
import { halfLifeFor, liveWeightOf, DEFAULT_HEAT, HALF_LIFE_BY_KIND } from '../lib/heat.js'

const DAY = 86400000
const NOW = 1796462000000

// 3.0 批六补漏（2026-12-05 16:59）：批四新加了 kind=commitment，批六按 kind 分档时漏掉它，
// 于是约定卡落到 cfg.halfLifeDays 默认 21 天——一张欠条比一条知识掉得还快，方向和设计相反。
// 判据：约定卡半衰期与 knowledge 同级（87 天）；理由是它没有别的保鲜手段，
// 「未完成的约定」两栏不按重量筛，但热卡/便签/目录与 hc_recall 排序都按重量——掉了就看不见了。

test('批六补漏① commitment 半衰期跟 knowledge 同级，不落回默认 21', () => {
  const commitment = halfLifeFor({ kind: 'commitment' })
  const knowledge = halfLifeFor({ kind: 'knowledge' })
  assert.equal(commitment, 87, 'commitment 的半衰期应是 87 天（与 knowledge 同级）；实际 ' + commitment + ' 天')
  assert.equal(commitment, knowledge, 'commitment 与 knowledge 应同级；实际 commit=' + commitment + ' knowledge=' + knowledge)
})

test('批六补漏② 三档原有值不动（保护性）', () => {
  assert.deepEqual(
    { knowledge: halfLifeFor({ kind: 'knowledge' }), experience: halfLifeFor({ kind: 'experience' }), insight: halfLifeFor({ kind: 'insight' }) },
    { knowledge: 87, experience: 23, insight: 50 },
    '三档原有值不应被这次补漏改动'
  )
  assert.equal(halfLifeFor({}), DEFAULT_HEAT.halfLifeDays, '没有 kind 的老卡仍走默认值 ' + DEFAULT_HEAT.halfLifeDays + ' 天')
})

test('批六补漏③ 一张 90 天没被想起的约定卡，活重量仍在 warm 线上', () => {
  // 90 天是两条线真正分开的地方：按 87 天算 2*0.5^(90/87)≈0.975（warm 以上），
  // 按 23 天算 2*0.5^(90/23)≈0.132（warm 线下 0.18）。60 天时两者都还在线上，分不出差别，所以取 90。
  const card = { kind: 'commitment', verify_ref: 'manual:测试夹具', weight: 2, last_hit: NOW - 90 * DAY }
  const w = liveWeightOf(card, NOW)
  assert.ok(w >= DEFAULT_HEAT.warmAt, '90 天没想起的约定卡活重量应 >= warmAt ' + DEFAULT_HEAT.warmAt + '；实际 ' + w.toFixed(4))
  // 反证：同一张卡若按 23 天算（experience 档），早已沉到 warmAt 以下
  const asExp = liveWeightOf({ ...card, kind: 'experience' }, NOW)
  assert.ok(asExp < DEFAULT_HEAT.warmAt, '同一重量按 23 天算应已沉到 warm 线下；实际 ' + asExp.toFixed(4))
})

test('批六补漏④ 常量表里有 commitment 这一档（防止只改函数分支不改表）', () => {
  assert.ok(Object.prototype.hasOwnProperty.call(HALF_LIFE_BY_KIND, 'commitment'), 'HALF_LIFE_BY_KIND 应含 commitment 键；实际 ' + JSON.stringify(HALF_LIFE_BY_KIND))
  assert.equal(HALF_LIFE_BY_KIND.commitment, 87, '表里 commitment 的值应是 87；实际 ' + HALF_LIFE_BY_KIND.commitment)
})
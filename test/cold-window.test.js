// 批六 一修附带（2026-12-05）：「多久没想起就判冷」那条天数判据，改前是个从不生效的死参数。
// 实证（40 档重量 × 0~2000 天逐天 × 三个 kind，加上 367 张真卡）：
//   全 21 天体系下，「有天数判据」与「关掉它」结论差异 0 —— 因为 maxWeight=4，
//   任何合法重量都会在 93.9 天以内掉到 warmAt 0.18 以下，而阈值是 120 天，永远轮不到它先说 cold。
//   换成 87/23/50 之后它会被激活（knowledge 卡 121 天时 live 还有 0.202 是 warm，却被判 cold）——
//   这就是主人说的「只会打架」。所以默认关掉（coldAfterDays = Infinity），参数留着给想用的人。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import { DAY_MS, DEFAULT_HEAT, tierOfCard, liveWeightOf } from '../lib/heat.js'

const NOW = 1796462000000 // 2026-12-05 16:13:20 CST，与批六池子基线同一时刻

test('批六②-1 重量说还温着，就不许按天数把它判冷（改前红）', () => {
  const c = { kind: 'knowledge', weight: 0.5303, last_hit: NOW - 121 * DAY_MS }
  const live = liveWeightOf(c, NOW)
  assert.ok(live > DEFAULT_HEAT.warmAt, '前提：这张卡此刻的活重量 ' + live.toFixed(3) + ' 高于 warmAt ' + DEFAULT_HEAT.warmAt)
  assert.equal(tierOfCard(c, NOW), 'warm', '活重量 ' + live.toFixed(3) + ' 高于 warm 线，档位就该是 warm；判成 cold 说明天数判据越过了重量判据（半衰期改长之后它就开始打架）')
})

test('批六②-2 默认值就是关（防止有人手滑改回一个数）', () => {
  assert.equal(DEFAULT_HEAT.coldAfterDays, Infinity, '默认应是 Infinity＝不按天数判冷；实际 ' + DEFAULT_HEAT.coldAfterDays)
})

test('批六②-3 关掉之后，现库 367 张卡的档位一张都不变（保护性）', () => {
  const fix = JSON.parse(gunzipSync(readFileSync(new URL('./fixtures/cards-367.json.gz', import.meta.url))).toString('utf8'))
  const cards = Object.values(fix).map((x) => x.parsed)
  const off = { ...DEFAULT_HEAT, coldAfterDays: Infinity }
  const diff = cards.filter((c) => tierOfCard(c, NOW) !== tierOfCard(c, NOW, off))
  assert.equal(diff.length, 0, '有 ' + diff.length + ' 张档位变了：' + diff.slice(0, 3).map((c) => c.id + '(' + tierOfCard(c, NOW) + '/off:' + tierOfCard(c, NOW, off) + ')').join(', '))
})

test('批六②-4 天数语义要还在：显式配 coldAfterDays 仍能提前判冷', () => {
  const cfg = { ...DEFAULT_HEAT, coldAfterDays: 30 }
  const c = { kind: 'experience', weight: 2, last_hit: NOW - 31 * DAY_MS }
  assert.ok(liveWeightOf(c, NOW, cfg) > DEFAULT_HEAT.hotAt, '前提：这张卡重量还在热区')
  assert.equal(tierOfCard(c, NOW, cfg), 'cold', '配了 coldAfterDays=30，31 天没碰就该按天数判冷（说明参数还在，只是默认关）')
})

test('批六②-5 21 天那把老尺子下，长空闲卡照样判冷（保护性）', () => {
  const c = { kind: 'experience', weight: 2, last_hit: NOW - 121 * DAY_MS }
  assert.equal(tierOfCard(c, NOW), 'cold', '21 天半衰期 + 121 天没碰，重量本来就该掉到冷区')
})
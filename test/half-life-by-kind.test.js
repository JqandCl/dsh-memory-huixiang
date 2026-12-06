// 批六 一修（2026-12-05）：3.0 第 ② 件 —— 按 kind 分档衰减 87 / 23 / 50。
// 判据：知识 87 天掉一半、亲身经历 23 天、自己归纳 50 天；未知 kind 与没有 kind 的老卡回落 21，
// 这类卡一个字节都不许变。halfLife 是算出来的、不写进卡 ⇒ FIELDS / roundTripProblems / 367 张卡零改动。
// 八条，改前红七条（红文案见 notes/回响/现行/3.0-复核记录.md 批六小节）。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import { DAY_MS, DEFAULT_HEAT, liveWeightOf, rehearse, decayedWeight } from '../lib/heat.js'

const NOW = 1000 * DAY_MS
// 真库那几条要用真实时间轴：fixture 里的 last_hit 是 2026-11 的毫秒戳，
// 拿 NOW（1000 天≈86.4e9ms）去减，全被 decayedWeight 里的「未来时间夹到 now」夹住、一天都不衰，
// 两个版本都等于原重量 ⇒ 比值恒 1，看着像「改了没生效」。（2026-12-05 第一天就踩到）
const REAL_NOW = 1796462000000 // 2026-12-05 16:13:20 CST，与批六池子基线取数时刻一致
const mkCard = (kind, days, weight = 1) => ({ kind, weight, last_hit: NOW - days * DAY_MS })

test('批六① knowledge 87 天正好掉一半', () => {
  const w = liveWeightOf(mkCard('knowledge', 87), NOW)
  assert.ok(Math.abs(w - 0.5) < 1e-9, 'knowledge 类 87 天应剩 0.5；实际 ' + w + '（算成 0.0569 说明还在用 21 天那把尺子）')
})

test('批六② experience 23 天正好掉一半', () => {
  const w = liveWeightOf(mkCard('experience', 23), NOW)
  assert.ok(Math.abs(w - 0.5) < 1e-9, 'experience 类 23 天应剩 0.5；实际 ' + w)
})

test('批六③ insight 50 天正好掉一半', () => {
  const w = liveWeightOf(mkCard('insight', 50), NOW)
  assert.ok(Math.abs(w - 0.5) < 1e-9, 'insight 类 50 天应剩 0.5；实际 ' + w)
})

test('批六④ 未知 kind 与没有 kind 的老卡回落 21 天', () => {
  const weird = liveWeightOf(mkCard('weird', 21), NOW)
  assert.ok(Math.abs(weird - 0.5) < 1e-9, '未知 kind 应回落 21 天半衰期；实际 21 天后剩 ' + weird)
  const noKind = liveWeightOf({ weight: 1, last_hit: NOW - 21 * DAY_MS }, NOW)
  assert.ok(Math.abs(noKind - 0.5) < 1e-9, '没有 kind 的卡应回落 21 天半衰期；实际 21 天后剩 ' + noKind)
})

test('批六⑤ 同样 30 天没碰，知识类掉得明显比经历类慢', () => {
  const k = liveWeightOf(mkCard('knowledge', 30), NOW)
  const e = liveWeightOf(mkCard('experience', 30), NOW)
  assert.ok(k > e * 1.5, '知识类 30 天剩 ' + k + '、经历类剩 ' + e + '，前者应至少是后者 1.5 倍（都按 21 天算时两者相等）')
})

test('批六⑥ 写卡路径 rehearse 也按 kind 取半衰期', () => {
  const k = rehearse(1, NOW - 87 * DAY_MS, NOW, DEFAULT_HEAT, { kind: 'knowledge' })
  assert.ok(Math.abs(k.weight - 1.1) < 1e-9, 'knowledge 卡 87 天后 rehearse 应得 0.5+0.6=1.1；实际 ' + k.weight + '（只拿到 0.6 出头说明写路径还在用 21 天那把尺子，读得快、写回又打回原形）')
  const e = rehearse(1, NOW - 87 * DAY_MS, NOW, DEFAULT_HEAT, { kind: 'experience' })
  assert.ok(e.weight < 0.75, 'experience 卡同样 87 天没碰，rehearse 后不该还很高；实际 ' + e.weight)
})

test('批六⑦ 地板卡不受新半衰期影响（保护性）', () => {
  const c = { kind: 'knowledge', weight: 3.5, last_hit: NOW - 300 * DAY_MS }
  assert.equal(liveWeightOf(c, NOW), DEFAULT_HEAT.floorWeight, 'weight>=floorFromWeight 的卡掉到地板就停住，换半衰期不该把它推到地板以下')
})

test('批六⑧ 真库 367 张：知识类整体抬高、经历类几乎不动', () => {
  const fix = JSON.parse(gunzipSync(readFileSync(new URL('./fixtures/cards-367.json.gz', import.meta.url))).toString('utf8'))
  const cards = Object.values(fix).map((x) => x.parsed)
  const oldWeight = (c) => {
    if (c.pinned === true) return Math.min(DEFAULT_HEAT.maxWeight, Math.max(DEFAULT_HEAT.pinWeight, c.weight))
    const d = decayedWeight(c.weight, c.last_hit, REAL_NOW, 21)
    return c.weight >= DEFAULT_HEAT.floorFromWeight ? Math.max(d, DEFAULT_HEAT.floorWeight) : d
  }
  const avg = (arr, f) => arr.reduce((s, c) => s + f(c), 0) / arr.length
  const pick = (kind) => cards.filter((c) => c.kind === kind)
  const kn = pick('knowledge')
  const ex = pick('experience')
  const ratioK = avg(kn, (c) => liveWeightOf(c, REAL_NOW)) / avg(kn, oldWeight)
  const ratioE = avg(ex, (c) => liveWeightOf(c, REAL_NOW)) / avg(ex, oldWeight)
  // 平均倍率只看方向（真库多数卡是近 30 天写的，平均出来只有 1.19，拍一个 1.3 的门槛会把数据本来如此判成没生效）。
  // 真正硬的判据是逐张对公式：87 天对 21 天，同一张卡的比值必须正好等于 2^(d/21 - d/87)。
  let checked = 0
  for (const c of kn) {
    if (c.pinned === true || c.weight >= DEFAULT_HEAT.floorFromWeight) continue
    const d = Math.max(0, (REAL_NOW - Math.min(c.last_hit, REAL_NOW)) / DAY_MS)
    const expect = Math.pow(2, d / 21 - d / 87)
    const got = liveWeightOf(c, REAL_NOW) / oldWeight(c)
    assert.ok(Math.abs(got - expect) < 1e-9, '卡 ' + c.id + '（空闲 ' + d.toFixed(1) + ' 天）：新/旧比值应为 ' + expect.toFixed(6) + '，实际 ' + got.toFixed(6))
    checked += 1
  }
  assert.ok(checked > 100, '应有 100 张以上非地板非 pin 的 knowledge 卡被逐张核过；实际 ' + checked)
  assert.ok(ratioK > 1.1, '367 张里 knowledge 共 ' + kn.length + ' 张，集体权重涨到 ' + ratioK.toFixed(3) + ' 倍；至少要大于 1.1（等于 1 就是没生效）')
  assert.ok(ratioE > 0.9 && ratioE < 1.2, 'experience 共 ' + ex.length + ' 张，权重比值 ' + ratioE.toFixed(3) + ' 应在 0.9~1.2 之间（23 天对 21 天只慢 9.5%，涨太多说明拿错了档）')
  assert.equal(cards.length, 367, '真库快照应是 367 张')
})
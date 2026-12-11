// 批六收口（2026-12-05 17:20）：把「写路径也按 kind 衰减」钉进仓库。
//
// 关三批六 21 条断言里最要紧的一条是写路径——只改读路径等于白改：读的时候按 87 天算对，
// 写回时按 21 天再衰一遍，每次被想起的加成都被重新打折。bili-whale 的脚本在 /tmp/rv-b6/ 跑完就扔，
// 产品测试里一条都没有。将来谁把 lib/store.js touch() 里 rehearse 的第五个参数 card 去掉，
// 现有四条批六补漏测试全绿（它们只调 halfLifeFor / liveWeightOf，不碰 store）。
//
// 期望值：
//   knowledge 87 天：1 * 2^-1 + 0.6 = 1.1
//   错走默认 21 天：1 * 2^(-87/21) + 0.6 = 0.6566
//   没 kind 的老卡（保护性）：仍走 21 天，0.6566
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { HippocampusStore } from '../lib/store.js'
import { DEFAULT_HEAT, HALF_LIFE_BY_KIND } from '../lib/heat.js'

const DAY = 86400000
const NOW = 1796462000000

function freshStore() {
  const dir = mkdtempSync(join(tmpdir(), 'hc-heatwrite-'))
  mkdirSync(join(dir, 'notes'), { recursive: true })
  return new HippocampusStore(dir)
}

function touchWeight(store, card) {
  store.put({ id: card.id, title: card.title, body: card.body, source: card.source, kind: card.kind, weight: 1, last_hit: NOW - card.days * DAY, ...(card.verify_ref ? { verify_ref: card.verify_ref } : {}) })
  const saved = store.touch(card.id, NOW)
  return saved && saved.weight
}

test('批六⑤ 写路径按 kind 衰减：87 天没想起的知识卡被想起，加完是 1.1 不是 0.66', () => {
  const store = freshStore()
  const w = touchWeight(store, { id: 'k87', title: '知识卡 87 天', body: '正文', source: 'owner', verify_ref: 'manual:测试夹具', kind: 'knowledge', days: 87 })
  const want = 0.5 + DEFAULT_HEAT.rehearseBoost
  const wrong = Math.pow(2, -87 / 21) + DEFAULT_HEAT.rehearseBoost
  assert.ok(Math.abs(w - want) < 1e-9, 'knowledge 卡 87 天后再被想起，weight 应是 ' + want + '（半衰期 ' + HALF_LIFE_BY_KIND.knowledge + ' 天）；实际 ' + w + '（若按默认 21 天会是 ' + wrong.toFixed(4) + '）')
})

test('批六⑥ 写路径按 kind 衰减：46 天没想起的经历卡加完是 0.85，不是 0.82', () => {
  const store = freshStore()
  const w = touchWeight(store, { id: 'e46', title: '经历卡 46 天', body: '正文', source: 'self', kind: 'experience', days: 46 })
  const want = 0.25 + DEFAULT_HEAT.rehearseBoost
  assert.ok(Math.abs(w - want) < 1e-9, 'experience 卡 46 天后再被想起，weight 应是 ' + want + '（半衰期 ' + HALF_LIFE_BY_KIND.experience + ' 天）；实际 ' + w)
})

test('批六⑦ 写路径事实：无 kind 写进去会被补成 experience，落过盘的卡永远走 23 天，不走 21', () => {
  // 这条原本我写成「无 kind 的老卡仍走默认 21 天」，跑出来 0.6727 而不是 0.6566——
  // 差的那 0.0161 是 put 里 kind: merged.kind || 'experience' 补的（parseCard 的 from 也补）。
  // 所以「默认 21 天」只对从没落过盘的稀疏对象成立（halfLifeFor({})），库里的卡一张都碰不到。
  // 判据跟事实走：这里钉的是「补成 experience」这件事本身，别再写成它走 21 天。
  const store = freshStore()
  const w = touchWeight(store, { id: 'n87', title: '无 kind 87 天', body: '正文', source: 'self', days: 87 })
  const back = store.get('n87')
  assert.equal(back.kind, 'experience', '无 kind 落盘后被补成 experience；实际 ' + JSON.stringify(back.kind))
  const want = Math.pow(2, -87 / HALF_LIFE_BY_KIND.experience) + DEFAULT_HEAT.rehearseBoost
  assert.ok(Math.abs(w - want) < 1e-9, '补成 experience 后应按 23 天衰减，weight 应是 ' + want.toFixed(6) + '；实际 ' + w + '（若真按默认 21 天会是 ' + (Math.pow(2, -87 / 21) + 0.6).toFixed(6) + '）')
})
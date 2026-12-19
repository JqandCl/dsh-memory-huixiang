// reserveHotSeat 不应拆开互链的冲突对（2026-12-19 复核 CONCERN）
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { reserveHotSeat } from '../lib/recall.js'

test('reserveHotSeat 超条数时优先保留冲突对', () => {
  const x = { id: 'm-x', tier: 'hot' }
  const a = { id: 'm-a', tier: 'hot', conflict: true, links: ['m-b'] }
  const b = { id: 'm-b', tier: 'hot', conflict: true, links: ['m-a'] }
  const seat = { id: 'm-seat', kind: 'commitment', tier: 'hot' }
  const got = reserveHotSeat([x, a, b], seat, 3)
  assert.deepEqual(got.map((c) => c.id), ['m-seat', 'm-a', 'm-b'])
})

test('reserveHotSeat limit=2 不拆冲突对，limit=0 不扩成3', () => {
  const x = { id: 'm-x', tier: 'hot' }
  const a = { id: 'm-a', tier: 'hot', conflict: true, links: ['m-b'] }
  const b = { id: 'm-b', tier: 'hot', conflict: true, links: ['m-a'] }
  const seat = { id: 'm-seat', kind: 'commitment', tier: 'hot' }
  const got2 = reserveHotSeat([a, b], seat, 2)
  assert.deepEqual(got2.map((c) => c.id), ['m-seat'], 'limit=2 放不下冲突对时不能只留其中一张')
  const got0 = reserveHotSeat([x], seat, 0)
  assert.deepEqual(got0.map((c) => c.id), [], 'limit=0 不应扩成默认 3 条')
})

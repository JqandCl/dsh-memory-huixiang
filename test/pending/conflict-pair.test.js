import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { HippocampusStore } from '../../lib/store.js'
import { renderSnapshot } from '../../lib/prompt.js'
import { hotForInjection, recallByCue } from '../../lib/recall.js'

const QUOTE_A = '我周四值班，周五休息。'
const QUOTE_B = '我周五值班，周四休息。'

function setupConflictPair() {
  const store = new HippocampusStore(mkdtempSync(join(tmpdir(), 'hc-conflict-pair-')))
  store.ensure()
  const base = {
    kind: 'knowledge',
    source: 'owner',
    verify_ref: 'manual:冲突成对红测试夹具',
    conflict: true,
    tags: ['ws:冲突夹具'],
  }
  // links 目标必须先存在；先建两张卡，再互相 links。
  store.put({ ...base, id: 'm-cf-a', title: '周四值班', body: '周四值班。', quote: QUOTE_A })
  store.put({ ...base, id: 'm-cf-b', title: '周五值班', body: '周五值班。', quote: QUOTE_B })
  store.put({ ...base, id: 'm-cf-a', title: '周四值班', body: '周四值班。', quote: QUOTE_A, links: ['m-cf-b'] })
  store.put({ ...base, id: 'm-cf-b', title: '周五值班', body: '周五值班。', quote: QUOTE_B, links: ['m-cf-a'] })
  return store
}

test('C 冲突成对显形（红）：同一次注入同时出现两张 id 与各自原文 quote 指针', () => {
  const store = setupConflictPair()
  const a = store.get('m-cf-a')
  const b = store.get('m-cf-b')
  assert.equal(a.conflict, true)
  assert.equal(b.conflict, true)
  assert.deepEqual(a.links, ['m-cf-b'])
  assert.deepEqual(b.links, ['m-cf-a'])

  const hot = hotForInjection(store)
  assert.deepEqual(hot.map((c) => c.id).sort(), ['m-cf-a', 'm-cf-b'])
  const snapshot = renderSnapshot({ store, hot, chainLines: 0 })
  assert.ok(snapshot.includes('m-cf-a') && snapshot.includes('m-cf-b'), '同一次注入应同时带出冲突对两张卡 id')
  assert.ok(snapshot.includes(QUOTE_A) && snapshot.includes(QUOTE_B), '两张冲突卡应各带原文 quote 指针')
})

test('C 冲突对召回（现状保底）：两张 id 与各自 quote 都在', () => {
  const store = setupConflictPair()
  const result = recallByCue(store, '周四还是周五值班？', { limit: 3 })
  const byId = new Map(result.items.map((x) => [x.id, x]))
  assert.ok(byId.has('m-cf-a') && byId.has('m-cf-b'))
  assert.equal(byId.get('m-cf-a').quote, QUOTE_A)
  assert.equal(byId.get('m-cf-b').quote, QUOTE_B)
})

function setupOrderedConflictPair() {
  const store = new HippocampusStore(mkdtempSync(join(tmpdir(), 'hc-conflict-order-')))
  store.ensure()
  const base = {
    kind: 'knowledge',
    source: 'owner',
    verify_ref: 'manual:冲突成对顺序夹具',
    conflict: true,
    tags: ['ws:冲突夹具'],
  }
  store.put({ ...base, id: 'm-cf-a', title: '周四值班', body: '周四值班。', quote: QUOTE_A, pinned: true, weight: 3 })
  store.put({ ...base, conflict: false, id: 'm-cf-aa', title: '中间普通卡', body: '中间普通卡。', quote: '中间普通卡。', pinned: true, weight: 2 })
  store.put({ ...base, id: 'm-cf-b', title: '周五值班', body: '周五值班。', quote: QUOTE_B, pinned: true, weight: 1 })
  store.put({ ...base, id: 'm-cf-a', title: '周四值班', body: '周四值班。', quote: QUOTE_A, pinned: true, weight: 3, links: ['m-cf-b'] })
  store.put({ ...base, id: 'm-cf-b', title: '周五值班', body: '周五值班。', quote: QUOTE_B, pinned: true, weight: 1, links: ['m-cf-a'] })
  return store
}

test('C 冲突对已全选中：不重排中间普通卡', () => {
  const store = setupOrderedConflictPair()
  const hot = hotForInjection(store)
  assert.deepEqual(hot.map((c) => c.id), ['m-cf-a', 'm-cf-aa', 'm-cf-b'])
})

test('C 无可裁普通卡：不因补位超条数', () => {
  const store = setupConflictPair()
  const a = store.get('m-cf-a')
  store.put({ ...a, pinned: true, links: ['m-cf-b'] })
  const hot = hotForInjection(store, { limit: 0 })
  assert.deepEqual(hot.map((c) => c.id), ['m-cf-a'])
})

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { HippocampusStore } from '../lib/store.js'
import { hopNeighbors, recallByCue } from '../lib/recall.js'

const fresh = () => {
  const store = new HippocampusStore(mkdtempSync(join(tmpdir(), 'hc-d-hop-')))
  store.ensure()
  return store
}
const put = (store, id, title, over = {}) => {
  store.put({ id, kind: 'knowledge', source: 'owner', verify_ref: 'manual:件D夹具', title, body: title + '。', ...over })
  return store.get(id)
}

test('hopNeighbors 带 quote/excerpt，仍只 1 跳、最多 3，不加热', () => {
  const store = fresh()
  put(store, 'x', 'X 二跳卡', { quote: 'X 原话' })
  put(store, 'b', 'B 卡', { quote: 'B 原话', body: 'B 正文。', links: ['x'] })
  put(store, 'c', 'C 卡', { body: 'C 正文，没有 quote。' })
  put(store, 'd', 'D 卡', { quote: 'D 原话' })
  put(store, 'e', 'E 卡', { quote: 'E 原话' })
  const a = put(store, 'a', '南湖面馆', { quote: 'A 原话', links: ['b', 'c', 'd', 'e'] })
  const before = JSON.stringify(store.all())
  const ns = hopNeighbors(store, a, store.all())
  assert.deepEqual(ns.map((n) => n.id), ['b', 'c', 'd'])
  assert.equal(ns[0].quote, 'B 原话')
  assert.equal(ns[0].excerpt, 'B 正文。')
  assert.equal(ns[0].why, '明确关联')
  assert.equal(ns[1].quote, '')
  assert.match(ns[1].excerpt, /^C 正文/)
  assert.ok(!ns.some((n) => n.id === 'x'), '二跳卡不能进来')
  assert.equal(JSON.stringify(store.all()), before, '只读顺链不改库/不加热')
})

test('recallByCue 的顺链带原话，邻居不算 matched/items', () => {
  const store = fresh()
  put(store, 'b', '香蕉苹果', { quote: 'B 原话', body: '香蕉苹果。' })
  put(store, 'a', '南湖面馆', { tags: ['南湖', '面馆'], quote: 'A 原话', links: ['b'] })
  const before = JSON.stringify(store.all())
  const r = recallByCue(store, '还记得南湖面馆吗')
  assert.equal(r.status, 'matched')
  assert.equal(r.items.length, 1, '邻居不能变成 matched 项')
  assert.equal(r.items[0].id, 'a')
  const n = r.items[0]['顺链'][0]
  assert.equal(n.id, 'b')
  assert.equal(n.quote, 'B 原话')
  assert.equal(typeof n.excerpt, 'string')
  assert.equal(JSON.stringify(store.all()), before, '召回不改库/不加热')
})

test('死卡邻居在 hopNeighbors/hc_recall 侧不滤，带 why', () => {
  const store = fresh()
  put(store, 'dead', '旧卡', { quote: '旧原话', superseded_by: 'm-new' })
  put(store, 'a', '死卡邻居路径', { quote: '活原话', links: ['dead'] })
  const ns = hopNeighbors(store, store.get('a'), store.all())
  assert.equal(ns.length, 1)
  assert.equal(ns[0].id, 'dead')
  assert.equal(ns[0].why, '明确关联')
  assert.equal(ns[0].quote, '旧原话')
  const r = recallByCue(store, '死卡邻居路径')
  assert.equal(r.status, 'matched')
  assert.equal(r.items[0]['顺链'][0].id, 'dead', 'hc_recall 路径也不滤死卡邻居')
})

test('hopNeighbors why 覆盖四类正向边与反向，并保持 cap3', () => {
  const store = fresh()
  for (const id of ['l', 's', 'b', 'src', 'revlink', 'revsrc']) put(store, id, id + ' 邻居', { quote: id + ' 原话' })
  put(store, 'a1', '锚1', { quote: '锚1', links: ['l'] })
  put(store, 'a2', '锚2', { quote: '锚2', supersedes: 's' })
  put(store, 'a3', '锚3', { quote: '锚3', superseded_by: 'b' })
  put(store, 'a4', '锚4', { quote: '锚4', sourceIds: ['src'] })
  put(store, 'a5', '锚5', { quote: '锚5' })
  put(store, 'revlink', '反向链接卡', { quote: '反向链接', links: ['a5'] })
  put(store, 'a6', '锚6', { quote: '锚6' })
  put(store, 'revsrc', '反向来源卡', { quote: '反向来源', sourceIds: ['a6'] })
  const why = (id) => (hopNeighbors(store, store.get(id), store.all())[0] || {}).why
  assert.equal(why('a1'), '明确关联')
  assert.equal(why('a2'), '这张接替了它')
  assert.equal(why('a3'), '它接替了这张')
  assert.equal(why('a4'), '这张归纳自它')
  assert.equal(why('a5'), '它把这张当关联')
  assert.equal(why('a6'), '它由这张归纳')
})

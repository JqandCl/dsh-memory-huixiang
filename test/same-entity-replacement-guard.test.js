// 同实体扩召不得替换 top1 或未结约定（2026-12-19 复核 MUST）
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { HippocampusStore } from '../lib/store.js'
import { recallByCue } from '../lib/recall.js'

test('同实体扩召不替换 top1/未结约定', () => {
  const store = new HippocampusStore(mkdtempSync(join(tmpdir(), 'hc-same-guard-')))
  store.ensure()
  store.put({ id: 'main', kind: 'commitment', source: 'owner', verify_ref: 'manual:测试夹具', owed_by: 'owner', due_at: '2027-01-01T00:00:00.000Z', title: '南湖面馆', body: '南湖面馆值得一去，结清＝给过（去吃了）。', tags: ['ws:南湖', '面馆'] })
  store.put({ id: 'other', kind: 'knowledge', source: 'self', title: '别的店推荐', body: '南湖 面馆 推荐 三个词都在这。', tags: ['global:推荐'] })
  store.put({ id: 'cand', kind: 'knowledge', source: 'self', title: '南湖：旧事', body: '南湖 面馆 推荐', tags: [] })
  const r = recallByCue(store, '南湖 面馆 推荐', { limit: 2 })
  assert.equal(r.status, 'matched')
  assert.equal(r.items[0].id, 'main', 'top1 未结约定不能被低分同实体兄弟替换')
  assert.ok(r.items.some((x) => x.id === 'main'), 'main 仍应在结果中')
})

test('同实体扩召不替换已闭合卡', () => {
  const store = new HippocampusStore(mkdtempSync(join(tmpdir(), 'hc-same-closed-')))
  store.ensure()
  store.put({ id: 'main', kind: 'knowledge', source: 'self', title: '南湖面馆', body: '南湖 面馆 推荐 三个词都在这。', tags: ['ws:南湖', '面馆'] })
  store.put({ id: 'other', kind: 'knowledge', source: 'self', status: 'done', title: '别的店推荐', body: '南湖 面馆 推荐 三个词都在这。', tags: ['global:推荐'] })
  store.put({ id: 'cand', kind: 'knowledge', source: 'self', title: '南湖：旧事', body: '南湖 面馆 推荐', tags: [] })
  const r = recallByCue(store, '南湖 面馆 推荐', { limit: 2 })
  assert.equal(r.status, 'matched')
  assert.ok(r.items.some((x) => x.id === 'other'), '已闭合卡不能被低分同实体兄弟替换')
})

test('同实体扩召候选池排除已闭合卡', () => {
  const store = new HippocampusStore(mkdtempSync(join(tmpdir(), 'hc-same-closed-pool-')))
  store.ensure()
  store.put({ id: 'main', kind: 'knowledge', source: 'self', title: '南湖面馆', body: '南湖 面馆 推荐 三个词都在这。', tags: ['ws:南湖', '面馆'] })
  store.put({ id: 'other', kind: 'knowledge', source: 'self', title: '别的店推荐', body: '南湖 面馆 推荐 三个词都在这。', tags: ['global:推荐'] })
  store.put({ id: 'closed', kind: 'knowledge', source: 'self', status: 'done', title: '南湖：旧事', body: '南湖 面馆 推荐', tags: [] })
  const r = recallByCue(store, '南湖 面馆 推荐', { limit: 2 })
  assert.equal(r.status, 'matched')
  assert.ok(!r.items.some((x) => x.id === 'closed'), '已闭合卡不能进入同实体候选池')
})

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { HippocampusStore } from '../lib/store.js'
import { hotForInjection, injectionBriefs } from '../lib/recall.js'
import { renderSnapshot, staleStatusClaim } from '../lib/prompt.js'

const fresh = () => {
  const dir = mkdtempSync(join(tmpdir(), 'hc-status-'))
  const store = new HippocampusStore(dir)
  store.ensure()
  return { dir, store }
}

const cardFile = (dir, id) => {
  const sub = readdirSync(dir, { withFileTypes: true }).find((d) => d.isDirectory() && !d.name.startsWith('.'))
  return join(dir, sub.name, id + '.md')
}

test('状态四态能存能读，旧卡不会凭空多出 status 行', () => {
  const { dir, store } = fresh()
  try {
    const now = Date.now()
    store.put({ id: 'done1', kind: 'experience', source: 'self', tags: ['t'], title: '办完的事', body: '正文', status: 'done', status_at: '2026-11-25', status_note: '已收尾', weight: 1, last_hit: now })
    store.put({ id: 'plain1', kind: 'experience', source: 'self', tags: ['t'], title: '老卡', body: '正文', weight: 1, last_hit: now })
    const back = store.get('done1')
    assert.equal(back.status, 'done')
    assert.equal(back.status_at, '2026-11-25')
    assert.equal(back.status_note, '已收尾')
    const plainRaw = readFileSync(cardFile(dir, 'plain1'), 'utf8')
    assert.doesNotMatch(plainRaw, /^status:/m)
    assert.equal(store.get('plain1').status, '')
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('已闭合的卡不进热注入与便签，但仍留在目录里', () => {
  const { dir, store } = fresh()
  try {
    const now = Date.now()
    store.put({ id: 'open1', kind: 'experience', source: 'owner', tags: ['t'], title: '还在办的事', body: '要接着做', pinned: true, weight: 4, last_hit: now })
    store.put({ id: 'closed1', kind: 'experience', source: 'owner', tags: ['t'], title: '已经办完的事', body: '做完了', pinned: true, status: 'done', status_at: '2026-11-25', weight: 4, last_hit: now })
    const hot = hotForInjection(store, { now, limit: 3 })
    assert.deepEqual(hot.map((c) => c.id), ['open1'])
    const { briefs, catalog } = injectionBriefs(store, { now, limit: 20, excludeIds: [] })
    assert.ok(!briefs.some((c) => c.id === 'closed1'), '闭合卡不该进便签')
    assert.ok(catalog.some((c) => c.id === 'closed1'), '闭合卡应在目录里还能找到')
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('字检：正文说办完而状态没关就标出来，关了就不标', () => {
  const { dir, store } = fresh()
  try {
    const now = Date.now()
    const open = { id: 'a', kind: 'experience', source: 'self', title: '备份脚本改造', body: '已修好，跑过一遍', weight: 2, last_hit: now, live_weight: 2 }
    const closed = { ...open, id: 'b', title: '备份脚本改造（旧）', status: 'done', status_at: '2026-11-25' }
    assert.equal(staleStatusClaim(open), true)
    assert.equal(staleStatusClaim(closed), false)
    const text = renderSnapshot({ store, hot: [open], chainLines: 0, now })
    assert.match(text, /像已办完、状态没关/)
    const text2 = renderSnapshot({ store, hot: [closed], chainLines: 0, now })
    assert.doesNotMatch(text2, /像已办完、状态没关/)
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

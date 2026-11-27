import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { HippocampusStore } from '../lib/store.js'

// 2026-11-26：weight:0 被 parseCard 的 `Number(meta.weight) || 1` 读回 1，
// 写前往返校验就误判「weight 对不上」把整张卡拒写。0 是合法值，只有缺字段/坏值才回退 1。
test('weight:0 能写进去、能读回来，再写一遍也不被拒', () => {
  const store = new HippocampusStore(mkdtempSync(join(tmpdir(), 'hc-')))
  store.ensure()
  store.put({ id: 'w0', kind: 'experience', tags: ['淡'], title: '淡到最轻', body: '正文', weight: 0 })
  assert.equal(Number(store.get('w0').weight), 0)
  store.put({ id: 'w0', body: '正文改了', weight: 0 })
  assert.equal(Number(store.get('w0').weight), 0)
})

test('没有 weight 字段的卡照旧按 1 算（回退不能顺手把 0 当成缺）', () => {
  const store = new HippocampusStore(mkdtempSync(join(tmpdir(), 'hc-')))
  store.ensure()
  writeFileSync(
    join(store.notesDir, 'noweight.md'),
    '---\nkind: experience\ntags: 旧卡\ntitle: 手写的\ncreated: 2026-11-01T00:00:00.000Z\n---\n正文\n',
  )
  assert.equal(Number(store.get('noweight').weight), 1)
})

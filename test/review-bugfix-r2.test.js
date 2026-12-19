// 三家外审回归：截断不留下孤立代理对、写盘不吃坏 emoji
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { HippocampusStore, foldHandoverLine } from '../lib/store.js'
import { hopNeighbors } from '../lib/recall.js'

function hasLoneSurrogate(s) {
  for (let i = 0; i < s.length; i += 1) {
    const c = s.charCodeAt(i)
    if (c >= 0xd800 && c <= 0xdbff) {
      const n = s.charCodeAt(i + 1)
      if (!(n >= 0xdc00 && n <= 0xdfff)) return true
      i += 1
    } else if (c >= 0xdc00 && c <= 0xdfff) return true
  }
  return false
}

test('写盘与邻居摘录截断不吃坏 emoji/代理对', () => {
  const dir = mkdtempSync(join(tmpdir(), 'hc-safe-cut-'))
  const store = new HippocampusStore(dir)
  store.ensure()
  store.put({ id: 'm-hop', kind: 'experience', source: 'self', title: '邻居', body: 'a'.repeat(59) + '😀' + '尾' })
  store.put({ id: 'm-src', kind: 'experience', source: 'self', title: '源', body: 'a', links: ['m-hop'] })
  const hops = hopNeighbors(store, store.get('m-src'))
  assert.equal(hops.length, 1)
  assert.ok(!hops[0].excerpt.includes('�'))
  assert.ok(!hasLoneSurrogate(hops[0].excerpt), 'hopNeighbors excerpt 截断不应留下孤立代理项')

  store.appendChain('owner', 'a'.repeat(199) + '😀' + '尾')
  const chain = readFileSync(store.chainPath, 'utf8')
  assert.ok(!chain.includes('�'))
  assert.ok(!hasLoneSurrogate(chain), 'appendChain 截断不应写坏 emoji')

  const folded = foldHandoverLine({ tokens: 1, seqStart: 1, seqEnd: 2, tail: ['2026-01-01T00:00:00Z 主人: ' + 'd'.repeat(59) + '😀' + '尾'] })
  assert.ok(!folded.includes('�'))
  assert.ok(!hasLoneSurrogate(folded), 'foldHandoverLine 截断不应留下孤立代理项')

  store.put({ id: 'm-arch', kind: 'experience', source: 'self', title: '归档', body: 'b'.repeat(119) + '😀' + '尾' })
  store.archive('m-arch')
  const pointer = store.archiveIndex().find((x) => x.id === 'm-arch')
  assert.ok(pointer)
  assert.ok(!hasLoneSurrogate(String(pointer.summary || '')), 'archive summary 截断不应留下孤立代理项')

  store.logRehearsal({ id: 'm-hop', cue: 'c'.repeat(59) + '😀' + '尾' })
  const reh = readFileSync(store.rehearsalPath, 'utf8')
  assert.ok(!hasLoneSurrogate(reh), 'logRehearsal cue 截断不应留下孤立代理项')
})

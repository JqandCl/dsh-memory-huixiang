// 悬空 links 不该炸掉整次召回（2026-12-06，修只读复核第 3 条）
//
// 病灶：put 对每一次写都校验 card.links 指向的卡是否存在，而 touch/召回路径是整卡回写，
// 带着旧 links。被指向的那张卡一旦被 remove/归档，下一次 touch 就抛
// 「links 里的 id 不存在：X（先把那张卡写出来）」——而 index.js 的召回段（714–900）没有 try/catch，
// 一次抛错整轮召回全废。悬空链是旧账，该在「写链那一刻」拦，不该在几天后召回时炸。
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { HippocampusStore } from '../lib/store.js'

const mk = () => new HippocampusStore(mkdtempSync(join(tmpdir(), 'hc-links-')))

test('① 被指向的卡删了，再 touch 原卡不炸（召回路径整卡回写）', () => {
  const s = mk()
  s.ensure()
  // 先写被链的卡：put 拒写悬空链，顺序反了第一步就抛
  s.put({ id: 'card-b', kind: 'knowledge', title: 'B', body: 'b 的内容' })
  s.put({ id: 'card-a', kind: 'knowledge', title: 'A', body: 'a 的内容', links: ['card-b'] })
  s.remove('card-b')
  assert.doesNotThrow(() => s.touch('card-a'), '旧链悬空不该让 touch 抛错')
})

test('② 显式把 links 改到不存在的 id，仍然拒写', () => {
  const s = mk()
  s.ensure()
  assert.throws(
    () => s.put({ id: 'card-c', kind: 'knowledge', title: 'C', body: 'c', links: ['no-such-card'] }),
    /links 里的 id 不存在/,
    '写链那一刻仍要拦'
  )
})

test('③ 原来就有链、这次显式加一条坏链，也要拒', () => {
  const s = mk()
  s.ensure()
  s.put({ id: 'card-d', kind: 'knowledge', title: 'D', body: 'd' })
  s.put({ id: 'card-e', kind: 'knowledge', title: 'E', body: 'e' })
  s.put({ id: 'card-d', links: ['card-e'] })
  assert.throws(() => s.put({ id: 'card-d', links: ['card-e', 'ghost'] }), /links 里的 id 不存在/)
})

test('④ 链没变时重写不校验（旧链还在，但没动它）', () => {
  const s = mk()
  s.ensure()
  s.put({ id: 'card-f', kind: 'knowledge', title: 'F', body: 'f' })
  s.put({ id: 'card-g', kind: 'knowledge', title: 'G', body: 'g', links: ['card-f'] })
  s.remove('card-f')
  const c = s.get('card-g')
  assert.doesNotThrow(() => s.put({ ...c, body: 'g 改了一句' }), '只改正文、没动 links，不该被旧链拦住')
})

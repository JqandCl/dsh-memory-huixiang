// 折叠幂等键的两个边角（2026-12-06，修只读复核第 4 条）
//
// ① seqStart=0 是合法值：原写法 `if (!sid || !seqStart || !seqEnd) return null` 把它当「没有键」，
//    重放两次就记两笔、交接抄两遍——幂等键在最短的那段上失效。
// ② 20 与 '20'：原比较用 ===，数字和字符串永假。同一段从两条路径传进来（事件里是数字、
//    配置里是字符串），幂等就认不出来。
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { HippocampusStore } from '../lib/store.js'

const mk = () => new HippocampusStore(mkdtempSync(join(tmpdir(), 'hc-foldkey-')))
const 行数 = (s) => readFileSync(s.compactionPath, 'utf8').split('\n').filter(Boolean).length

test('① seqStart=0 也认得出重放（0 是合法序号，不是「没有」）', () => {
  const s = mk()
  s.ensure()
  const a = s.recordCompaction({ tokens: 100, seqStart: 0, seqEnd: 5, sid: 'S', at: 1000 })
  const b = s.recordCompaction({ tokens: 100, seqStart: 0, seqEnd: 5, sid: 'S', at: 9999 })
  assert.equal(行数(s), 1, '同一段（0–5）重放应只记一行，实际 ' + 行数(s) + ' 行')
  assert.equal(b.at, a.at, '重放应返回旧那笔')
  assert.equal(b.replay, true, '重放要带 replay 标记，交接才跳得过去')
})

test('② 数字 20 与字符串 "20" 是同一段（键按字符串归一）', () => {
  const s = mk()
  s.ensure()
  s.recordCompaction({ tokens: 100, seqStart: 20, seqEnd: 40, sid: 'S' })
  const b = s.recordCompaction({ tokens: 100, seqStart: '20', seqEnd: '40', sid: 'S' })
  assert.equal(行数(s), 1, '类型不同但值相同应视为同一段，实际 ' + 行数(s) + ' 行')
  assert.equal(b.replay, true)
})

test('③ 缺 seq 的仍不幂等（没有键就不猜）', () => {
  const s = mk()
  s.ensure()
  s.recordCompaction({ tokens: 100, sid: 'S' })
  s.recordCompaction({ tokens: 100, sid: 'S' })
  assert.equal(行数(s), 2, '没有 seq 就没有判据，两次都记（宁可多一条，不能少记）')
})

test('④ 真的不同段不会误判成重放', () => {
  const s = mk()
  s.ensure()
  s.recordCompaction({ tokens: 100, seqStart: 0, seqEnd: 5, sid: 'S' })
  s.recordCompaction({ tokens: 100, seqStart: 0, seqEnd: 6, sid: 'S' })
  s.recordCompaction({ tokens: 100, seqStart: 1, seqEnd: 5, sid: 'S' })
  assert.equal(行数(s), 3, '三段不同，实记 3 行')
})

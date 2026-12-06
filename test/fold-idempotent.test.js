// 折叠账幂等键（回响 3.0 第 ③ 件，2026-12-05）：同一段被折叠两次，账上只能留一行。
//
// 为什么要有这条：索引里记的折叠账是「本鲸自己记的账」，重放会多一行——
// 快照里的「刚被折叠 X tokens」就会虚报。判据只用 store 公开方法 + 文件行数，不碰内部实现。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, existsSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { HippocampusStore } from '../lib/store.js'
import { apply } from '../index.js'

function fakeCtx() {
  const handlers = []
  const ctx = {
    effect: (fn) => fn(),
    tools: { register: () => {} },
    on: (event, fn) => handlers.push({ event, fn }),
    inject: (_names, cb) => {
      cb({ effect: (fn) => fn(), systemPrompt: { section: () => {}, context: () => {} } })
    },
  }
  return { ctx, handlers }
}

async function setup() {
  const { ctx, handlers } = fakeCtx()
  const dir = mkdtempSync(join(tmpdir(), 'hc-'))
  await apply(ctx, { dataDir: dir })
  const store = new HippocampusStore(dir)
  store.ensure()
  const onEvent = handlers.find((h) => h.event === 'session/event').fn
  const fire = (event, session = null) => onEvent(session, event)
  const lines = () => {
    const p = join(dir, 'compactions.jsonl')
    if (!existsSync(p)) return []
    return readFileSync(p, 'utf8').split('\n').filter((s) => s.trim())
  }
  // 交接节数：handover/*.md 里每个「## 」开头算一节（appendHandover 的抬头形状）。
  const handoverBlocks = () => {
    const dir2 = join(dir, 'handover')
    if (!existsSync(dir2)) return 0
    return readdirSync(dir2)
      .filter((n) => n.endsWith('.md'))
      .map((n) => readFileSync(join(dir2, n), 'utf8'))
      .join('')
      .split(/^## /m).length - 1
  }
  return { store, fire, lines, handoverBlocks }
}

test('同一 (sid, seqStart, seqEnd) 折两次：账上只留一行', async () => {
  const { store, fire, lines } = await setup()
  const sess = { id: 'A' }
  const ev = { type: 'compaction/summary', data: { shadowedTokenCount: 5000, shadowedRange: { start: 1, end: 9 } } }
  fire(ev, sess)
  fire(ev, sess)
  const got = lines().length
  assert.ok(got === 1, 'recordCompaction 同一 (sid,seqStart,seqEnd) 重放应只留一行，实际 ' + got + ' 行')
})

test('重放返回旧的那一笔，不刷新 at', async () => {
  const { store } = await setup()
  const a = store.recordCompaction({ tokens: 5000, seqStart: 1, seqEnd: 9, sid: 'A', at: 1000 })
  const b = store.recordCompaction({ tokens: 5000, seqStart: 1, seqEnd: 9, sid: 'A', at: 9999 })
  assert.ok(b.at === a.at, 'recordCompaction 重放应返回已存在的那笔（at=' + a.at + '），实际 at=' + b.at)
})

test('不同 sid 同 range：各记一行，不许互相吞', async () => {
  const { store, lines } = await setup()
  store.recordCompaction({ tokens: 5000, seqStart: 1, seqEnd: 9, sid: 'A' })
  store.recordCompaction({ tokens: 5000, seqStart: 1, seqEnd: 9, sid: 'B' })
  const got = lines().length
  assert.ok(got === 2, '不同 sid 的同一段应各记一行，实际 ' + got + ' 行')
})

test('seqStart 或 seqEnd 为 null：照旧追加，不当重放', async () => {
  const { store, lines } = await setup()
  store.recordCompaction({ tokens: 100, sid: 'A' })
  store.recordCompaction({ tokens: 200, sid: 'A' })
  const got = lines().length
  assert.ok(got === 2, 'seqStart/seqEnd 为 null 时无法判定重放，应各记一行，实际 ' + got + ' 行')
})

test('同 range 但 tokens 不同：仍按重放处理，只留一行', async () => {
  const { store, lines } = await setup()
  store.recordCompaction({ tokens: 5000, seqStart: 1, seqEnd: 9, sid: 'A' })
  store.recordCompaction({ tokens: 5200, seqStart: 1, seqEnd: 9, sid: 'A' })
  const got = lines().length
  assert.ok(got === 1, '同一段两次折叠 token 数不同也只该留一行，实际 ' + got + ' 行')
})

test('重放同一段：交接只多一节，不重复抄一遍', async () => {
  const { fire, handoverBlocks } = await setup()
  const sess = { id: 'A' }
  const ev = { type: 'compaction/summary', data: { shadowedTokenCount: 5000, shadowedRange: { start: 1, end: 9 } } }
  fire(ev, sess)
  fire(ev, sess)
  const got = handoverBlocks()
  assert.ok(got === 1, '同一段折两次，交接应只多一节，实际 ' + got + ' 节')
})

test('首次折叠仍要写交接（别把幂等做成不写）', async () => {
  const { fire, handoverBlocks } = await setup()
  fire({ type: 'compaction/summary', data: { shadowedTokenCount: 5000, shadowedRange: { start: 1, end: 9 } } }, { id: 'A' })
  const got = handoverBlocks()
  assert.ok(got === 1, '首次折叠应写一节交接，实际 ' + got + ' 节')
})

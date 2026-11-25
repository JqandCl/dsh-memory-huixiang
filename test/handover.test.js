import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { HippocampusStore, foldHandoverLine } from '../lib/store.js'

test('折叠交接：第一人称、区间与 token 数、只留最后两句', () => {
  const line = foldHandoverLine({
    tokens: 664400,
    seqStart: 1824,
    seqEnd: 3478,
    tail: [
      '2026-11-25T12:00:00.000Z 主人: 早先那句不算',
      '2026-11-25T14:00:00.000Z 主人: 收尾这句是最后说的',
      '2026-11-25T14:01:00.000Z 本鲸: 我把这一轮做完就写日报',
    ],
  })
  assert.match(line, /^我刚被折叠：seq 1824–3478，约 664k token。/)
  assert.match(line, /主人最后「收尾这句是最后说的」/)
  assert.match(line, /我最后「我把这一轮做完就写日报」/)
  assert.doesNotMatch(line, /早先那句不算/)
  assert.match(line, /stream\.jsonl/)
  assert.doesNotMatch(line, /下一步打算/) // 不猜打算，猜出来的会变成假记忆
})

test('折叠交接：超 60 字截断、缺区间也写得出来', () => {
  const long = '啊'.repeat(200)
  const line = foldHandoverLine({ tokens: 800, tail: [`2026-11-25T00:00:00.000Z 主人: ${long}`] })
  assert.match(line, /seq \?–\?，约 800 token/)
  assert.match(line, /主人最后「啊{60}…」/)
})

test('折叠交接：空链尾不硬凑', () => {
  const line = foldHandoverLine({ tokens: 12000, seqStart: 1, seqEnd: 2, tail: [] })
  assert.doesNotMatch(line, /压之前/)
  assert.match(line, /约 12k token/)
})

test('appendHandover 落到 handover/<年月>.md，只增不改', () => {
  const dir = mkdtempSync(join(tmpdir(), 'hc-handover-'))
  try {
    const store = new HippocampusStore(dir)
    const at = new Date(2026, 10, 25, 23, 5).getTime()
    const p = store.appendHandover('第一句', { at })
    store.appendHandover('第二句', { at: at + 60_000 })
    assert.equal(p, join(dir, 'handover', '2026-11.md'))
    const text = readFileSync(p, 'utf8')
    assert.match(text, /## 2026-11-25 23:05\n第一句/)
    assert.match(text, /## 2026-11-25 23:06\n第二句/)
    assert.equal(store.appendHandover('   '), null)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

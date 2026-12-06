import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import * as storeMod from '../lib/store.js'
import { HippocampusStore } from '../lib/store.js'
import { renderSnapshot } from '../lib/prompt.js'

// 2026-12-06：多窗口共用一份因果链 → 行尾带会话短 id，注入只留本窗说的话。
// 起因：别窗的对话被当成「本鲸说的」注入，15:46 那轮把主窗的吩咐当成自己的账（坑速查同名条目）。
const fresh = () => {
  const store = new HippocampusStore(mkdtempSync(join(tmpdir(), 'hc-chain-')))
  store.ensure()
  return store
}
const 注入 = (store, sid, chainLines = 6) => renderSnapshot({ store, chainLines, sid })

test('因果链：写侧带会话短 id，别窗的行不进本窗注入', () => {
  const store = fresh()
  store.appendChain('owner', '本窗说的第一句', { sid: 'session-aaaa1111-2222' })
  store.appendChain('owner', '别窗说的那一句', { sid: 'session-bbbb9999-3333' })
  store.appendChain('self', '本窗说的第二句', { sid: 'session-aaaa1111-2222' })

  assert.equal(storeMod.chainLineSid(store.chainTail(1)[0]), 'aaaa1111', '行尾应带 8 位会话短 id')

  const text = 注入(store, 'session-aaaa1111-2222')
  assert.ok(text.includes('本窗说的第一句'), '本窗的行应在注入里；实际：' + text)
  assert.ok(text.includes('本窗说的第二句'), '本窗的行应在注入里；实际：' + text)
  assert.ok(!text.includes('别窗说的那一句'), '别窗的行不该进本窗注入；实际：' + text)
  assert.ok(text.includes('另有 1 行来自别窗'), '别窗的行只报个数；实际：' + text)
})

test('因果链：没有会话标记的旧行留着，但要标「旧行·无归属」', () => {
  const store = fresh()
  store.appendChain('owner', '老格式的一行')
  store.appendChain('owner', '本窗的新行', { sid: 'session-cccc7777-1234' })
  const text = 注入(store, 'session-cccc7777-1234')
  assert.ok(text.includes('老格式的一行'), '旧行不能凭空消失；实际：' + text)
  assert.ok(text.includes('旧行·无归属'), '旧行要标出来；实际：' + text)
})

test('因果链：旧行再多也不挤掉本窗最新的行', () => {
  const store = fresh()
  for (let i = 0; i < 40; i += 1) store.appendChain('owner', '旧行第 ' + i + ' 句')
  store.appendChain('owner', '本窗最后一句', { sid: 'session-dddd5555-9876' })
  const text = 注入(store, 'session-dddd5555-9876', 6)
  assert.ok(text.includes('本窗最后一句'), '本窗最新行必须留下；实际：' + text)
  const 旧行数 = (text.match(/旧行·无归属/g) || []).length
  assert.ok(旧行数 <= 3, '旧行最多留 3 条，实际 ' + 旧行数)
})

test('因果链：chainTailFor 只取本会话的行，旧行留着、别窗的丢掉', () => {
  const store = fresh()
  store.appendChain('owner', '别窗一句', { sid: 'session-eeee1234-0000' })
  store.appendChain('owner', '本窗一句', { sid: 'session-ffff4321-0000' })
  store.appendChain('owner', '旧行一句')
  const tail = store.chainTailFor('session-ffff4321-0000', 6)
  assert.ok(tail.some((l) => l.includes('本窗一句')), '本窗的行要在；实际：' + tail.join(' | '))
  assert.ok(tail.some((l) => l.includes('旧行一句')), '旧行要在；实际：' + tail.join(' | '))
  assert.ok(!tail.some((l) => l.includes('别窗一句')), '别窗的行不该在；实际：' + tail.join(' | '))
})


test('因果链：别窗刷屏时本会话的行不会被整段挤出窗口', () => {
  const store = fresh()
  store.appendChain('owner', '本窗早先一句', { sid: 'session-cccc7777-0000' })
  for (let i = 0; i < 60; i += 1) store.appendChain('owner', '别窗刷屏' + i, { sid: 'session-dddd8888-0000' })
  const tail = store.chainTailFor('session-cccc7777-0000', 1)
  assert.equal(tail.length, 1, '只要 1 行；实际：' + tail.length)
  assert.ok(tail[0].includes('本窗早先一句'), '本窗行要在；实际：' + tail[0])
})

test('因果链：chainTailFor 传 0 或负数不返回任何行', () => {
  const store = fresh()
  store.appendChain('owner', 'a', { sid: 'session-cccc7777-0000' })
  assert.deepEqual(store.chainTailFor('session-cccc7777-0000', 0), [])
  assert.deepEqual(store.chainTailFor('session-cccc7777-0000', -5), [])
})


test('因果链：别窗刷屏时注入路径仍能取到本会话的行（复核第 3 轮驳回②）', () => {
  const store = fresh()
  store.appendChain('owner', '本窗今晚那一句', { sid: 'session-aaaa1111-2222' })
  for (let i = 0; i < 120; i += 1) store.appendChain('owner', '别窗刷屏' + i, { sid: 'session-bbbb9999-3333' })
  const text = 注入(store, 'session-aaaa1111-2222', 12)
  assert.ok(text.includes('本窗今晚那一句'), '本窗的行必须还在注入里；实际：' + text.slice(0, 400))
  assert.ok(text.includes('另有 120 行来自别窗的对话'), '别窗行只报个数；实际：' + text.slice(0, 400))
})

test('因果链：chainLines=0 时整块链不注入（关得掉）', () => {
  const store = fresh()
  store.appendChain('owner', '本窗关链测试', { sid: 'session-aaaa1111-2222' })
  store.appendChain('owner', '旧行关链测试')
  const text = 注入(store, 'session-aaaa1111-2222', 0)
  assert.ok(!text.includes('【因果链'), '关链时不该有链块；实际：' + text.slice(0, 300))
  assert.ok(!text.includes('本窗关链测试'), '关链时不该注入本窗行')
})


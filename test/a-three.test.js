// A 三件小事（2026-12-06 第十轮，主人 m25343 选的「修 A 的三件」）。
// 改前在前两条上必红；第三条（M5b 夹具 size）加在 seven-round-must.test.js 里。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { apply } from '../index.js'
import { HippocampusStore, KINDS } from '../lib/store.js'

function fakeCtx() {
  const tools = new Map()
  const ctx = {
    effect: (fn) => fn(),
    tools: { register: (def) => tools.set(def.name, def) },
    on: () => {},
    inject: (names, cb) => cb({ effect: (fn) => fn(), systemPrompt: { section: () => {}, context: () => {} } }),
  }
  return { ctx, tools }
}

async function setup() {
  const { ctx, tools } = fakeCtx()
  const dataDir = mkdtempSync(join(tmpdir(), 'hc-a3-'))
  await apply(ctx, { dataDir })
  return { tools, store: new HippocampusStore(dataDir), dataDir }
}

const 试 = async (fn) => { try { return await fn() } catch (e) { return { ok: false, error: e.message } } }
const 记 = (tools, args) => 试(() => tools.get('hc_remember').execute(args))

// A1：直调 store.put 传非法 kind 原来能原样落盘（判据那边的 kind 回退只挑分支、不改写落盘值）。
test('A1 store.put 显式传非法 kind：当场抛，抛完不留卡', () => {
  const store = new HippocampusStore(mkdtempSync(join(tmpdir(), 'hc-a3-s-')))
  store.ensure()
  assert.throws(() => store.put({ id: 'k1', kind: 'bogus', source: 'self', body: '这张不该落盘。' }), /kind/)
  assert.equal(store.get('k1'), undefined, '抛了就不该有文件')
  // 合法值照常落地，别把正常写法一起挡住
  store.put({ id: 'k2', kind: 'insight', source: 'self', body: '这张该落盘。' })
  assert.equal(store.get('k2').kind, 'insight')
  // 空串算没传（与 index.js 的「清理后为空就不算指定」同口径），落成默认 experience
  store.put({ id: 'k3', kind: '', source: 'self', body: '空 kind 当成没传。' })
  assert.equal(store.get('k3').kind, 'experience')
})

test('A1b 错误文案列出合法值，别只说非法', () => {
  const store = new HippocampusStore(mkdtempSync(join(tmpdir(), 'hc-a3-s2-')))
  store.ensure()
  try {
    store.put({ id: 'k9', kind: 'note', source: 'self', body: 'x' })
    assert.fail('该抛')
  } catch (e) {
    for (const k of KINDS) assert.ok(e.message.includes(k), '错误里要列出 ' + k)
  }
})

// A2：主路径传超过 10 条 links 原来直接 slice，第 11 条静默消失、note 不提；去重路那边有截断提示。
test('A2 直调传 11 条 links：note 说清只留前 10 条', async () => {
  const { tools, store } = await setup()
  const 链 = []
  for (let i = 1; i <= 11; i += 1) {
    store.put({ id: 'l' + i, kind: 'knowledge', source: 'self', body: '链目标 ' + i + '。' })
    链.push('l' + i)
  }
  const r = await 记(tools, { kind: 'knowledge', source: 'self', body: '这条要连十一条。', links: 链 })
  assert.equal(r.ok, true)
  assert.equal(store.get(r.id).links.length, 10, '落盘只留 10 条是既有上限')
  assert.match(String(r.note || ''), /11/, 'note 要说传了几条')
  assert.match(String(r.note || ''), /1 条没有写|1 条没写/, 'note 要说丢了几条')
})

test('A2b 传 10 条以内不许冒出截断提示', async () => {
  const { tools, store } = await setup()
  const 链 = []
  for (let i = 1; i <= 3; i += 1) {
    store.put({ id: 'z' + i, kind: 'knowledge', source: 'self', body: '链目标 ' + i + '。' })
    链.push('z' + i)
  }
  const r = await 记(tools, { kind: 'knowledge', source: 'self', body: '只连三条。', links: 链 })
  assert.equal(r.ok, true)
  assert.equal(store.get(r.id).links.length, 3)
  assert.ok(!/没有写/.test(String(r.note || '')), '没截断就别提截断')
})

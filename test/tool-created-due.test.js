// A：memory 工具能传 created / due_at（2026-12-06，修只读复核观察 A）
// B：去重并集遇到旧悬空链，不该让整次写入失败（观察 B）
//
// 病灶 A：store.put 层已经收 created/due_at，但 index.js 的 schema 是 additionalProperties:false、
// 字段清单里两个都没有 ⇒ 从 memory 工具这条路传进去是硬拒绝，第 1 条只修了半个身位。
// 病灶 B：去重命中时 links 并集把旧链原样带进 store.put，旧链里有一条指着已删的卡（remove 只挪 trash，
// 不清别人的 links），于是这次正常写入抛「links 里的 id 不存在」——召回炸完轮到写入炸。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { apply } from '../index.js'
import { HippocampusStore } from '../lib/store.js'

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
  const dataDir = mkdtempSync(join(tmpdir(), 'hc-cd-'))
  await apply(ctx, { dataDir })
  return { tools, store: new HippocampusStore(dataDir) }
}

const 约定正文 = '答应主人周四把注入里的错字改完。结清＝看过（主干 diff 里那行错字没了）。'

test('① 参数表里有 created 与 due_at（少了就写不进来）', async () => {
  const { tools } = await setup()
  const props = tools.get('hc_remember').parameters.properties
  assert.ok(props.created, 'additionalProperties:false 下，schema 没有 created 就是硬拒')
  assert.ok(props.due_at, 'due_at 同理')
})

test('② 传 created：落盘就是那一天，100 天兜底从它算起', async () => {
  const { tools, store } = await setup()
  const r = await tools.get('hc_remember').execute({
    kind: 'commitment', verify_ref: 'manual:测试夹具', owed_by: 'self', source: 'owner',
    body: 约定正文, created: '2026-11-01T00:00:00.000Z',
  })
  assert.equal(r.ok, true)
  const card = store.get(r.id)
  assert.equal(card.created, '2026-11-01T00:00:00.000Z', 'created 该是传入值，不是此刻')
  assert.equal(card.due_at, '2027-02-09T00:00:00.000Z', '兜底从 created+100 天算，不是从现在')
})

test('③ 传 due_at：按写明的兑现日算，不被兜底覆盖', async () => {
  const { tools, store } = await setup()
  const r = await tools.get('hc_remember').execute({
    kind: 'commitment', verify_ref: 'manual:测试夹具', owed_by: 'self', source: 'owner', body: 约定正文,
    created: '2026-11-01T00:00:00.000Z', due_at: '2026-12-05T00:00:00.000Z',
  })
  assert.equal(r.ok, true)
  assert.equal(store.get(r.id).due_at, '2026-12-05T00:00:00.000Z')
})

test('④ 非 ISO 的 due_at：拒写，并说清要写什么格式', async () => {
  const { tools, store } = await setup()
  let 结果 = null
  try {
    结果 = await tools.get('hc_remember').execute({
      kind: 'commitment', verify_ref: 'manual:测试夹具', owed_by: 'self', source: 'owner', body: 约定正文, due_at: '下周四',
    })
  } catch (e) {
    结果 = { ok: false, error: e.message }
  }
  assert.equal(结果.ok, false, '随便一句话不能当期限')
  assert.match(结果.error, /ISO/)
  assert.equal(store.all().length, 0, '拒了就一张都不该落盘')
})

test('⑤ 旧卡带悬空链：去重命中不再整次写失败，悬空那条被跳过', async () => {
  const { tools, store } = await setup()
  const b = await tools.get('hc_remember').execute({ kind: 'knowledge', source: 'owner', verify_ref: 'manual:测试夹具', tags: ['ws:链'], body: '仓库搬到城西。' })
  const a = await tools.get('hc_remember').execute({ kind: 'knowledge', source: 'owner', verify_ref: 'manual:测试夹具', tags: ['ws:链'], body: '办公室在二号楼。', links: [b.id] })
  store.remove(b.id)
  const again = await tools.get('hc_remember').execute({ kind: 'knowledge', source: 'owner', verify_ref: 'manual:测试夹具', tags: ['ws:链'], body: '办公室在二号楼。' })
  assert.equal(again.ok, true, '旧悬空链是旧账，不该让今天这次正常写入失败')
  assert.equal(again.dedupe, true)
  assert.deepEqual(store.get(a.id).links, [], '指着已删卡的那条该被跳过')
  assert.match(String(again.note), /已删|不存在|跳过/, '丢了几条要写进 note，别悄悄改')
})

test('⑥ 显式传一条不存在的链：仍然拒写', async () => {
  const { tools, store } = await setup()
  let 结果 = null
  try {
    结果 = await tools.get('hc_remember').execute({ kind: 'knowledge', source: 'owner', verify_ref: 'manual:测试夹具', body: '链到一张不存在的卡。', links: ['no-such-card'] })
  } catch (e) {
    结果 = { ok: false, error: e.message }
  }
  assert.equal(结果.ok, false, '明确要连的那条坏链还要拦')
  assert.match(结果.error, /不存在/)
  assert.equal(store.all().length, 0)
})

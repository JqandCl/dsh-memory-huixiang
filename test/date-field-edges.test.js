// 补修复核观察四条（2026-12-06）：日期字段的四个边界。
// 来源：subagent 4cbc4f97 复核 A/B 后报的 ②③ 与附带 (a)(b)；这四条都是那一轮改动自己开的口子。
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
  const dataDir = mkdtempSync(join(tmpdir(), 'hc-date-edge-'))
  await apply(ctx, { dataDir })
  return { tools, store: new HippocampusStore(dataDir), dataDir }
}

const 正文 = '答应主人周四把注入里的错字改完。结清＝看过（主干 diff 里那行错字没了）。'

test('① created 写了坏值就拒：不许静默退回「现在」', async () => {
  const { tools } = await setup()
  const t = tools.get('hc_remember')
  for (const 坏 of ['2026-13-45T00:00:00.000Z', 1700000000000, '下周四']) {
    const r = await t.execute({ kind: 'commitment', verify_ref: 'manual:测试夹具', owed_by: 'self', source: 'owner', body: 正文, created: 坏 })
    assert.equal(r.ok, false, 'created=' + String(坏) + ' 该被拒，实际写进去了')
    assert.match(r.error, /ISO/, '拒的理由要说清要 ISO（与 due_at 同一档口径）')
  }
})

test('② due_at 传空串：旧期限原样留着，不被改写成 created+100', async () => {
  const { tools, store } = await setup()
  const t = tools.get('hc_remember')
  const r1 = await t.execute({
    kind: 'commitment', verify_ref: 'manual:测试夹具', owed_by: 'self', source: 'owner', body: 正文,
    created: '2026-11-01T00:00:00.000Z', due_at: '2026-12-05T00:00:00.000Z',
  })
  assert.equal(r1.ok, true)
  // 带 id 续写本来就要重述正文（「body 不能为空」是既有口径），这里只验期限不被改写。
  const r2 = await t.execute({ id: r1.id, body: 正文, due_at: '' })
  assert.equal(r2.ok, true)
  const card = store.get(r1.id)
  assert.equal(card.due_at, '2026-12-05T00:00:00.000Z', '空串等于没传，不能变成「换了个期限」')
})

test('③ 幂等键带上 due_at：同 body 补期限不再被当重试吞掉', async () => {
  const { tools, store } = await setup()
  const t = tools.get('hc_remember')
  const 参数 = { kind: 'commitment', verify_ref: 'manual:测试夹具', owed_by: 'self', source: 'owner', body: 正文, created: '2026-11-01T00:00:00.000Z' }
  const r1 = await t.execute(参数)
  assert.equal(r1.ok, true)
  const 原期限 = store.get(r1.id).due_at
  assert.ok(原期限, '第一次该有 created+100 的兜底期限')
  // 同一份正文、10 分钟内再写一次，只是补上写明的兑现日：这是「改期限」，不是重试。
  const r2 = await t.execute({ ...参数, due_at: '2026-12-20T00:00:00.000Z' })
  assert.equal(r2.ok, true)
  assert.equal(store.get(r1.id).due_at, '2026-12-20T00:00:00.000Z', '补的期限必须落盘，不能被幂等键当成重试吞掉')
})

test('④ 旧链满 10 条时，新传的链也要留住（截断先丢旧尾巴）', async () => {
  const { tools, store } = await setup()
  const t = tools.get('hc_remember')
  // 链位用 store.put 直接造：走工具层会被窗口内去重合并成同一张（实测 10 次 execute 只出 1 个 id）。
  const 旧 = []
  for (let i = 0; i < 10; i += 1) {
    store.put({ id: 'm-edge-' + i, kind: 'knowledge', source: 'self', body: '旧卡 ' + i })
    旧.push('m-edge-' + i)
  }
  store.put({ id: 'm-edge-new', kind: 'knowledge', source: 'self', body: '后来才说的那条关系' })
  const 新 = { id: 'm-edge-new' }
  const 主正文 = '一张带满十条旧链的卡，正文要足够长以免和别的撞上。'
  const 主 = await t.execute({ kind: 'knowledge', source: 'self', body: 主正文, links: 旧 })
  assert.equal(主.ok, true)
  assert.equal(store.get(主.id).links.length, 10)
  // 不带 id、同正文再写一次：走的是去重命中（不是续写），链接按并集处理。
  const r2 = await t.execute({ kind: 'knowledge', source: 'self', body: 主正文, links: [新.id] })
  assert.equal(r2.ok, true)
  const 链 = store.get(主.id).links
  assert.equal(链.length, 10, '上限还是 10 条')
  assert.ok(链.includes(新.id), '新传的链排在前面，该留住')
})

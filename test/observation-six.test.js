// 复核（7c59ea05）报的六条观察里的五条（2026-12-06，主人 08:55 选「先修那 6 条」）
// 观察 1（supersedes 重试建第二张）不改，语义如此，理由写在 3.0 复核记录，不在这里测。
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
  const dataDir = mkdtempSync(join(tmpdir(), 'hc-ob6-'))
  await apply(ctx, { dataDir })
  return { tools, store: new HippocampusStore(dataDir) }
}

const 约定正文 = '答应主人周四把注入里的错字改完。结清＝看过（主干 diff 里那行错字没了）。'
const 试 = async (fn) => { try { return await fn() } catch (e) { return { ok: false, error: e.message } } }

test('观察2 去重命中时给知识卡传 due_at：拒写，不许偷偷落成期限', async () => {
  const { tools, store } = await setup()
  const 首 = await tools.get('hc_remember').execute({ kind: 'knowledge', source: 'owner', verify_ref: 'manual:测试夹具', body: '仓库搬到城西了。' })
  const r = await 试(() => tools.get('hc_remember').execute({ kind: 'knowledge', source: 'owner', verify_ref: 'manual:测试夹具', body: '仓库搬到城西了。', due_at: '2026-12-25T00:00:00.000Z' }))
  assert.equal(r.ok, false, '知识卡没有期限这回事，传了要拒')
  assert.match(String(r.error), /约定卡|commitment/)
  assert.equal(store.get(首.id).due_at, undefined, '旧知识卡不该被写上 due_at')
})

test('观察2 新建知识卡传 due_at：一样拒写', async () => {
  const { tools, store } = await setup()
  const r = await 试(() => tools.get('hc_remember').execute({ kind: 'knowledge', source: 'owner', verify_ref: 'manual:测试夹具', body: '海边那家面馆换老板了。', due_at: '2026-12-25T00:00:00.000Z' }))
  assert.equal(r.ok, false)
  assert.equal(store.all().length, 0, '拒了就一张都不该落盘')
})

test('观察4 斜杠日期：拒写，并说清要 ISO', async () => {
  const { tools, store } = await setup()
  const r = await 试(() => tools.get('hc_remember').execute({ kind: 'commitment', verify_ref: 'manual:测试夹具', owed_by: 'self', source: 'owner', body: 约定正文, due_at: '2026/12/25' }))
  assert.equal(r.ok, false, 'Date.parse 吃得下斜杠，但落盘后读的人认不出它是哪一天')
  assert.match(String(r.error), /ISO/)
  assert.equal(store.all().length, 0)
})

test('观察3 纯空格 due_at：当成没传，不许当坏值报错', async () => {
  const { tools, store } = await setup()
  const r = await tools.get('hc_remember').execute({ kind: 'commitment', verify_ref: 'manual:测试夹具', owed_by: 'self', source: 'owner', body: 约定正文, due_at: '   ' })
  assert.equal(r.ok, true, '空格和空串该是同一种意思')
  const card = store.get(r.id)
  assert.ok(card.due_at, '没写期限就该按 created+100 兜底')
  assert.notEqual(card.due_at, '   ')
})

test('观察5 旧链满 10 条还加了新链：写进去，但要把截断说出来', async () => {
  const { tools, store } = await setup()
  const 旧 = []
  for (let i = 0; i < 10; i += 1) {
    const c = store.put({ id: 'm-oldchain' + i, kind: 'knowledge', source: 'owner', verify_ref: 'manual:测试夹具', title: '旧链' + i, body: '旧链第 ' + i + ' 张。', tags: ['ws:链'] })
    旧.push(c.id)
  }
  const 目标 = store.put({ id: 'm-chainhost', kind: 'knowledge', source: 'owner', verify_ref: 'manual:测试夹具', title: '办公室', body: '办公室在二号楼。', tags: ['ws:链'], links: 旧 })
  const 新 = await tools.get('hc_remember').execute({ kind: 'knowledge', source: 'owner', verify_ref: 'manual:测试夹具', body: '第三食堂在楼下。' })
  const r = await tools.get('hc_remember').execute({ kind: 'knowledge', source: 'owner', verify_ref: 'manual:测试夹具', body: '办公室在二号楼。', tags: ['ws:链'], links: [新.id] })
  assert.equal(r.ok, true)
  assert.ok(store.get(目标.id).links.includes(新.id), '新链要留住（新链在前）')
  assert.match(String(r.note), /10 条|上限|截断/, '丢了哪几条要说出来，别静默 slice')
})

test('观察6 去重命中时传了个新的 created：note 要说清没生效', async () => {
  const { tools, store } = await setup()
  const 首 = await tools.get('hc_remember').execute({ kind: 'knowledge', source: 'owner', verify_ref: 'manual:测试夹具', body: '双十一买了台吸尘器。' })
  const r = await tools.get('hc_remember').execute({ kind: 'knowledge', source: 'owner', verify_ref: 'manual:测试夹具', body: '双十一买了台吸尘器。', created: '2026-10-01T00:00:00.000Z' })
  assert.equal(r.ok, true)
  assert.equal(r.dedupe, true)
  assert.notEqual(store.get(首.id).created, '2026-10-01T00:00:00.000Z', '成卡时间不漂')
  assert.match(String(r.note), /created/, '没生效就要说，不能 ok:true 装没事')
})

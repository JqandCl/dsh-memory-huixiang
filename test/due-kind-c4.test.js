// C4：约定卡四个新字段（due_kind / interval_days / last_done_at / verify_ref）三处同落
// （2026-12-06，3.2 定稿 C4）
//
// 三处＝lib/store.js 的 FIELDS 读侧、store.put 的写侧校验、index.js 的 schema 与透传。
// 前几批栽过的形状：只修写入层不收工具层 ⇒ additionalProperties:false 直接硬拒；
// 只修一条路径 ⇒ 去重命中时字段静默不落，回了 ok 但磁盘没变。这两条都在这份测试里钉住。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { apply } from '../index.js'
import * as storeMod from '../lib/store.js'
// 用 namespace + 兜底常量：改前 lib/store.js 没有这两个导出，静态解构会让整个文件加载失败——
// 那样改前就是「一个语法错」而不是八条断言红，看不出哪条判据在起作用。
const HippocampusStore = storeMod.HippocampusStore
const FIELDS = storeMod.FIELDS || []
const DUE_KINDS = storeMod.DUE_KINDS || ['exact', 'interval', 'fallback']
const VERIFY_PREFIX = storeMod.VERIFY_PREFIX || ['cmd', 'path', 'rpid', 'quote']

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
  const dataDir = mkdtempSync(join(tmpdir(), 'hc-c4-'))
  await apply(ctx, { dataDir })
  return { tools, store: new HippocampusStore(dataDir) }
}

const 约定正文 = '每七天核一次 B 站那三条回复还看不看得见。结清＝做过（页面上能看见任意一条）。'

test('① schema 与 FIELDS 都有这四个字段（漏一处就是硬拒或写不进）', async () => {
  const { tools } = await setup()
  const props = tools.get('hc_remember').parameters.properties
  for (const k of ['due_kind', 'interval_days', 'last_done_at', 'verify_ref']) {
    assert.ok(props[k], 'additionalProperties:false 下，schema 没有 ' + k + ' 就是硬拒')
    assert.ok(FIELDS.some((f) => f.key === k), 'FIELDS 读侧没有 ' + k + '，写进去也读不回来')
  }
  assert.deepEqual(props.due_kind.enum, DUE_KINDS, '枚举要跟 store 的 DUE_KINDS 同一份，别各写一套')
})

test('② 传 due_kind: interval + interval_days：原样落盘', async () => {
  const { tools, store } = await setup()
  const r = await tools.get('hc_remember').execute({
    kind: 'commitment', verify_ref: 'manual:测试夹具', owed_by: 'self', source: 'owner', body: 约定正文,
    due_kind: 'interval', interval_days: 7, last_done_at: '2026-11-20T00:00:00.000Z',
  })
  assert.equal(r.ok, true)
  const c = store.get(r.id)
  assert.equal(c.due_kind, 'interval')
  assert.equal(c.interval_days, 7)
  assert.equal(c.last_done_at, '2026-11-20T00:00:00.000Z')
})

test('③ due_kind: none 当场拒，并指路去写「放下:」', async () => {
  const { tools, store } = await setup()
  const r = await tools.get('hc_remember').execute({
    kind: 'commitment', verify_ref: 'manual:测试夹具', owed_by: 'self', source: 'owner', body: 约定正文, due_kind: 'none',
  })
  assert.equal(r.ok, false, 'none 不给口子：这不是「没类型」，是「我放弃了」，两件事')
  assert.match(r.error, /放下:/)
  assert.equal(store.all().length, 0)
})

test('④ 非法 due_kind 拒，文案把三个合法值列全', async () => {
  const { tools, store } = await setup()
  const r = await tools.get('hc_remember').execute({
    kind: 'commitment', verify_ref: 'manual:测试夹具', owed_by: 'self', source: 'owner', body: 约定正文, due_kind: 'monthly',
  })
  assert.equal(r.ok, false)
  for (const k of DUE_KINDS) assert.match(r.error, new RegExp(k))
  assert.equal(store.all().length, 0)
})

test('⑤ 知识卡传 due_kind：拒（约定字段只在约定卡上有意义）', async () => {
  const { tools, store } = await setup()
  const r = await tools.get('hc_remember').execute({ kind: 'knowledge', source: 'owner', body: '仓库搬到城西。', due_kind: 'interval', interval_days: 7 })
  assert.equal(r.ok, false)
  assert.match(r.error, /只给约定卡用/)
  assert.equal(store.all().length, 0)
})

test('⑥ verify_ref：合法前缀落盘，非法前缀拒', async () => {
  const { tools, store } = await setup()
  const ok = await tools.get('hc_remember').execute({
    kind: 'commitment', owed_by: 'self', source: 'owner', body: 约定正文, verify_ref: 'rpid:322209863889',
  })
  assert.equal(ok.ok, true)
  assert.equal(store.get(ok.id).verify_ref, 'rpid:322209863889')
  const bad = await tools.get('hc_remember').execute({
    kind: 'commitment', owed_by: 'self', source: 'owner', body: 约定正文 + '（第二张）', verify_ref: '看心情',
  })
  assert.equal(bad.ok, false)
  for (const p of VERIFY_PREFIX) assert.match(bad.error, new RegExp(p))
  assert.equal(store.all().length, 1, '拒了就不该多出一张')
})

test('⑦ 同 body 十秒内补 due_kind：不被当重试吞掉（幂等键要覆盖它）', async () => {
  const { tools, store } = await setup()
  const a = await tools.get('hc_remember').execute({ kind: 'commitment', verify_ref: 'manual:测试夹具', owed_by: 'self', source: 'owner', body: 约定正文 })
  const b = await tools.get('hc_remember').execute({ kind: 'commitment', verify_ref: 'manual:测试夹具', owed_by: 'self', source: 'owner', body: 约定正文, due_kind: 'interval', interval_days: 14 })
  assert.equal(b.ok, true)
  assert.equal(store.all().length, 1, '同一句话还是同一张卡')
  const c = store.get(a.id)
  assert.equal(c.due_kind, 'interval', '补的 due_kind 要落盘——幂等键不带它就会被当成重试')
  assert.equal(c.interval_days, 14)
})

test('⑧ 去重分支也判约定字段：老知识卡再提一次时传 due_kind 同样拒', async () => {
  const { tools } = await setup()
  await tools.get('hc_remember').execute({ kind: 'knowledge', source: 'owner', verify_ref: 'manual:测试夹具', body: '仓库搬到城西。' })
  const r = await tools.get('hc_remember').execute({ kind: 'knowledge', source: 'owner', verify_ref: 'manual:测试夹具', body: '仓库搬到城西。', due_kind: 'exact' })
  assert.equal(r.ok, false, '去重路径不判就等于给知识卡开了个后门')
  assert.match(r.error, /只给约定卡用/)
})

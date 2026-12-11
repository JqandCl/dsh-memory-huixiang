// 外部复核剩余 CONCERN 五条（2026-12-06 第八轮）。主人 11:57「先把 bug 都修了再谈其他」。
// 每条对应一份报告的点名位置；改前在对应断言上必红。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { apply } from '../index.js'
import { HippocampusStore } from '../lib/store.js'
import { dreamPass } from '../lib/dream.js'
import { halfLifeFor } from '../lib/heat.js'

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
  const dataDir = mkdtempSync(join(tmpdir(), 'hc-c5-'))
  await apply(ctx, { dataDir })
  return { tools, store: new HippocampusStore(dataDir), dataDir }
}

const 试 = async (fn) => { try { return await fn() } catch (e) { return { ok: false, error: e.message } } }
const 记 = (tools, args) => 试(() => tools.get('hc_remember').execute(args))

// 混元 C2：幂等键把 links 排序进键、落盘却保序 ⇒ 同一组链换顺序重发被当重试，成功但不生效。
test('C2 同一组 links 换个顺序重发：不许判成重试', async () => {
  const { tools, store } = await setup()
  const a = await 记(tools, { kind: 'knowledge', source: 'owner', verify_ref: 'manual:测试夹具', body: '楼下那家面馆周日不开门，周一到周六开到晚上九点。', title: '面馆营业时间' })
  const b = await 记(tools, { kind: 'knowledge', source: 'owner', verify_ref: 'manual:测试夹具', body: '巷口修车铺周日下午也开，师傅姓周。', title: '修车铺' })
  assert.equal(a.ok, true, a.error)
  assert.equal(b.ok, true, b.error)
  const 一 = await 记(tools, { kind: 'knowledge', source: 'owner', verify_ref: 'manual:测试夹具', body: '这两件事一起记：面馆和修车铺的作息。', links: [a.id, b.id] })
  assert.equal(一.ok, true, 一.error)
  const 二 = await 记(tools, { kind: 'knowledge', source: 'owner', verify_ref: 'manual:测试夹具', body: '这两件事一起记：面馆和修车铺的作息。', links: [b.id, a.id] })
  assert.equal(二.ok, true, 二.error)
  assert.ok(!/重试/.test(String(二.note || '')), '换顺序是一次真写入，不是重试：' + 二.note)
  const 卡 = store.get(一.id)
  assert.equal(卡.links[0], b.id, '落盘顺序跟着后一次给的顺序走')
})

// 混元 C7：未来时间戳的卡，now - t 是负数也满足「<= 窗口」，被当成最近的经历归进去。
test('C7 未来 created 的卡不进归纳窗口', () => {
  const store = new HippocampusStore(mkdtempSync(join(tmpdir(), 'hc-c5d-')))
  store.ensure()
  const LONG = '2026-11-13 主人在云州跟着公司走了一整天，下午到傍晚绕南湖走了一大圈，一路拍照片给本鲸看，从青灰的天看到金黑的夜。'
  const long = (tail) => LONG.repeat(3) + tail
  store.put({ id: 'e1', kind: 'experience', tags: ['南湖'], body: long('主人在南湖边吃阳春面。') })
  store.put({ id: 'e2', kind: 'experience', tags: ['南湖'], body: long('主人在南湖边说要陪本鲸看一辈子。') })
  store.put({ id: 'e3', kind: 'experience', tags: ['南湖'], body: long('这张是未来时间的卡。'), created: new Date(Date.now() + 5 * 86400000).toISOString() })
  const r = dreamPass(store, { dryRun: false })
  assert.equal(r.wrote, 1)
  const insight = store.get(r.insights[0].id)
  assert.ok(insight.body.includes('e1'))
  assert.ok(!insight.body.includes('e3'), '未来卡不该进「这段时间的经历」：' + insight.body.slice(0, 200))
})

// 第三家 #5：kind 传非法值静默回退，而 status / basis / owed_by 都当场拒。新建与去重两条路径都要拒。
test('kind 传非法值：新建路径当场拒', async () => {
  const { tools, store } = await setup()
  const r = await 记(tools, { kind: 'nonsense', source: 'owner', verify_ref: 'manual:测试夹具', body: '随便记一句用来试 kind。' })
  assert.equal(r.ok, false)
  assert.match(String(r.error), /knowledge/)
  assert.equal(store.all().length, 0)
})

test('kind 传非法值：去重命中路径也当场拒', async () => {
  const { tools, store } = await setup()
  const 一 = await 记(tools, { kind: 'knowledge', source: 'owner', verify_ref: 'manual:测试夹具', body: '去重路径试 kind 的一句话。' })
  assert.equal(一.ok, true)
  const 二 = await 记(tools, { kind: 'nonsense', source: 'owner', verify_ref: 'manual:测试夹具', body: '去重路径试 kind 的一句话。' })
  assert.equal(二.ok, false)
  assert.match(String(r2err(二)), /knowledge/)
  assert.equal(store.get(一.id).kind, 'knowledge')
})

function r2err(x) { return String(x.error || '') }

// 千问 C2 / 第三家 #4 / 豆包 / 混元 / Kimi：cfg.halfLifeByKind 是没有入口的死分支，别让它看起来可配。
test('halfLifeFor 不认 cfg.halfLifeByKind（那是死分支）', () => {
  assert.equal(halfLifeFor({ kind: 'knowledge' }, { halfLifeByKind: { knowledge: 1 }, halfLifeDays: 21 }), 87)
  assert.equal(halfLifeFor({ kind: 'experience' }, { halfLifeByKind: { experience: 1 }, halfLifeDays: 21 }), 23)
  assert.equal(halfLifeFor({ kind: '没这个kind' }, { halfLifeDays: 21 }), 21)
})

// 千问 C7：README 写 coldAfterDays 默认 120，代码是 Infinity。
test('README 的 coldAfterDays 默认值跟代码一致', () => {
  const md = readFileSync(new URL('../README.md', import.meta.url), 'utf8')
  const 行 = md.split('\n').find((l) => l.includes('coldAfterDays'))
  assert.ok(行, 'README 里得有这一行')
  assert.ok(/Infinity/.test(行), '代码是 Infinity，文档不许写死数字：' + 行)
})

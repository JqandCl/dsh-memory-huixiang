// A1（2026-12-12）判据：owner 断言要可核（甲）＋ 卡上记出处窗口（丙）。
// 这三件事一起测，因为它们共用同一条边界：**老卡不该被新规矩锁死**。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { HippocampusStore, checkOwnerEvidence } from '../lib/store.js'
import { renderSnapshot } from '../lib/prompt.js'

const fresh = () => {
  const store = new HippocampusStore(mkdtempSync(join(tmpdir(), 'hc-owner-')))
  store.ensure()
  return store
}

// ── 甲：三种情形 ──
test('甲①：新建 owner 卡没判据 → 拒，且没落盘', () => {
  const store = fresh()
  assert.throws(
    () => store.put({ id: 'ev1', body: '主人说改天吃饭。', source: 'owner' }),
    /source: owner 表示「主人亲口说的」/,
  )
  assert.equal(store.get('ev1'), undefined)
})

test('甲②：self 升 owner 没判据 → 拒', () => {
  const store = fresh()
  store.put({ id: 'ev2', body: '我先推的一条推断。', source: 'self' })
  assert.throws(
    () => store.put({ ...store.get('ev2'), source: 'owner' }),
    /要给判据/,
  )
  // 拒了就是拒了：卡的 source 还是 self，没有「悄悄降级」也没有「悄悄写进去」。
  assert.equal(store.get('ev2').source, 'self')
})

test('甲③：老 owner 卡整卡回写 → 放行（不锁死 224 张老卡）', () => {
  const store = fresh()
  store.put({ id: 'ev3', body: '主人说改天吃饭。', source: 'owner', verify_ref: 'manual:他口头说的，没留字据' })
  const card = store.get('ev3')
  assert.doesNotThrow(() => store.put({ ...card, body: card.body + '（补一句）' }))
  assert.equal(store.get('ev3').source, 'owner')
})

test('甲④：owner 卡带非 quote 判据（manual/rpid）→ 不用核流水', () => {
  const store = fresh()
  assert.equal(checkOwnerEvidence({ source: 'owner', verify_ref: 'manual:只有我们俩记得' }, null, store), null)
  assert.equal(checkOwnerEvidence({ source: 'owner', verify_ref: 'rpid:123456@BV1xx411c7mD' }, null, store), null)
})

// ── 甲：quote 要真核 ──
test('甲⑤：quote 的原话能在流水里逐字搜到 → 放行', () => {
  const store = fresh()
  store.appendStream({ role: 'owner', text: '以后删除先挪进 trash，不直接 rm。', sessionId: 'ws-a18545c5' })
  assert.doesNotThrow(() => store.put({
    id: 'ev5', body: '主人说删除先挪 trash。', source: 'owner',
    verify_ref: 'quote:以后删除先挪进 trash',
  }))
})

test('甲⑥：quote 的原话搜不到 → 拒（伪造的 quote 过不去）', () => {
  const store = fresh()
  store.appendStream({ role: 'owner', text: '今天想吃素菜。', sessionId: 'ws-a18545c5' })
  assert.throws(
    () => store.put({ id: 'ev6', body: '主人同意了。', source: 'owner', verify_ref: 'quote:主人同意了' }),
    /原话流水里搜不到/,
  )
})

test('甲⑦：原话只在本鲸自己的流水行里 → 不算（role 必须是 owner）', () => {
  const store = fresh()
  store.appendStream({ role: 'self', text: '我觉得主人会同意的。', sessionId: 'ws-a18545c5' })
  assert.throws(
    () => store.put({ id: 'ev7', body: '主人同意了。', source: 'owner', verify_ref: 'quote:我觉得主人会同意的' }),
    /原话流水里搜不到/,
  )
})

test('甲⑧：quote 后面是空壳 → 拒', () => {
  const store = fresh()
  assert.match(checkOwnerEvidence({ source: 'owner', verify_ref: 'quote:。' }, null, store), /至少两个字/)
})

// ── 丙：出处窗口 ──
test('丙①：磁盘上只存字段，source 行不带 ws（带进 source 行会让往返校验读回「self · ws:…」判成写坏）', () => {
  const store = fresh()
  store.put({ id: 'ws1', body: '一条知识。', source: 'self', src_ws: 'a18545c5-347b-414b-82c4-3ae84fee9036' })
  const raw = readFileSync(join(store.notesDir, 'ws1.md'), 'utf8')
  assert.match(raw, /^source: self$/m)
  assert.match(raw, /^src_ws: a18545c5-347b-414b-82c4-3ae84fee9036$/m)
  assert.equal(store.get('ws1').src_ws, 'a18545c5-347b-414b-82c4-3ae84fee9036')
  // 注入行才印，且只印前 8 位、放卡尾（行首不能动：整段前缀缓存靠它）。
  const snap = renderSnapshot({ store, hot: [store.get('ws1')] })
  assert.match(snap, /ws:a18545c5\b/)
  assert.doesNotMatch(snap, /ws:a18545c5-347b/)
})

test('丙①b：没有 src_ws 的卡，注入行末尾一个字节都不多', () => {
  const store = fresh()
  store.put({ id: 'ws1b', body: '一条知识。', source: 'self' })
  const snap = renderSnapshot({ store, hot: [store.get('ws1b')] })
  assert.doesNotMatch(snap, /ws:/)
})

test('丙②：老卡没 src_ws → frontmatter 一个字都不多（378 张老卡形状不变）', () => {
  const store = fresh()
  store.put({ id: 'ws2', body: '一条知识。', source: 'self' })
  const raw = readFileSync(join(store.notesDir, 'ws2.md'), 'utf8')
  assert.match(raw, /^source: self$/m)
  assert.doesNotMatch(raw, /src_ws|src_uid/)
})

test('丙③：出处保真——续写改 src_ws 也以磁盘为准（记出处，不记「最后谁碰过」）', () => {
  const store = fresh()
  store.put({ id: 'ws3', body: '一条知识。', source: 'self', src_ws: 'aaaaaaaa-1111' })
  store.put({ ...store.get('ws3'), src_ws: 'bbbbbbbb-2222' })
  assert.equal(store.get('ws3').src_ws, 'aaaaaaaa-1111')
})

test('丙④：src_uid 先定义、暂不写；写了也照实存（A2 接 QQ 用）', () => {
  const store = fresh()
  store.put({ id: 'ws4', body: '一条知识。', source: 'self', src_ws: 'a18545c5-x', src_uid: '261668622' })
  const raw = readFileSync(join(store.notesDir, 'ws4.md'), 'utf8')
  assert.match(raw, /^src_uid: 261668622$/m)
  assert.equal(store.get('ws4').src_uid, '261668622')
})

// ── 约定字段边界（2026-12-12 修：verify_ref 从「约定卡专用」放宽成「证据字段」） ──
// 放宽的原因：owner 断言的证据就是 verify_ref，而那条老判据按 kind 拦，事实卡根本带不了它。
// 放宽的边界：只放开 verify_ref；due_kind / interval_days / last_done_at / due_at 仍然只给约定卡。
test('边界①：事实卡带 verify_ref 不再被拒，且它就是这个来源的证据', async () => {
  const { apply } = await import('../index.js')
  const dataDir = mkdtempSync(join(tmpdir(), 'hc-owner-tool-'))
  const tools = new Map()
  const ctx = {
    effect: (fn) => fn(),
    tools: { register: (d) => tools.set(d.name, d) },
    on: () => {},
    inject: (names, cb) => cb({ effect: (fn) => fn(), systemPrompt: { section: () => {}, context: () => {} } }),
  }
  await apply(ctx, { dataDir })
  const t = tools.get('hc_remember')
  const ok = await t.execute({ body: '主人说不吃肥肉。', kind: 'knowledge', source: 'owner', verify_ref: 'manual:他当面说的', title: '不吃肥肉' })
  assert.equal(ok.ok, true, '知识卡带 verify_ref 应写成功；实际 ' + JSON.stringify(ok))
  const raw = readFileSync(join(dataDir, 'notes', ok.id + '.md'), 'utf8')
  assert.match(raw, /^verify_ref: manual:他当面说的$/m, '证据要落进卡里；实际：' + raw)
})

test('边界②：期限字段仍然只给约定卡（别把放宽顺手放大）', async () => {
  const { apply } = await import('../index.js')
  const dataDir = mkdtempSync(join(tmpdir(), 'hc-owner-tool2-'))
  const tools = new Map()
  const ctx = {
    effect: (fn) => fn(),
    tools: { register: (d) => tools.set(d.name, d) },
    on: () => {},
    inject: (names, cb) => cb({ effect: (fn) => fn(), systemPrompt: { section: () => {}, context: () => {} } }),
  }
  await apply(ctx, { dataDir })
  const t = tools.get('hc_remember')
  const bad = await t.execute({ body: '主人说不吃肥肉。', kind: 'knowledge', source: 'owner', verify_ref: 'manual:他当面说的', due_kind: 'interval', title: '不吃肥肉' })
  assert.equal(bad.ok, false, '知识卡带 due_kind 仍应被拒；实际 ' + JSON.stringify(bad))
  assert.match(String(bad.error), /due_kind/, '拒写理由要点名 due_kind；实际：' + bad.error)
})

// ── 只读复核（2026-12-12）挑出的两处补丁，各钉一条 ──
test('复核①：老卡本来没有 src_ws，续写也不会凭空长出来（出处冻结）', () => {
  const store = fresh()
  store.put({ id: 'rf1', body: '一条知识。', source: 'self' })
  store.put({ ...store.get('rf1'), body: '改了个字。', src_ws: 'cccccccc-3333' })
  assert.equal(store.get('rf1').src_ws, undefined, '续写不该给老卡加出处；实际 ' + String(store.get('rf1').src_ws))
  const raw = readFileSync(join(store.notesDir, 'rf1.md'), 'utf8')
  assert.doesNotMatch(raw, /src_ws/)
})

test('复核②：卡上已有判据，升格 owner 时不必重传（不重传也有证据）', async () => {
  const { apply } = await import('../index.js')
  const dataDir = mkdtempSync(join(tmpdir(), 'hc-owner-tool3-'))
  const tools = new Map()
  const ctx = {
    effect: (fn) => fn(),
    tools: { register: (d) => tools.set(d.name, d) },
    on: () => {},
    inject: (names, cb) => cb({ effect: (fn) => fn(), systemPrompt: { section: () => {}, context: () => {} } }),
  }
  await apply(ctx, { dataDir })
  const t = tools.get('hc_remember')
  const first = await t.execute({ body: '主人说不吃肥肉。', kind: 'knowledge', source: 'self', verify_ref: 'manual:他当面说的', title: '不吃肥肉' })
  assert.equal(first.ok, true, '先按 self 写入应成功；实际 ' + JSON.stringify(first))
  // 升格：这次不带 verify_ref，但卡上那张就是证据。
  const up = await t.execute({ id: first.id, body: '主人说不吃肥肉。', kind: 'knowledge', source: 'owner', title: '不吃肥肉' })
  assert.equal(up.ok, true, '卡上已有判据时升格应放行；实际 ' + JSON.stringify(up))
  const raw = readFileSync(join(dataDir, 'notes', first.id + '.md'), 'utf8')
  assert.match(raw, /^source: owner$/m)
  assert.match(raw, /^verify_ref: manual:他当面说的$/m)
})

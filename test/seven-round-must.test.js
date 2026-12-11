// 七家外部复核合并出的六条 MUST（2026-12-06 第七轮）。主人 10:59「怎么修就是你的专业了」。
// 每条都对应一份报告的点名位置，改前在这些断言上必红。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readdirSync, existsSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { apply } from '../index.js'
import { HippocampusStore } from '../lib/store.js'
import { streamStats, localDay } from '../lib/stream.js'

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
  const dataDir = mkdtempSync(join(tmpdir(), 'hc-7r-'))
  await apply(ctx, { dataDir })
  return { tools, store: new HippocampusStore(dataDir), dataDir }
}

const 试 = async (fn) => { try { return await fn() } catch (e) { return { ok: false, error: e.message } } }
const 记 = (tools, args) => 试(() => tools.get('hc_remember').execute(args))

// M1（DS）：幂等键里「没传」和「传空串」原来是同一个键，想清空的写入被当重试吞掉。
test('M1 幂等键三态：不传与传空串不是同一次写入', async () => {
  const { tools } = await setup()
  const 一 = await 记(tools, { kind: 'knowledge', source: 'owner', verify_ref: 'manual:测试夹具', body: '楼下那家面馆周日不开门。' })
  assert.equal(一.ok, true)
  const 二 = await 记(tools, { kind: 'knowledge', source: 'owner', verify_ref: 'manual:测试夹具', body: '楼下那家面馆周日不开门。', status_note: '' })
  assert.equal(二.ok, true)
  // 幂等键里「没传」与「传空串」同键时，这次会被判成「10 分钟前那次的重试」直接返回，清空根本没落盘。
  assert.ok(!/重试/.test(String(二.note || '')), '不许当重试吞掉：' + 二.note)
})

// M6（豆包 #2 / 混元 C4 / Kimi MUST）：去重分支原来绕过 basis 与 source 的矛盾校验。
test('M6 去重命中时 basis 与 source 矛盾：拒写', async () => {
  const { tools, store } = await setup()
  await 记(tools, { kind: 'knowledge', source: 'self', body: '主人说他不吃肥肉。' })
  const r = await 记(tools, { kind: 'knowledge', source: 'self', body: '主人说他不吃肥肉。', basis: 'user_statement' })
  assert.equal(r.ok, false, 'self 推的东西不能挂主人的原话依据')
  assert.match(String(r.error), /矛盾/)
  assert.equal(store.all().length, 1)
})

// M1 的另一半：去重分支的 created 坏值提示原来是 clean() 判的，数字被抹成空串 ⇒ 零提示。
test('M2 去重命中时 created 坏值：拒写并说清要 ISO', async () => {
  const { tools } = await setup()
  await 记(tools, { kind: 'knowledge', source: 'owner', verify_ref: 'manual:测试夹具', body: '书房那盏灯换成暖光了。' })
  const r = await 记(tools, { kind: 'knowledge', source: 'owner', verify_ref: 'manual:测试夹具', body: '书房那盏灯换成暖光了。', created: 1700000000000 })
  assert.equal(r.ok, false)
  assert.match(String(r.error), /ISO/)
})

// 千问 C2 / Kimi：约定卡降成知识卡，期限还留着 ⇒ 字段语义被污染。
test('kind 降级时把期限清掉，不许留一张带 due_at 的知识卡', async () => {
  const { tools, store } = await setup()
  const 正文 = '答应主人周四把注入里的错字改完。结清＝看过（主干 diff 里那行错字没了）。'
  const 首 = await 记(tools, { kind: 'commitment', verify_ref: 'manual:测试夹具', owed_by: 'self', source: 'owner', body: 正文, due_at: '2027-03-01T00:00:00.000Z' })
  assert.equal(首.ok, true, 首.error)
  const 二 = await 记(tools, { kind: 'knowledge', source: 'owner', body: 正文 })
  assert.equal(二.ok, true)
  const card = store.get(首.id)
  assert.equal(card.kind, 'knowledge')
  assert.equal(card.due_at, undefined, '不承诺了就不该还挂着兑现日')
})

// M3（DS C6 / 千问 M2 / 混元）：contentChanged 比的是白名单，只改期限这类新字段不算改写 ⇒ 不留旧版。
test('M3 只改 due_at 也要留一份旧版', async () => {
  const { store, dataDir } = await setup()
  const c = store.put({ id: 'm-due-hist', kind: 'commitment', verify_ref: 'manual:测试夹具', owed_by: 'self', source: 'owner', body: '答应主人五一前把书架装好。结清＝做过（书架立在墙边）。', due_at: '2027-05-01T00:00:00.000Z' })
  store.put({ ...c, body: c.body, due_at: '2027-06-01T00:00:00.000Z' })
  const dir = join(dataDir, 'history', String(c.id))
  assert.ok(existsSync(dir), '改期限也要留旧版，不然覆盖完翻不回去')
  assert.equal(readdirSync(dir).filter((f) => f.endsWith('.md')).length, 1)
})

// M4（千问 M3）：同日同 id 删→重建→再删，回收副本原来会被同名覆盖。
test('M4 同日两次删同一 id：两份回收副本都在', async () => {
  const { store, dataDir } = await setup()
  const c = store.put({ id: 'm-dup-trash', kind: 'knowledge', source: 'owner', verify_ref: 'manual:测试夹具', body: '第一版。' })
  assert.equal(store.remove(c.id), true)
  store.put({ id: 'm-dup-trash', kind: 'knowledge', source: 'owner', verify_ref: 'manual:测试夹具', body: '第二版。' })
  assert.equal(store.remove('m-dup-trash'), true)
  // 2026-12-08：原来用 toISOString 截 UTC 日期，跟 remove 的 localDay 不是一套口径——
  // 北京时间 00:00–08:00 跑测试会跨日，回收目录在「今天」、断言去「昨天」找 ⇒ 假红（本文件自己就违反过 :17 那条）。
  const day = localDay(Date.now())
  const dir = join(dataDir, 'trash', day)
  const files = readdirSync(dir).filter((f) => f.startsWith('m-dup-trash'))
  assert.equal(files.length, 2, '删两次要留两份，后一次不许盖掉前一次')
  assert.ok(files.some((f) => f.includes('-2')))
})

// Kimi：幂等键 10 分钟内命中一张已被接替的死卡，返回 ok:true + 死卡 id，等于告诉调用方「写成功了」。
test('幂等命中时原卡已死：不许再把死卡 id 递回去', async () => {
  const { tools, store } = await setup()
  const 一 = await 记(tools, { kind: 'knowledge', source: 'owner', verify_ref: 'manual:测试夹具', body: '主人换了新的保温杯。' })
  assert.equal(一.ok, true)
  store.put({ ...store.get(一.id), superseded_by: 'm-someone-else' })
  const 二 = await 记(tools, { kind: 'knowledge', source: 'owner', verify_ref: 'manual:测试夹具', body: '主人换了新的保温杯。' })
  assert.equal(二.ok, true)
  assert.notEqual(二.id, 一.id, '旧卡已经死了，这次该重新写一张活卡')
  assert.ok(!store.get(二.id).superseded_by, '新写这张不许带接替标记')
})

// M5（千问 M4 / Kimi）：streamStats 不许再整读整个流水（性能证据见复核记录：11MB 真库 59.84ms→7.97ms）。
// 行为这一侧验两件事：正常追加数得对；流水被人手删过（末行 n 不再等于行数）时也数得对——
// 后者是复核观察 b 报的真缺陷：只看末行 n 的话，2 行、n=4/5 的文件会被说成 5 行。
test('M5 流水行数：正常追加与手删过的小文件都要数对', async () => {
  const store = new HippocampusStore(mkdtempSync(join(tmpdir(), 'hc-7r-s-')))
  store.ensure()
  store.appendStream({ role: 'owner', text: '第一句。' })
  store.appendStream({ role: 'self', text: '第二句。' })
  store.appendStream({ role: 'owner', text: '第三句。' })
  const 正常 = streamStats(store)
  assert.equal(正常.lines, 3)
  assert.ok(正常.firstKey.length > 0)
  assert.ok(正常.firstAt > 0)
  // 用户手删掉前几句保留隐私后的样子（README 只教删整个文件，这里是手删一步）：只剩 n=4、5 两行。
  const 剩两行 = [4, 5].map((n) => JSON.stringify({ n, at: '2026-12-06T00:00:00.000Z', role: 'owner', sid: 's', text: '第' + n + '句。' })).join('\n') + '\n'
  writeFileSync(join(store.dir, 'stream.jsonl'), 剩两行)
  assert.equal(streamStats(store).lines, 2, '末行 n 不能当成行数：手删过就会偏大')
})

// 复核第二轮观察 a：阈值只救小库。真流水 11MB，删掉前 5000 行后仍有 6.5MB（>256KB），
// 快速路径照样报旧行数。修法是不只看尾号，还看头号：删过前几句就让尾号减头号。
test('M5b 大文件（超过 256KB）删掉前几句：行数按尾号减头号算', async () => {
  const store = new HippocampusStore(mkdtempSync(join(tmpdir(), 'hc-7r-b-')))
  store.ensure()
  const 行 = (n) => JSON.stringify({ n, at: '2026-12-06T00:00:00.000Z', role: 'owner', sid: 's', text: '第' + n + '句。' + 'x'.repeat(1000) })
  const 全 = []
  for (let n = 1; n <= 300; n += 1) 全.push(行(n))
  writeFileSync(join(store.dir, 'stream.jsonl'), 全.join('\n') + '\n')
  assert.equal(streamStats(store).lines, 300, '没删时尾号就是行数')
  const 大 = 全.slice(50).join('\n') + '\n'
  writeFileSync(join(store.dir, 'stream.jsonl'), 大)
  // 夹具自检（2026-12-06 第十轮，A 第三件）：这条测的是「超过 256KB 走快速路径」，夹具一旦瘦下来
  // 就变成在测小文件路径，名字还是绿的——判据是 lib/stream.js 的 SMALL_STREAM = 256 * 1024。
  assert.ok(Buffer.byteLength(大) > 256 * 1024, '夹具要真的超过 256KB，否则测的不是大文件路径')
  const 后 = streamStats(store)
  assert.equal(后.lines, 250, '删掉前 50 行后应是 250，不是尾号 300')
  assert.ok(后.firstKey.length > 0)
})

// 复核观察 e：created 也还在 值指纹 上时，'' 与 undefined 同键 ⇒ 命中判定跑在校验之前，坏值被静默放过。
test('created 传空串：按坏值拒，不许走幂等命中静默放过', async () => {
  const { tools } = await setup()
  await 记(tools, { kind: 'knowledge', source: 'owner', verify_ref: 'manual:测试夹具', body: '阳台那盆薄荷又活了。' })
  const r = await 记(tools, { kind: 'knowledge', source: 'owner', verify_ref: 'manual:测试夹具', body: '阳台那盆薄荷又活了。', created: '' })
  assert.equal(r.ok, false, '空串不是合法 created，该拒')
  assert.match(String(r.error), /ISO/)
})


// 0.2.0 发出前的必修项，先写会红的测试（2026-11-28 02:5x，值守窗）。
// 每条对应 notes/回响-0.2.0-必修落地方案.md 的一个编号；红→绿之后才动 tag。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, appendFileSync, existsSync, writeFileSync, utimesSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { HippocampusStore } from '../lib/store.js'
import { hotForInjection, recallByCue } from '../lib/recall.js'
import { renderSnapshot } from '../lib/prompt.js'
import { apply } from '../index.js'
import { maybeDream } from '../lib/autodream.js'

const mk = () => new HippocampusStore(mkdtempSync(join(tmpdir(), 'hc-fix-')))
const CARD = { kind: 'knowledge', source: 'owner', verify_ref: 'manual:测试夹具', tags: ['测试'], title: '西溪湿地的摇橹船', body: '那天下了小雨，船娘唱了一段。' }

test('必修①：归档时索引写不进去，卡必须还在活库（回滚或先写索引）', () => {
  const store = mk()
  store.put({ id: 'r1', ...CARD })
  // 把 archive/index.jsonl 做成目录 ⇒ appendFileSync 必然抛 EISDIR。
  mkdirSync(join(store.dir, 'archive', 'index.jsonl'), { recursive: true })
  assert.throws(() => store.archive('r1'), '索引写失败时 archive 应当抛错，不能假装成功')
  assert.ok(existsSync(join(store.notesDir, 'r1.md')), '索引没写成，卡不能已经离开活库')
})

test('必修⑦：归档索引里混进 null / 数组行，按线索召回不能整体抛错', () => {
  const store = mk()
  store.put({ id: 'r2', ...CARD })
  assert.equal(store.archive('r2'), true)
  appendFileSync(join(store.dir, 'archive', 'index.jsonl'), 'null\n[]\n"字符串"\n')
  assert.doesNotThrow(() => recallByCue(store, '西溪湿地摇橹船那次'), '一行坏指针不能把整次召回打挂')
})

test('必修③：status 写大写 DONE 也算闭合，不能进热注入', () => {
  const store = mk()
  store.put({ id: 'r3', ...CARD, status: 'DONE', weight: 4 })
  const hot = hotForInjection(store, { limit: 3 })
  assert.ok(!hot.some((c) => c.id === 'r3'), '大写状态也是闭合，热注入里不该出现')
})

test('必修⑥：cover 模式 + catalogLimit:0，封面行不能凭空消失', () => {
  const store = mk()
  const cards = [store.put({ id: 'r4', ...CARD }), store.put({ id: 'r5', ...CARD, title: '雁荡山看日出' })]
  const text = renderSnapshot({
    store, hot: [], briefs: cards, catalog: [], catalogTotal: 2, coverCards: cards,
    totalCards: 2, style: 'cover', chainLines: 0,
  })
  assert.match(text, /【记忆封面/, '用户配了 cover，就算目录上限是 0，也要留一行封面')
})

test('必修②：归档要有入口（hc_archive 工具）', async () => {
  const tools = new Map()
  const ctx = {
    effect: (fn) => fn(),
    tools: { register: (def) => tools.set(def.name, def) },
    on: () => {},
    inject: (names, cb) => cb({ effect: (fn) => fn(), systemPrompt: { section: () => {}, context: () => {} } }),
  }
  await apply(ctx, { dataDir: mkdtempSync(join(tmpdir(), 'hc-fix-')) })
  assert.ok(tools.get('hc_archive'), '归档没有入口，archive() 就是死代码，CHANGELOG 里「还搜得到」不成立')
})

test('必修⑤：hc_recall 的结果要带 status，闭合卡混在结果里必须看得出来', async () => {
  const dataDir = mkdtempSync(join(tmpdir(), 'hc-fix-'))
  const tools = new Map()
  const ctx = {
    effect: (fn) => fn(),
    tools: { register: (def) => tools.set(def.name, def) },
    on: () => {},
    inject: (names, cb) => cb({ effect: (fn) => fn(), systemPrompt: { section: () => {}, context: () => {} } }),
  }
  await apply(ctx, { dataDir })
  const wrote = await tools.get('hc_remember').execute({ ...CARD, status: 'done', status_note: '2026-11-20 办完' })
  const r = await tools.get('hc_recall').execute({ cue: '西溪湿地摇橹船' })
  assert.equal(r.items[0].status, 'done')
  assert.equal(r.items[0].status_note, '2026-11-20 办完')
})
test('顺手②：历史轮转按时间删，不能按文件名字典序（大写尾巴会被当成最老）', () => {
  const store = mk()
  store.put({ id: 'h1', ...CARD })
  const dir = join(store.dir, 'history', 'h1')
  mkdirSync(dir, { recursive: true })
  // 造 20 份旧历史：19 份老的用 aaa 尾巴，1 份最新的用 ZZZ 尾巴（字典序 Z < a）。
  for (let i = 0; i < 19; i++) {
    const f = join(dir, `2026-11-27T00-00-00-000-aaa${String(i).padStart(2, '0')}.md`)
    writeFileSync(f, 'old')
    utimesSync(f, new Date(2026, 10, 27, 0, 0, i), new Date(2026, 10, 27, 0, 0, i))
  }
  const newest = join(dir, '2026-11-27T00-00-00-000-ZZZ.md')
  writeFileSync(newest, 'newest')
  utimesSync(newest, new Date(2026, 10, 27, 23, 59), new Date(2026, 10, 27, 23, 59))
  store.put({ id: 'h1', ...CARD, body: '改过的正文。' })
  assert.ok(existsSync(newest), '按时间该删最老的，最新那份（大写尾巴）不能先被删')
})

test('顺手③：hc_status 的 tiers 不把已闭合的卡算进 hot/warm/cold', async () => {
  const tools = new Map()
  const ctx = {
    effect: (fn) => fn(),
    tools: { register: (def) => tools.set(def.name, def) },
    on: () => {},
    inject: (names, cb) => cb({ effect: (fn) => fn(), systemPrompt: { section: () => {}, context: () => {} } }),
  }
  await apply(ctx, { dataDir: mkdtempSync(join(tmpdir(), 'hc-fix-')) })
  await tools.get('hc_remember').execute({ ...CARD, id: 's1', weight: 4, status: 'done' })
  const st = await tools.get('hc_status').execute({})
  assert.equal(st.tiers.hot, 0, '闭合卡不算热')
  assert.equal(st.tiers.closed, 1, '闭合卡单独一栏数')
})

// —— 2026-11-28 03:3x 补：千问 3.8MAX 六条新必修的红测试（只动 test/，生产代码未动）——

test('必修⑨：同正文 10 分钟内补 status，不算重试，必须落上', async () => {
  const tools = new Map()
  const ctx = { effect: (fn) => fn(), tools: { register: (def) => tools.set(def.name, def) }, on: () => {}, inject: (names, cb) => cb({ effect: (fn) => fn(), systemPrompt: { section: () => {}, context: () => {} } }) }
  await apply(ctx, { dataDir: mkdtempSync(join(tmpdir(), 'hc-fix-')) })
  const first = await tools.get('hc_remember').execute({ ...CARD, title: '补状态那次' })
  const again = await tools.get('hc_remember').execute({ ...CARD, title: '补状态那次', status: 'done', status_note: '补记 11-20 办完' })
  const r = await tools.get('hc_recall').execute({ ids: [first.id] })
  assert.equal(r.items[0].status, 'done', '幂等键只看正文，status 被当成没变的重复写入')
  assert.equal(r.items[0].status_note, '补记 11-20 办完')
})

test('必修⑩：每条消息只做一次 stream 全读（streamStats 一次给行数+首行指纹）', () => {
  const store = mk()
  store.appendStream({ role: 'owner', text: '第一行', sessionId: 's' })
  assert.equal(typeof store.streamStats, 'function', '现在每条消息要读两遍 7MB 的 stream.jsonl')
  const st = store.streamStats()
  assert.equal(st.lines, store.streamSize())
  assert.equal(st.firstKey, store.streamFirstKey())
})

test('必修⑪：归档指针只带 summary，也要过得了实体闸（走 hc_recall 出口）', async () => {
  const dataDir = mkdtempSync(join(tmpdir(), 'hc-fix-'))
  const seed = new HippocampusStore(dataDir)
  seed.put({ id: 'g1', ...CARD, title: '那辆车的事', body: '车和车牌都登记在我名下，车牌尾号 888。' })
  assert.equal(seed.archive('g1'), true)
  const tools = new Map()
  const ctx = { effect: (fn) => fn(), tools: { register: (def) => tools.set(def.name, def) }, on: () => {}, inject: (names, cb) => cb({ effect: (fn) => fn(), systemPrompt: { section: () => {}, context: () => {} } }) }
  await apply(ctx, { dataDir })
  const r = await tools.get('hc_recall').execute({ cue: '我的车牌和车是哪辆' })
  assert.equal(r.status, 'archived', '实体词只在 summary 里，cardHay 没算 summary，归档兜底直接失效')
});
test('必修⑫：同一天重复归档同一个 id，旧副本不能被覆盖', () => {
  const store = mk()
  store.put({ id: 'a1', ...CARD })
  assert.equal(store.archive('a1'), true)
  store.put({ id: 'a1', ...CARD, body: '第二版正文，和第一版不同。' })
  assert.equal(store.archive('a1'), true)
  const dayDir = join(store.dir, 'archive', readdirSync(join(store.dir, 'archive')).filter((d) => !d.includes('.'))[0])
  const files = readdirSync(dayDir).filter((f) => f.endsWith('.md'))
  assert.equal(files.length, 2, '同日第二次归档把第一份覆盖了，两份指针指向同一个文件')
})

test('必修⑬：折叠交接要有消费端（lastHandover），只写不读等于没写', () => {
  const store = mk()
  store.appendHandover({ at: Date.now(), lines: ['我刚被折叠：seq 1-2'] })
  assert.equal(typeof store.lastHandover, 'function', '交接写了一堆文件，注入侧一行都读不到')
})

test('必修⑭：多说法召回时，归档指针不能混进 matched 的 items', async () => {
  const dataDir = mkdtempSync(join(tmpdir(), 'hc-fix-'))
  const seed = new HippocampusStore(dataDir)
  seed.put({ id: 'm1', ...CARD })
  assert.equal(seed.archive('m1'), true)
  seed.put({ id: 'l1', ...CARD, title: '厨房那口铁锅', body: '铁锅用了五年，锅底有点薄了。' })
  const tools = new Map()
  const ctx = { effect: (fn) => fn(), tools: { register: (def) => tools.set(def.name, def) }, on: () => {}, inject: (names, cb) => cb({ effect: (fn) => fn(), systemPrompt: { section: () => {}, context: () => {} } }) }
  await apply(ctx, { dataDir })
  const r = await tools.get('hc_recall').execute({ cues: ['铁锅 锅底', '西溪湿地 摇橹船 船娘'] })
  assert.equal(r.status, 'matched')
  assert.ok(r.items.every((i) => !i.archived), '归档指针和活卡同排，指针可能被当成第一条答案')
});

test('必修⑮：归档指针要保住来源，主人亲口的卡不能变成「本鲸推的」', () => {
  const store = mk()
  store.put({ id: 's1', ...CARD, source: 'owner', verify_ref: 'manual:测试夹具', source_type: '主人原话', source_date: '2026-11-20' })
  assert.equal(store.archive('s1'), true)
  const p = store.archiveIndex().find((x) => x && x.id === 's1')
  assert.equal(p.source, 'owner', '指针没记来源，归档兜底只能硬写 self，证据等级被压低')
})

test('必修⑯：dryRun 演练不能推进做梦水位，否则之后真跑会永久跳过这段', () => {
  const dataDir = mkdtempSync(join(tmpdir(), 'hc-fix-'))
  const store = new HippocampusStore(dataDir)
  const lines = []
  for (let i = 1; i <= 25; i += 1) {
    lines.push(JSON.stringify({ n: i, at: new Date(Date.now() - (30 - i) * 1000).toISOString(), role: i % 2 ? 'owner' : 'huixiang', sid: 's-test', text: `第 ${i} 句：今天聊了西溪湿地和那口铁锅。` }))
  }
  appendFileSync(join(store.dir, 'stream.jsonl'), lines.join('\n') + '\n')
  const before = Number(store.dreamState()?.line || 0)
  const r = maybeDream(store, { dryRun: true, everyLines: 20, cooldownMs: 0 })
  assert.equal(r.ran, true, `攒够 20 行应当跑一次，实际 ${JSON.stringify(r)}`)
  assert.equal(Number(store.dreamState()?.line || 0), before, '演练也推进水位，关掉 dryRun 后这段就再也不会被归纳')
})


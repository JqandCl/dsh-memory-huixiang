// 批三（2026-12-05）：3.0 第 ④ 件 —— 依据五档 basis。
// 想让「他说的 / 我猜的 / 他让我续写的」不再全挤在 source: owner|self 两档。
// 八条断言，每条先在旧代码上跑出红（红文案见 notes/回响/现行/3.0-复核记录.md 批三小节）。
//
// 一条自己定的口径（与磨刀 :158 的「不填就按 source 推导」分开写）：
//   推导只发生在消费端（effectiveBasis），不许发生在 parseCard。
//   理由：磨刀判据要求「旧卡读出来跟改前逐字相同」，而 parser 里补默认值等于给 367 张旧卡凭空编出处。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { gunzipSync } from 'node:zlib'
// 只静态 import 确定存在的；FIELDS / BASIS / effectiveBasis 用动态 import——
// 静态 import 一个还不存在的命名导出会让整个文件加载失败，八条全挂，红文案指向模块而不是字段。
import { HippocampusStore } from '../lib/store.js'
import { renderSnapshot } from '../lib/prompt.js'

const BASIS5 = ['user_statement', 'joint_agreement', 'assistant_narration', 'assistant_proposal', 'delegated_narration']

function freshStore(cards = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'hc-basis-'))
  const notes = join(dir, 'notes')
  mkdirSync(notes, { recursive: true })
  for (const [id, item] of Object.entries(cards)) {
    writeFileSync(join(notes, id + '.md'), item.raw)
  }
  return new HippocampusStore(dir)
}

test('批三① 五档 basis 都写得进、读得回、落盘有那一行', async () => {
  const store = freshStore()
  for (const b of BASIS5) {
    const id = 'b-' + b.split('_').join('-')
    store.put({ id, title: '依据测试 ' + b, body: '正文', source: 'self', basis: b })
    const back = store.get(id)
    assert.equal(back.basis, b, '读回来的 basis 应与写入一致（' + b + '）；实际 ' + JSON.stringify(back.basis))
    const raw = readFileSync(join(store.notesDir, id + '.md'), 'utf8')
    assert.ok(raw.includes('basis: ' + b), '落盘文件里应有 basis 行（' + b + '）；实际文件：' + raw)
  }
})

test('批三② 不给 basis 就不建这个 key、也不落这一行（367 张旧卡形状不许变）', async () => {
  const store = freshStore()
  store.put({ id: 'nobasis', title: '没给依据', body: '正文', source: 'self' })
  const back = store.get('nobasis')
  assert.ok(!('basis' in back), '没给 basis 时不该建这个 key（建了 367 张旧卡形状全变）；实际 ' + JSON.stringify(back.basis))
  const raw = readFileSync(join(store.notesDir, 'nobasis.md'), 'utf8')
  assert.ok(!raw.includes('basis:'), '没给 basis 时不该落这一行；实际文件：' + raw)
})

test('批三③ 坏 basis 必须在写入时拒掉，不许静默丢（负样本）', async () => {
  const store = freshStore()
  assert.throws(
    () => store.put({ id: 'badbasis', title: '坏依据', body: '正文', source: 'self', basis: '好像是他说的' }),
    (err) => {
      assert.match(err.message, /basis/, '报错必须点名 basis 这个字段；实际：' + err.message)
      return true
    },
    '塞一个不在五档里的 basis 应抛错——正向往返永远测不出这一类（0.2.0 P04 的教训）',
  )
  assert.ok(!existsSync(join(store.notesDir, 'badbasis.md')), '拒写时不该留下文件')
})

test('批三④ 老卡里写了不认识的 basis，读回来当没有（丢弃、不报错）', async () => {
  const store = freshStore({
    legacybad: { raw: '---\nkind: experience\nsource: self\nbasis: 好像是他说的\ntitle: 老卡\n---\n正文\n' },
  })
  const card = store.get('legacybad')
  assert.ok(!('basis' in card), '不认识的 basis 该当没有；实际 ' + JSON.stringify(card.basis))
})

test('批三⑤ 不填 basis 时按 source 推导——只在消费端，不写进卡', async () => {
  const { effectiveBasis } = await import('../lib/store.js')
  assert.equal(typeof effectiveBasis, 'function', 'lib/store.js 应导出 effectiveBasis：推导只能在消费端做，写进 parseCard 等于给 367 张旧卡凭空编出处')
  assert.equal(effectiveBasis({ source: 'owner', verify_ref: 'manual:测试夹具' }), 'user_statement', 'owner 且没写 basis → 他说的')
  assert.equal(effectiveBasis({ source: 'self' }), 'assistant_narration', 'self 且没写 basis → 我说的')
  assert.equal(effectiveBasis({ source: 'owner', verify_ref: 'manual:测试夹具', basis: 'joint_agreement' }), 'joint_agreement', '写了 basis 时以写的为准')
  assert.equal(effectiveBasis({ source: 'self', basis: '像是猜的' }), 'assistant_narration', '坏值退回推导，不许当成一档')
})

const stubStore = () => ({
  persona: () => ({ base: '底色一行。', state: '状态一行。' }),
  chainTail: () => [],
  selfNotes: () => [],
  lastCompaction: () => null,
  all: () => [],
})

const snapArgs = (briefs) => ({
  store: stubStore(), hot: [], briefs, catalog: [], catalogTotal: 0, totalCards: briefs.length,
  chainLines: 12, now: Date.UTC(2026, 10, 19), compressionLog: '/tmp/hc-no-such-compression-log',
})

const mkBrief = (id, over = {}) => ({
  id, title: '便签 ' + id, source: 'self', live_weight: 0.7, conflict: false, valid_until: '', ...over,
})

test('批三⑥ 注入行尾给写了 basis 的卡加短记号，没写的卡一个字都不多', async () => {
  const MARK = '〔共定〕'
  const withBasis = renderSnapshot(snapArgs([mkBrief('a1', { basis: 'joint_agreement' })]))
  const noBasis = renderSnapshot(snapArgs([mkBrief('a2')]))
  assert.ok(withBasis.includes(MARK), '写了 joint_agreement 的便签行尾应有记号 ' + MARK + '；实际：' + withBasis)
  assert.ok(!/〔(他说|共定|我说|我提|代说)〕/.test(noBasis), '没写 basis 的卡不该出现任何记号；实际：' + noBasis)
})

test('批三⑦ 367 张真卡一张都没有 basis 行——不许凭空编出处', async () => {
  const { FIELDS } = await import('../lib/store.js')
  const field = FIELDS.find((f) => f.key === 'basis')
  assert.ok(field, 'FIELDS 里没有 basis 这一项：表还没加')
  assert.equal(field.optional, true, 'basis 必须是 optional：缺值时不建 key，旧卡形状才不变')
  assert.equal(field.from({}), undefined, '空 meta 读 basis 应得 undefined；实际 ' + JSON.stringify(field.from({})))
  const fix = JSON.parse(gunzipSync(readFileSync(new URL('./fixtures/cards-367.json.gz', import.meta.url))).toString('utf8'))
  const n = Object.values(fix).filter((x) => /^basis:/m.test(x.raw)).length
  assert.equal(n, 0, '真库里本来不该有 basis 行；实际 ' + n + ' 张（有的话说明有人批量改造过旧卡）')
})

test('批三⑧ basis 传空串等于没传（不许落一行空的 basis: ）', async () => {
  const store = freshStore()
  store.put({ id: 'emptybasis', title: '空依据', body: '正文', source: 'self', basis: '' })
  const back = store.get('emptybasis')
  assert.ok(!('basis' in back), '空串该等于没给；实际 ' + JSON.stringify(back.basis))
  const { BASIS } = await import('../lib/store.js')
  assert.ok(Array.isArray(BASIS), 'lib/store.js 应导出 BASIS 五档数组（坏值要靠它挡）；实际 ' + JSON.stringify(BASIS))
  assert.equal(BASIS.length, 5, 'BASIS 应为五档；实际 ' + JSON.stringify(BASIS))
})

test('批三⑨ hc_remember 收得到 basis：传了就落盘，坏值当场拒', async () => {
  const { apply } = await import('../index.js')
  const dataDir = mkdtempSync(join(tmpdir(), 'hc-basis-tool-'))
  const tools = new Map()
  const ctx = {
    effect: (fn) => fn(),
    tools: { register: (def) => tools.set(def.name, def) },
    on: () => {},
    inject: (names, cb) => cb({ effect: (fn) => fn(), systemPrompt: { section: () => {}, context: () => {} } }),
  }
  await apply(ctx, { dataDir })
  const t = tools.get('hc_remember')
  const ok = await t.execute({ body: '说好下周一起把阳台收拾了。', source: 'owner', verify_ref: 'manual:测试夹具', basis: 'joint_agreement', title: '说好一起收拾阳台' })
  assert.equal(ok.ok, true, '写卡应成功；实际 ' + JSON.stringify(ok))
  const raw = readFileSync(join(dataDir, 'notes', ok.id + '.md'), 'utf8')
  assert.ok(raw.includes('basis: joint_agreement'), 'hc_remember 传的 basis 应落进卡里；实际：' + raw)
  const bad = await t.execute({ body: '另找件事写下来看坏值怎么走。', source: 'self', basis: '好像是他说的', title: '坏依据' })
  assert.equal(bad.ok, false, '坏 basis 应被拒；实际 ' + JSON.stringify(bad))
  assert.match(String(bad.error), /basis/, '拒写理由要点名 basis；实际：' + bad.error)
})

test('批三⑩ source 与 basis 互相打架时当场拒（关三复核提的，2026-12-05 15:0x）', async () => {
  const { apply } = await import('../index.js')
  const dataDir = mkdtempSync(join(tmpdir(), 'hc-basis-conflict-'))
  const tools = new Map()
  const ctx = {
    effect: (fn) => fn(),
    tools: { register: (def) => tools.set(def.name, def) },
    on: () => {},
    inject: (names, cb) => cb({ effect: (fn) => fn(), systemPrompt: { section: () => {}, context: () => {} } }),
  }
  await apply(ctx, { dataDir })
  const t = tools.get('hc_remember')
  const 一 = await t.execute({ body: '我猜他大概喜欢这个。', source: 'self', basis: 'user_statement', title: '矛盾一' })
  assert.equal(一.ok, false, 'source=self 配 user_statement 必须拒；实际 ' + JSON.stringify(一))
  assert.match(String(一.error), /矛盾/, '拒写理由要说清是矛盾；实际：' + 一.error)
  const 二 = await t.execute({ body: '他说过这件事。', source: 'owner', verify_ref: 'manual:测试夹具', basis: 'assistant_narration', title: '矛盾二' })
  assert.equal(二.ok, false, 'source=owner 配 assistant_narration 必须拒；实际 ' + JSON.stringify(二))
  const 三 = await t.execute({ body: '一起说好周末出门走一圈。', source: 'owner', verify_ref: 'manual:测试夹具', basis: 'joint_agreement', title: '共定不矛盾' })
  assert.equal(三.ok, true, 'joint_agreement 两边都说得通，不该拦；实际 ' + JSON.stringify(三))
})

test('批三⑪ 与 source 推导同一个档的不重复标（行首已经说过了）', () => {
  const 默认档 = renderSnapshot(snapArgs([mkBrief('b1', { source: 'owner', verify_ref: 'manual:测试夹具', basis: 'user_statement' })]))
  assert.ok(!默认档.includes('〔他说〕'), 'source=owner + user_statement 是默认档，行首已标「主人亲口」，行尾不该再来一个〔他说〕；实际：' + 默认档)
  const 共定 = renderSnapshot(snapArgs([mkBrief('b2', { source: 'owner', verify_ref: 'manual:测试夹具', basis: 'joint_agreement' })]))
  assert.ok(共定.includes('〔共定〕'), 'joint_agreement 带新信息（不是他一个人定的），该标；实际：' + 共定)
  const 代说 = renderSnapshot(snapArgs([mkBrief('b3', { source: 'owner', verify_ref: 'manual:测试夹具', basis: 'delegated_narration' })]))
  assert.ok(代说.includes('〔代说〕'), 'delegated_narration 该标；实际：' + 代说)
})

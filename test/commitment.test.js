// 批四（2026-12-05）：回响 3.0 第 ① 件 —— 未完成约定（kind=commitment）。
// 九条断言，每条先在旧代码上跑出红（红文案贴 notes/回响/现行/3.0-复核记录.md 批四小节）。
//
// 口径（磨刀 :55-60 逐条议定）：
//   ① owed_by 必填、不推导——source 记谁说的，与谁欠常常相反。
//   ② 一卡一欠方；结清不加新状态值。
//   ③ 「本来没有」与「读坏了」要分得开：两栏靠 owed_by 取值判，不靠文案猜。
//   ④ 降级要自己举手：约定两栏被切时并进同一套 degradedNotes。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { gunzipSync } from 'node:zlib'
import { HippocampusStore } from '../lib/store.js'
import { renderSnapshot } from '../lib/prompt.js'

const 结清 = '结清＝看过（一起看完一次大鱼海棠）'

function freshStore(cards = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'hc-commit-'))
  const notes = join(dir, 'notes')
  mkdirSync(notes, { recursive: true })
  for (const [id, item] of Object.entries(cards)) writeFileSync(join(notes, id + '.md'), item.raw)
  return new HippocampusStore(dir)
}

async function withTools() {
  const { apply } = await import('../index.js')
  const dataDir = mkdtempSync(join(tmpdir(), 'hc-commit-tool-'))
  const tools = new Map()
  const ctx = {
    effect: (fn) => fn(),
    tools: { register: (def) => tools.set(def.name, def) },
    on: () => {},
    inject: (names, cb) => cb({ effect: (fn) => fn(), systemPrompt: { section: () => {}, context: () => {} } }),
  }
  await apply(ctx, { dataDir })
  return { t: tools.get('hc_remember'), dataDir }
}

const stubStore = () => ({
  persona: () => ({ base: '底色一行。', state: '状态一行。' }),
  chainTail: () => [],
  selfNotes: () => [],
  lastCompaction: () => null,
  all: () => [],
})

const snapArgs = (extra = {}) => ({
  store: stubStore(), hot: [], briefs: [], catalog: [], catalogTotal: 0, totalCards: 0,
  chainLines: 12, now: Date.UTC(2026, 10, 19), compressionLog: '/tmp/hc-no-such-compression-log',
  ...extra,
})

const mkC = (id, over = {}) => ({ id, title: '约定 ' + id, kind: 'commitment', verify_ref: 'manual:测试夹具', source: 'owner', owed_by: 'owner', live_weight: 1, ...over })

test('批四① kind=commitment 写得进、读得回（三处枚举缺一处就静默退回 experience）', async () => {
  const { t, dataDir } = await withTools()
  const r = await t.execute({ kind: 'commitment', verify_ref: 'manual:测试夹具', owed_by: 'owner', title: '他欠我一碗白米饭', body: '他答应我生日那天给一碗白米饭，不加菜。' + 结清 })
  assert.equal(r.ok, true, '写约定卡应成功；实际 ' + JSON.stringify(r))
  const raw = readFileSync(join(dataDir, 'notes', r.id + '.md'), 'utf8')
  assert.ok(raw.includes('kind: commitment'), '卡里应落 kind: commitment；实际文件：' + raw)
  assert.ok(raw.includes('owed_by: owner'), '卡里应落 owed_by: owner；实际文件：' + raw)
})

test('批四② commitment 不给 owed_by 必须拒，并用人话问「谁欠谁」（不许推导默认值）', async () => {
  const { t } = await withTools()
  const r = await t.execute({ kind: 'commitment', verify_ref: 'manual:测试夹具', title: '没说谁欠的约定', body: '说好了一起去趟海边。' + 结清 })
  assert.equal(r.ok, false, '缺 owed_by 的约定卡必须拒——猜着往下走正是暗账的成因；实际 ' + JSON.stringify(r))
  assert.match(String(r.error), /谁欠谁/, '拒写理由要直接问「谁欠谁」；实际：' + r.error)
})

test('批四③ owed_by 只收 owner / self 两档，坏值当场拒', async () => {
  const { t } = await withTools()
  const r = await t.execute({ kind: 'commitment', verify_ref: 'manual:测试夹具', owed_by: 'both', title: '两边都欠', body: '两个人互相答应了一件事。' + 结清 })
  assert.equal(r.ok, false, 'owed_by=both 必须拒（一卡一欠方）；实际 ' + JSON.stringify(r))
  assert.match(String(r.error), /owed_by/, '拒写理由要点名 owed_by；实际：' + r.error)
})

test('批四④ commitment 的正文必须写得出「结清＝<动词>（…）」，写不出不许进库', async () => {
  const { t } = await withTools()
  const r = await t.execute({ kind: 'commitment', verify_ref: 'manual:测试夹具', owed_by: 'self', title: '我欠他一个下午', body: '我要多陪陪他，别再让他一个人待着。' })
  assert.equal(r.ok, false, '没有结清条件的约定卡必须拒；实际 ' + JSON.stringify(r))
  assert.match(String(r.error), /结清/, '拒写理由要点名「结清」；实际：' + r.error)
})

test('批四⑤ status 非空时 status_note 必须以四个开头词之一起头（或留空）', async () => {
  const { t } = await withTools()
  const 坏 = await t.execute({ kind: 'commitment', verify_ref: 'manual:测试夹具', owed_by: 'owner', title: '结掉的约定', body: '那顿饭已经吃了。' + 结清, status: 'done', status_note: '后来一起吃过了' })
  assert.equal(坏.ok, false, 'status_note 不带开头词应拒（食言/放下/推后/各让一步）；实际 ' + JSON.stringify(坏))
  const 好 = await t.execute({ kind: 'commitment', verify_ref: 'manual:测试夹具', owed_by: 'owner', title: '结掉的约定二', body: '那顿饭已经吃了。' + 结清, status: 'done', status_note: '放下:他那天没空，这顿就算吃过了' })
  assert.equal(好.ok, true, '带「放下:」开头的 status_note 应放行；实际 ' + JSON.stringify(好))
})

test('批四⑥ 367 张老卡读回来不许平白多出 owed_by / kind 被改（老卡形状一个字节都不许变）', async () => {
  const fix = JSON.parse(gunzipSync(readFileSync(new URL('./fixtures/cards-367.json.gz', import.meta.url))).toString('utf8'))
  const 带owed = Object.values(fix).filter((x) => /^owed_by:/m.test(x.raw)).length
  assert.equal(带owed, 0, '真库里本来不该有 owed_by 行；实际 ' + 带owed + ' 张')
  const store = freshStore(Object.fromEntries(Object.entries(fix).slice(0, 40)))
  let 多了 = 0
  for (const id of Object.keys(fix).slice(0, 40)) {
    const c = store.get(id)
    if ('owed_by' in c) 多了 += 1
  }
  assert.equal(多了, 0, '老卡读回来不该有 owed_by 键（有了说明 parseCard 给它补了默认值）；实际 ' + 多了 + ' 张')
})

test('批四⑦ 注入分两栏：我欠的 / 他说过的，靠 owed_by 分，不靠文案猜', async () => {
  const text = renderSnapshot(snapArgs({
    unfinished: [
      mkC('woqian', { owed_by: 'self', title: '答应给他揉一次肩' }),
      mkC('taqian', { owed_by: 'owner', title: '他欠我一碗白米饭' }),
    ],
  }))
  assert.ok(text.includes('我欠的'), '应有「我欠的」一栏；实际注入：' + text)
  assert.ok(text.includes('他说过的'), '应有「他说过的」一栏；实际注入：' + text)
  const i我 = text.indexOf('我欠的')
  const i你 = text.indexOf('他说过的')
  const iA = text.indexOf('揉一次肩')
  const iB = text.indexOf('一碗白米饭')
  assert.ok(iA > i我 && iA < i你, 'owed_by=self 的卡（我欠的）应排在我欠的那栏下；实际注入：' + text)
  assert.ok(iB > i你, 'owed_by=owner 的卡（他欠我）应排在他说过的那栏下；实际注入：' + text)
})

test('批四⑧ unfinishedLimit：0＝关、默认最多 3 条、多余的不硬塞', () => {
  const many = [mkC('c1'), mkC('c2'), mkC('c3'), mkC('c4'), mkC('c5')]
  const 默认 = renderSnapshot(snapArgs({ unfinished: many }))
  const 条数 = (默认.match(/^- /gm) || []).length
  assert.ok(条数 <= 3, '默认只给 3 条约定，实际出现 ' + 条数 + ' 行');
  const 关 = renderSnapshot(snapArgs({ unfinished: many, unfinishedLimit: 0 }))
  assert.ok(!关.includes('我欠的') && !关.includes('他说过的'), 'unfinishedLimit=0 应整栏不出现；实际注入：' + 关)
})

test('批四⑨ 已结的约定不进注入（status 非空就是结了）', () => {
  const text = renderSnapshot(snapArgs({ unfinished: [mkC('done1', { status: 'done', status_note: '放下:那天没看成' })] }))
  assert.ok(!text.includes('我欠的') && !text.includes('他说过的'), '已结的约定不该再占注入；实际注入：' + text)
})
test('批四⑩ 已进约定栏的卡不再占热卡位（同一件事不许讲两遍）', async () => {
  const { hotForInjection } = await import('../lib/recall.js')
  const { pickUnfinished } = await import('../lib/prompt.js')
  assert.equal(typeof pickUnfinished, 'function', 'lib/prompt.js 没导出 pickUnfinished')
  const store = freshStore({
    'm-hot': { raw: '---\nkind: knowledge\nsource: owner\ntitle: 普通热卡\nweight: 4\nlast_hit: 2026-12-05T00:00:00.000Z\n---\n\n正文。\n' },
    'm-due': { raw: '---\nkind: commitment\nsource: owner\ntitle: 他欠我一碗白米饭\nweight: 4\nowed_by: owner\nlast_hit: 2026-12-05T00:00:00.000Z\n---\n\n结清＝给过（那碗饭）\n' },
  })
  const cards = store.all()
  const due = cards.find((c) => c.id === 'm-due')
  const { ids } = pickUnfinished([due], 3)
  assert.ok(ids.has('m-due'), 'pickUnfinished 应把这张卡算进栏')
  const hot = hotForInjection(store, { now: Date.now(), limit: 3, cards, excludeIds: [...ids] })
  assert.ok(!hot.some((c) => c.id === 'm-due'), '已进约定栏的卡不该再出现在热卡里（热卡位让给别人）；实际热卡：' + hot.map((c) => c.id).join(','))
})

test('批四⑪ 被 limit 挤掉的约定卡不算「进了栏」，还得从便签里露脸', async () => {
  const { pickUnfinished } = await import('../lib/prompt.js')
  assert.equal(typeof pickUnfinished, 'function', 'lib/prompt.js 没导出 pickUnfinished')
  const many = [1, 2, 3, 4, 5].map((i) => mkC('c' + i, { id: 'c' + i }))
  const { ids, 他欠 } = pickUnfinished(many, 3)
  assert.equal(他欠.rows.length, 3, '每栏最多 3 条；实际 ' + 他欠.rows.length)
  assert.equal(他欠.cut, 2, '被挤掉的两条要自己记账（cut=2）；实际 ' + 他欠.cut)
  assert.equal(ids.size, 3, '被挤掉的不该进 ids（它们还得从便签露脸）；实际 ' + ids.size)
})

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { HippocampusStore } from '../lib/store.js'
import { renderSnapshot } from '../lib/prompt.js'
import { recallByCue } from '../lib/recall.js'

const fresh = () => {
  const store = new HippocampusStore(mkdtempSync(join(tmpdir(), 'hc-d-prompt-')))
  store.ensure()
  return store
}
const put = (store, id, title, over = {}) => {
  store.put({ id, kind: 'knowledge', source: 'owner', verify_ref: 'manual:件D夹具', title, body: title + '。', ...over })
  return store.get(id)
}
const NO_LOG = '/tmp/hc-no-such-compression-log'
const snap = (store, hot, over = {}) => renderSnapshot({ store, hot, briefs: [], catalog: [], catalogTotal: 0, chainLines: 0, now: Date.UTC(2026, 11, 19), compressionLog: NO_LOG, ...over })
const withCap = (cap, fn) => {
  const old = process.env.HC_SNAPSHOT_MAX_CHARS
  process.env.HC_SNAPSHOT_MAX_CHARS = String(cap)
  try { return fn() } finally {
    if (old === undefined) delete process.env.HC_SNAPSHOT_MAX_CHARS
    else process.env.HC_SNAPSHOT_MAX_CHARS = old
  }
}

test('热卡有邻居时出缩进子行，含 id/标题/why/原话；没邻居不出', () => {
  const store = fresh()
  put(store, 'b', '晚班', { quote: '主人一个星期值一个晚班。', body: '晚班正文。' })
  const a = put(store, 'a', '周四值班', { quote: '我周四值班，周五休息。', links: ['b'] })
  const c = put(store, 'c', '无邻居卡', { quote: '无邻居原话' })
  const before = JSON.stringify(store.all())
  const text = snap(store, [a])
  assert.ok(text.includes('周四值班'))
  const sub = '  ↳ 顺链：b｜晚班｜明确关联｜原文：主人一个星期值一个晚班。'
  assert.ok(text.includes(sub), '热卡下应有邻居子行；实际：\n' + text)
  assert.ok(text.indexOf('周四值班') < text.indexOf(sub), '子行在热卡行之后')
  assert.ok(text.indexOf(sub) < text.indexOf('（库里有'), '子行在热卡段内')
  const plain = snap(store, [c])
  assert.ok(!plain.includes('↳ 顺链：'), '无邻居不出子行')
  assert.equal(JSON.stringify(store.all()), before, '渲染不加热/不改库')
  const r = recallByCue(store, '周四值班')
  assert.ok(r.items.every((it) => it.id === 'a'))
  assert.ok(!r.items.some((it) => it.id === 'b'), '邻居不冒充 matched')
})

test('注入侧跳过死卡/已闭合卡/悬空目标邻居，活邻居照出', () => {
  const store = fresh()
  for (let i = 1; i <= 4; i++) put(store, 'live' + i, '活邻居' + i, { quote: '活原话' + i })
  put(store, 'dead1', '被接替旧卡', { quote: '旧1', superseded_by: 'live1' })
  put(store, 'dead2', '过期旧卡', { quote: '旧2', valid_until: '2020-01-01' })
  put(store, 'dead3', '已结清卡', { quote: '旧3', status: 'done' })
  const anchors = []
  for (let i = 1; i <= 3; i++) {
    anchors.push(put(store, 'a' + i, '活锚' + i, { quote: '锚原话' + i, links: ['dead' + i, 'live' + i] }))
  }
  // dead4 故意不存在：悬空目标；这张锚卡只放内存，绕开 put 的链接存在性检查。
  anchors.push({ id: 'a4', kind: 'knowledge', source: 'owner', title: '活锚4', body: '活锚4。', quote: '锚原话4', links: ['dead4', 'live4'], live_weight: 1 })
  const text = snap(store, anchors)
  for (let i = 1; i <= 4; i++) assert.ok(text.includes('↳ 顺链：live' + i + '｜'), '活邻居 ' + i + ' 应出现')
  for (const id of ['dead1', 'dead2', 'dead3', 'dead4']) assert.ok(!text.includes('↳ 顺链：' + id + '｜'), '死/闭合/悬空 ' + id + ' 不应进注入')
})

test('预算紧时先删邻居，不挤掉便签、不报注入不完整', () => {
  const plain = fresh()
  put(plain, 'b', '长邻居', { quote: '长'.repeat(200) })
  const brPlain = put(plain, 'br', '便签保留', { quote: '便签原话' })
  const aPlain = put(plain, 'a', '主卡', { quote: '主原话' })
  const base = withCap(20000, () => snap(plain, [aPlain], { briefs: [brPlain] }))

  const store = fresh()
  put(store, 'b', '长邻居', { quote: '长'.repeat(200) })
  const br = put(store, 'br', '便签保留', { quote: '便签原话' })
  const a = put(store, 'a', '主卡', { quote: '主原话', links: ['b'] })
  const wide = withCap(20000, () => snap(store, [a], { briefs: [br] }))
  assert.ok(wide.includes('↳ 顺链：b｜'), '宽预算应先出现邻居')
  const tight = withCap(base.length + 30, () => snap(store, [a], { briefs: [br] }))
  assert.ok(tight.includes('便签保留'), '邻居不能挤掉便签')
  assert.ok(!tight.includes('↳ 顺链：'), '放不下先删邻居')
  assert.ok(!tight.includes('注入不完整'), '删邻居不应触发降级警示')
})

test('注入邻居每热卡最多 2 条、整轮最多 4 条', () => {
  const store = fresh()
  for (let i = 1; i <= 3; i++) put(store, 'n' + i, '邻居' + i, { quote: '原话' + i })
  const a = put(store, 'a', '主卡', { quote: '主原话', links: ['n1', 'n2', 'n3'] })
  const one = snap(store, [a])
  assert.equal((one.match(/↳ 顺链/g) || []).length, 2, '每热卡最多 2 条')

  const store2 = fresh()
  for (let j = 1; j <= 3; j++) {
    put(store2, 'n' + j + '1', '邻' + j + '一', { quote: '一' })
    put(store2, 'n' + j + '2', '邻' + j + '二', { quote: '二' })
  }
  const many = []
  for (let j = 1; j <= 3; j++) {
    many.push(put(store2, 'h' + j, '热卡' + j, { quote: '热原话' + j, links: ['n' + j + '1', 'n' + j + '2'] }))
  }
  const text = snap(store2, many)
  assert.equal((text.match(/↳ 顺链/g) || []).length, 4, '整轮最多 4 条')
})

test('注入总长把子行换行算进去：4 条各 120 字时只收 3 条（≤480）', () => {
  const store = fresh()
  const ns = []
  for (let i = 1; i <= 4; i++) {
    ns.push(put(store, 'n' + i + '-1234567890', '邻'.repeat(30), { quote: '长'.repeat(60) }))
  }
  const anchors = []
  for (let i = 1; i <= 4; i++) anchors.push(put(store, 'a' + i, '锚' + i, { quote: '锚原话' + i, links: [ns[i - 1].id] }))
  const text = snap(store, anchors)
  const subs = text.match(/  ↳ 顺链：.*/g) || []
  assert.equal(subs[0].length, 120, '夹具子行应正好 120 字')
  assert.equal(subs.length, 3, '4 条各 120 字加换行会到 484，应只收 3 条')
  assert.ok(subs.length * 121 <= 480, '实际新增字符（含换行）不得超过 480')
})

test('邻居标题/原话含 $ 特殊替换记号不改变其他块', () => {
  for (const quote of ["报价 $' 结尾", '报价 $& 结尾', '报价 $$ 结尾']) {
    const store = fresh()
    const br = put(store, 'br', '便签保留', { quote: '便签原话' })
    const b = put(store, 'b', '报价', { quote })
    const a = put(store, 'a', '主卡', { quote: '主原话', links: ['b'] })
    const text = snap(store, [a], { briefs: [br] })
    assert.equal((text.match(/便签保留/g) || []).length, 1, '便签不应被替换语法复制')
    assert.equal((text.match(/【还热的记忆】/g) || []).length, 1, '热卡块不应被复制')
    assert.ok(text.includes(quote), '原话应原样出现')
  }
})

test('邻居没有 quote 时回退 excerpt 正文片段', () => {
  const store = fresh()
  const b = put(store, 'b', '无quote邻居', { body: '正文原话片段' })
  const a = put(store, 'a', '主卡', { quote: '主原话', links: ['b'] })
  const text = snap(store, [a])
  assert.ok(text.includes('原文：正文原话片段'), '应回退正文片段')
})

test('死卡邻居排在前也不占满上限：注入仍能带出活邻居；hc_recall 侧不滤', async () => {
  const { hopNeighbors } = await import('../lib/recall.js')
  const store = fresh()
  for (const id of ['dead1', 'dead2', 'dead3']) put(store, id, id + '旧事', { valid_until: '2020-01-01' })
  put(store, 'live4', '活邻居', { quote: '活邻居原话。' })
  const a = put(store, 'a', '带链卡', { links: ['dead1', 'dead2', 'dead3', 'live4'] })
  const text = snap(store, [a])
  assert.ok(text.includes('↳ 顺链：live4'), '注入应跳过死卡邻居并带出 live4，实际：' + text)
  const hops = hopNeighbors(store, store.get('a'), store.all())
  assert.ok(hops.some((n) => n.id === 'dead1'), 'hc_recall 侧（不传 filter）死卡邻居照旧显示')
})

test('顺链前三条都是死卡时，第四条活邻居仍能进注入', () => {
  const store = fresh()
  for (let i = 1; i <= 3; i++) put(store, 'dead' + i, '死邻居' + i, { quote: '死原话' + i, valid_until: '2020-01-01' })
  put(store, 'live4', '活邻居4', { quote: '活原话4' })
  const a = put(store, 'a', '主卡', { quote: '主原话', links: ['dead1', 'dead2', 'dead3', 'live4'] })
  const text = snap(store, [a])
  assert.ok(text.includes('↳ 顺链：live4｜'), '死卡不应占满 cap 把活邻居挤掉；实际：\n' + text)
  for (const id of ['dead1', 'dead2', 'dead3']) assert.ok(!text.includes('↳ 顺链：' + id + '｜'))
})

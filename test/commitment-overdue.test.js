// 3.1（2026-12-05 主人定）：逾期单独一栏。
// 三条口径：
//   ① 逾期与「谁欠」是两个维度，不并栏——并了就看不出哪条更久。
//   ② 没写 due_at 的老卡不猜、不当逾期：猜出来的逾期比没有更坏。
//   ③ 逾期栏独立预算（2 条 / 200 字），挤掉的要举手——削减发生了就得报。
// 改前红（实测）：在改前 lib/prompt.js（md5 4f3c8efb）上跑，①③④⑤⑥⑦ 六条红、② 绿（② 是「没到期不进逾期栏」——
// 改前根本没有逾期栏，它天然通过，属保护性；⑦ 是后补的时区用例，改前没有本地日期逻辑，必红）。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { renderSnapshot } from '../lib/prompt.js'
import { pickUnfinished } from '../lib/prompt.js'

// 强制东八区（2026-12-05 复核 I-3）：原来「逾期⑦」在 UTC 机器上会自动 skip，等于 CI 一换时区就永远测不到
// 本地日分支。Node 运行时改 process.env.TZ 会让 Date 重新读本地时区（实测：TZ=UTC 起步再切也生效）。
process.env.TZ = 'Asia/Shanghai'

const NOW = Date.UTC(2026, 10, 19) // 2026-11-19
const stubStore = () => ({
  persona: () => ({ base: '底色一行。', state: '状态一行。' }),
  chainTail: () => [], selfNotes: () => [], lastCompaction: () => null, all: () => [],
})
const snapArgs = (extra = {}) => ({
  store: stubStore(), hot: [], briefs: [], catalog: [], catalogTotal: 0, totalCards: 0,
  chainLines: 12, now: NOW, compressionLog: '/tmp/hc-no-such-compression-log',
  ...extra,
})
const mkC = (id, over = {}) => ({
  id, title: '约定 ' + id, kind: 'commitment', verify_ref: 'manual:测试夹具', source: 'owner', owed_by: 'owner',
  live_weight: 1, created: '2026-11-01T08:30:00.000Z', ...over,
})
const 已过期 = { due_at: '2026-11-10T00:00:00.000Z' }   // 9 天前到期
const 未逾期 = { due_at: '2027-01-01T00:00:00.000Z' }

test('逾期①：过了期限的卡进「已过期」栏，不再出现在我欠 / 你欠栏', () => {
  const text = renderSnapshot(snapArgs({
    unfinished: [mkC('late1', { owed_by: 'self', title: '答应给他揉一次肩', ...已过期 })],
  }))
  assert.ok(text.includes('已过期'), '应有「已过期」一栏；实际注入：' + text)
  const i逾期 = text.indexOf('已过期')
  const i行 = text.indexOf('揉一次肩')
  assert.ok(i行 > i逾期, '逾期卡应排在「已过期」段下；实际注入：' + text)
  assert.ok(!/我欠的：/.test(text), '逾期卡不该同时出现在「我欠的」栏；实际注入：' + text)
  const { 逾期, 我欠 } = pickUnfinished([mkC('late1', { owed_by: 'self', ...已过期 })], 3, NOW)
  assert.equal(逾期.rows.length, 1, '逾期栏应有 1 条；实际 ' + 逾期.rows.length)
  assert.equal(我欠.rows.length, 0, '我欠栏应空；实际 ' + 我欠.rows.length)
})

test('逾期②：没到期的卡不进逾期栏（这条防的是「全算逾期」）', () => {
  const text = renderSnapshot(snapArgs({
    unfinished: [mkC('ontime', { owed_by: 'self', title: '答应给他揉一次肩', ...未逾期 })],
  }))
  assert.ok(!text.includes('已过期'), '未到期的卡不该冒出「已过期」栏；实际注入：' + text)
  assert.ok(text.includes('我欠的'), '未到期的卡仍应在我欠栏；实际注入：' + text)
})

test('逾期③：没写 due_at 的卡不当逾期（不许猜，猜出来的逾期比没有更坏）', () => {
  const text = renderSnapshot(snapArgs({ unfinished: [mkC('nodue', { owed_by: 'self', title: '答应给他揉一次肩' })] }))
  assert.ok(!text.includes('已过期'), '没有 due_at 的卡不该被判逾期；实际注入：' + text)
  const { 逾期 } = pickUnfinished([mkC('nodue', { owed_by: 'self' })], 3, NOW)
  assert.equal(逾期.rows.length, 0, '无 due_at 的卡逾期栏应为 0 条；实际 ' + 逾期.rows.length)
})

test('逾期④：逾期栏独立预算，最多 2 条，挤掉的要报出来', () => {
  const 三张 = [
    mkC('late1', { owed_by: 'self', ...已过期 }),
    mkC('late2', { owed_by: 'self', ...已过期 }),
    mkC('late3', { owed_by: 'self', ...已过期 }),
  ]
  const { 逾期 } = pickUnfinished(三张, 3, NOW)
  assert.equal(逾期.rows.length, 2, '逾期栏最多 2 条；实际 ' + 逾期.rows.length)
  assert.equal(逾期.cut, 1, '被挤掉的应记 1 条；实际 ' + 逾期.cut)
  const text = renderSnapshot(snapArgs({ unfinished: 三张 }))
  assert.match(text, /已过期.*1 条没进注入/s, '挤掉时要举手报数；实际注入：' + text)
})

test('逾期⑤：约定行显到期日（3.2 C1：成卡日冒充到期日，生日卡看错一年）', () => {
  const text = renderSnapshot(snapArgs({ unfinished: [mkC('dated', { owed_by: 'self', ...未逾期 })] }))
  // 未逾期 = due_at 2027-01-01、created 2026-11-01：行尾必须是到期日，成卡日不许露脸。
  assert.ok(text.includes('2027-01-01'), '行尾应带到期日 2027-01-01；实际注入：' + text)
  assert.ok(!text.includes('2026-11-01'), '成卡日不该再冒充到期日；实际注入：' + text)
  const 行 = text.split('\n').find((l) => l.includes('约定 dated')) || ''
  assert.ok(!/T\d{2}:\d{2}/.test(行), '日期不该显示到时分秒（存到秒、显示到天）；实际行：' + 行)
})

test('逾期⑦：到期日按本地日算，不按 UTC（东八区凌晨到期不该显示成前一天）', () => {
  // 本地 2026-11-01 01:00；在东八区它的 UTC 日是 10-31。文件顶部已强制 TZ，两者必须不同日。
  const 本地 = new Date(2026, 10, 1, 1, 0, 0)
  const iso = 本地.toISOString()
  assert.notEqual(iso.slice(0, 10), '2026-11-01',
    '顶部强制 TZ=Asia/Shanghai 后本地日应与 UTC 日不同；现在相同说明 TZ 没生效，这条用例就没有区分力（iso=' + iso + '）')
  const text = renderSnapshot(snapArgs({ unfinished: [mkC('tz', { owed_by: 'self', due_at: iso })] }))
  assert.ok(text.includes('到期 2026-11-01'), '本地 11-01 凌晨到期应显示 2026-11-01；实际注入：' + text)
  assert.ok(!text.includes('2026-10-31'), '不该显示 UTC 的 10-31；实际注入：' + text)
})
test('逾期⑥：逾期行带「逾期 N 天」，N 按到期日与实际日期算', () => {
  const text = renderSnapshot(snapArgs({ unfinished: [mkC('late1', { owed_by: 'self', ...已过期 })] }))
  assert.match(text, /（逾期 9 天）/, '2026-11-10 到期、now=2026-11-19，应显示「逾期 9 天」；实际注入：' + text)
})

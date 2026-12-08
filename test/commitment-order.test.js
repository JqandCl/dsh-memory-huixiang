// 约定三栏的排序（2026-12-06，修只读复核第 5 条）
//
// 病灶：pickUnfinished 按数组原序取前 N，而原序是 store.all() 的 id 字典序。
// 逾期栏上限 2 条，于是「拖了三个月的那条」可能排在「昨天刚过期的那条」后面被砍掉——
// 提醒栏把最该提醒的那条藏了，还照样报「有 1 条没进注入」。
//
// 规则：逾期栏按 due_at 升序（越早到期＝拖越久），两栏按 created 升序（越早答应＝挂越久）；
// 缺字段/读不懂排最后（不猜日子），同值按 id 兜底（结果稳定可复现）。
import test from 'node:test'
import assert from 'node:assert/strict'
import { pickUnfinished } from '../lib/prompt.js'

const NOW = Date.parse('2026-12-06T00:00:00.000Z')
const 体 = '他答应月底前把那份文件发我。结清＝给过（那份文件）'
const 卡 = (id, 额外 = {}) => ({ id, kind: 'commitment', verify_ref: 'manual:测试夹具', owed_by: 'owner', title: '约定 ' + id, body: 体, ...额外 })

test('① 逾期栏按到期日排，拖最久的排第一（不受输入顺序影响）', () => {
  // 故意把最久的那张放最后：原实现按输入序取前 2，会把它砍掉
  const list = [
    卡('c-late', { owed_by: 'self', due_at: '2026-11-20T00:00:00.000Z' }),
    卡('c-mid', { owed_by: 'self', due_at: '2026-10-01T00:00:00.000Z' }),
    卡('c-old', { owed_by: 'self', due_at: '2026-09-01T00:00:00.000Z' }),
  ]
  const r = pickUnfinished(list, 3, NOW)
  assert.deepEqual(r.逾期.rows.map((x) => x.c.id), ['c-old', 'c-mid'],
    '逾期栏应是拖最久的两张（c-old 9 月、c-mid 10 月），实际：' + JSON.stringify(r.逾期.rows.map((x) => x.c.id)))
  assert.equal(r.逾期.cut, 1, '被砍的应该是刚过期的那张，cut 记 1')
})

test('② 两栏按成卡时间排，最早答应的在前面', () => {
  const list = [
    卡('d-new', { owed_by: 'self', created: '2026-11-30T00:00:00.000Z' }),
    卡('d-old', { owed_by: 'self', created: '2026-09-01T00:00:00.000Z' }),
    卡('d-mid', { owed_by: 'self', created: '2026-10-15T00:00:00.000Z' }),
  ]
  const r = pickUnfinished(list, 3, NOW)
  assert.deepEqual(r.我欠.rows.map((x) => x.c.id), ['d-old', 'd-mid', 'd-new'],
    '我欠栏应按成卡时间升序，实际：' + JSON.stringify(r.我欠.rows.map((x) => x.c.id)))
})

test('③ 缺 created / 读不懂的排最后，不崩也不抢前排', () => {
  const list = [
    卡('e-none', { owed_by: 'self' }),
    卡('e-bad', { owed_by: 'self', created: '不是时间' }),
    卡('e-ok', { owed_by: 'self', created: '2026-10-01T00:00:00.000Z' }),
  ]
  const r = pickUnfinished(list, 3, NOW)
  assert.equal(r.我欠.rows[0].c.id, 'e-ok', '有日期的排最前')
  assert.equal(r.我欠.rows.length, 3, '三张都要进（预算够）')
  assert.ok(['e-none', 'e-bad'].includes(r.我欠.rows[1].c.id), '缺日期的两张排后面')
})

test('④ 同一天的按 id 兜底，两次调用顺序一致', () => {
  const list = [
    卡('z-same', { owed_by: 'self', created: '2026-10-01T00:00:00.000Z' }),
    卡('a-same', { owed_by: 'self', created: '2026-10-01T00:00:00.000Z' }),
  ]
  const a = pickUnfinished(list, 3, NOW).我欠.rows.map((x) => x.c.id)
  const b = pickUnfinished([...list].reverse(), 3, NOW).我欠.rows.map((x) => x.c.id)
  assert.deepEqual(a, ['a-same', 'z-same'], '同日期按 id 升序')
  assert.deepEqual(a, b, '输入顺序反过来，输出仍一样')
})

test('⑤ 已过期的不会同时出现在「我欠的」里（两栏排序不抢人）', () => {
  const list = [
    卡('f-late', { owed_by: 'self', due_at: '2026-11-01T00:00:00.000Z' }),
    卡('f-ok', { owed_by: 'self', created: '2026-11-20T00:00:00.000Z' }),
  ]
  const r = pickUnfinished(list, 3, NOW)
  assert.deepEqual(r.逾期.rows.map((x) => x.c.id), ['f-late'])
  assert.deepEqual(r.我欠.rows.map((x) => x.c.id), ['f-ok'])
})

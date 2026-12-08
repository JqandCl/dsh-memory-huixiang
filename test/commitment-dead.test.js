// 作废/过期的约定不该被约定栏捞回来（2026-12-06，修只读复核第 7 条）
//
// 病灶：pickUnfinished 只判 kind + 没 status，不判「这张卡是不是已经死了」。
// valid_until 过期或被 superseded_by 接替的约定卡，会被 isDead 从热卡/便签/目录一起排掉，
// 却被约定栏单独捞回正文——而且不带「已过期」标记，warn 也是空的。
// 结果：一条作废的约定看起来仍然有效，比不显示更糟。
import test from 'node:test'
import assert from 'node:assert/strict'
import { pickUnfinished } from '../lib/prompt.js'

const NOW = Date.parse('2026-12-06T00:00:00.000Z')
const 体 = '他答应月底前把那份文件发我。结清＝给过（那份文件）'
const 卡 = (id, 额外 = {}) => ({ id, kind: 'commitment', verify_ref: 'manual:测试夹具', owed_by: 'owner', title: '约定 ' + id, body: 体, ...额外 })

test('① valid_until 已过的约定不进任何一栏', () => {
  const r = pickUnfinished([卡('x-expired', { valid_until: '2026-11-01' })], 3, NOW)
  assert.equal(r.逾期.rows.length + r.我欠.rows.length + r.他欠.rows.length, 0,
    '过期卡不该被捞回；实际进了 ' + JSON.stringify([...r.ids]))
  assert.equal(r.ids.size, 0)
})

test('② 被 superseded_by 接替的约定也不进', () => {
  const r = pickUnfinished([卡('x-old', { superseded_by: 'x-new' })], 3, NOW)
  assert.equal(r.ids.size, 0, '被接替的卡不该进栏')
})

test('③ 没写 valid_until 的照旧进（不是所有约定都要有效期）', () => {
  const r = pickUnfinished([卡('x-ok')], 3, NOW)
  assert.equal(r.ids.size, 1)
})

test('④ valid_until 写坏了当没有（宁可留着，也别让格式错把卡弄丢）', () => {
  const r = pickUnfinished([卡('x-bad', { valid_until: '下个月' })], 3, NOW)
  assert.equal(r.ids.size, 1)
})

test('⑤ valid_until 还没到的不受影响', () => {
  const r = pickUnfinished([卡('x-live', { valid_until: '2027-01-01' })], 3, NOW)
  assert.equal(r.ids.size, 1)
})

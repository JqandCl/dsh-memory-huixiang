// created 与 due_at 的写侧判据（2026-12-06，修只读复核第 1、2 条）
//
// 第 1 条：put 里写死 `created: prev?.created || nowIso()`，完全不看调用方传的 card.created。
//   表现：想补写「三天前答应的事」时成卡时间被吞成今天，due_at 跟着偏 3 天。
// 第 2 条：due_at 传数字/坏字符串时，renderCard 的 to() 静默不写这一行 ——
//   put 返回值带着它、磁盘上没有、读回 undefined、下次 touch 又按 created+100 天重算，
//   同一个字段三次三个值。坏值宁可拒写。
//
// 测试读的是磁盘上的文件，不是 put 的返回值：返回值里 merged 展开会把调用方传的字段带出来，
// 只比返回值会让「没写盘」看起来像成功（3.1 复核 H 就是这么假绿的）。
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, writeFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { HippocampusStore } from '../lib/store.js'

const DAY = 86400000
const mk = () => new HippocampusStore(mkdtempSync(join(tmpdir(), 'hc-created-')))
const disk = (s, id) => readFileSync(join(s.notesDir, id + '.md'), 'utf8')
const 约定体 = '他答应月底前把那份文件发我。结清＝给过（那份文件）'

test('① 传了 created 就按传入的时刻成卡（不是今天）', () => {
  const s = mk()
  s.ensure()
  s.put({ id: 'c1', kind: 'commitment', verify_ref: 'manual:测试夹具', owed_by: 'owner', title: '发文件', body: 约定体, created: '2026-11-01T00:00:00.000Z' })
  assert.match(disk(s, 'c1'), /^created: 2026-11-01T00:00:00\.000Z$/m,
    '磁盘上的 created 应是传入值；实际：' + (disk(s, 'c1').match(/^created: .*$/m) || ['(无这一行)'])[0])
})

test('② due_at 跟着 created 算，不是跟着今天算', () => {
  const s = mk()
  s.ensure()
  s.put({ id: 'c2', kind: 'commitment', verify_ref: 'manual:测试夹具', owed_by: 'owner', title: '发文件', body: 约定体, created: '2026-11-01T00:00:00.000Z' })
  const 预期 = new Date(Date.parse('2026-11-01T00:00:00.000Z') + 100 * DAY).toISOString()
  assert.match(disk(s, 'c2'), new RegExp('^due_at: ' + 预期.replace(/\./g, '\\.') + '$', 'm'),
    'due_at 应是 created+100 天 = ' + 预期 + '；实际：' + (disk(s, 'c2').match(/^due_at: .*$/m) || ['(无这一行)'])[0])
})

test('③ 非约定卡传 created 也生效（同一字段同一规矩）', () => {
  const s = mk()
  s.ensure()
  s.put({ id: 'k1', kind: 'knowledge', title: '老事', body: '早就知道的', created: '2026-10-01T00:00:00.000Z' })
  assert.match(disk(s, 'k1'), /^created: 2026-10-01T00:00:00\.000Z$/m,
    'knowledge 卡的 created 也该按传入值写；实际：' + (disk(s, 'k1').match(/^created: .*$/m) || ['(无这一行)'])[0])
})

test('④ 不传 created 时仍是「现在」（老行为不变）', () => {
  const s = mk()
  s.ensure()
  const 前 = Date.now()
  s.put({ id: 'k2', kind: 'knowledge', title: '新事', body: '刚知道的' })
  const 行 = (disk(s, 'k2').match(/^created: (.*)$/m) || [])[1]
  const t = Date.parse(行)
  assert.ok(Number.isFinite(t) && t >= 前 - 1000 && t <= Date.now() + 1000, 'created 应落在现在附近；实际：' + 行)
})

test('⑤ 显式传坏的 created（非 ISO）不接受，退回现在而不是照写', () => {
  const s = mk()
  s.ensure()
  s.put({ id: 'k3', kind: 'knowledge', title: '坏时间', body: '传了个数字', created: 1700000000000 })
  const 行 = (disk(s, 'k3').match(/^created: (.*)$/m) || [])[1]
  assert.ok(!/^1700000000000$/.test(行), '不应把数字原样写成 created；实际：' + 行)
  assert.ok(Number.isFinite(Date.parse(行)), 'created 应是合法时间串；实际：' + 行)
})

test('⑥ 传数字型 due_at 要拒写（不许静默丢行）', () => {
  const s = mk()
  s.ensure()
  assert.throws(
    () => s.put({ id: 'c6', kind: 'commitment', verify_ref: 'manual:测试夹具', owed_by: 'owner', title: '发文件', body: 约定体, due_at: 1700000000000 }),
    /due_at/,
    '数字型 due_at 应被拒写并说明要 ISO'
  )
  assert.equal(existsSync(join(s.notesDir, 'c6.md')), false, '拒写后不该留下文件')
})

test('⑦ 传坏字符串型 due_at 也拒写', () => {
  const s = mk()
  s.ensure()
  assert.throws(
    () => s.put({ id: 'c7', kind: 'commitment', verify_ref: 'manual:测试夹具', owed_by: 'owner', title: '发文件', body: 约定体, due_at: '月底之前' }),
    /due_at/
  )
})

test('⑧ 合法 due_at 原样保留，不被 created+100 覆盖', () => {
  const s = mk()
  s.ensure()
  s.put({ id: 'c8', kind: 'commitment', verify_ref: 'manual:测试夹具', owed_by: 'owner', title: '发文件', body: 约定体, due_at: '2026-12-09T00:00:00.000Z' })
  assert.match(disk(s, 'c8'), /^due_at: 2026-12-09T00:00:00\.000Z$/m,
    '写明的期限不该被兜底覆盖；实际：' + (disk(s, 'c8').match(/^due_at: .*$/m) || ['(无这一行)'])[0])
})

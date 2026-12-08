// 2026-12-06 第三轮：复核（4819542b）「主动找」揪出两个残留口子，
// 病根是同一条形状判断被抄成两份、只堵了工具层那份：store 落盘侧一份（判据 trim 了、落盘没 trim），
// 去重分支一份（那里根本不走 checkCommitment，坏形状一路进 put 抛异常）。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { apply } from '../index.js'
import { HippocampusStore } from '../lib/store.js'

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
  const dataDir = mkdtempSync(join(tmpdir(), 'hc-duepipe-'))
  await apply(ctx, { dataDir })
  return { tools, store: new HippocampusStore(dataDir) }
}

const 约定正文 = '答应主人周四把注入里的错字改完。结清＝看过（主干 diff 里那行错字没了）。'

test('store 层 put 带空格的 ISO：判据 trim 过，落盘也得是 trim 后的同一个值', async () => {
  const { store } = await setup()
  const 卡 = store.put({ id: 'w1', kind: 'commitment', verify_ref: 'manual:测试夹具', source: 'owner', body: 约定正文, owed_by: 'self', due_at: ' 2026-12-25T00:00:00.000Z ' })
  assert.ok(卡 && 卡.id, '带空格的合法 ISO 不该被拒')
  const 读回 = store.get(卡.id)
  assert.equal(读回.due_at, '2026-12-25T00:00:00.000Z', '读回来必须看得见这个值：以前 put 说成功、磁盘没这行、读回 undefined')
})

test('去重命中时承诺卡传斜杠日期：回 ok:false，不许抛异常', async () => {
  const { tools } = await setup()
  const 一 = await tools.get('hc_remember').execute({ kind: 'commitment', verify_ref: 'manual:测试夹具', source: 'owner', body: 约定正文, owed_by: 'self' })
  assert.ok(一.ok, '先得有一张承诺卡')
  const 二 = await tools.get('hc_remember').execute({ kind: 'commitment', verify_ref: 'manual:测试夹具', source: 'owner', body: 约定正文, owed_by: 'self', due_at: '2026/12/25' })
  assert.equal(二.ok, false, '坏形状要回 ok:false，不是 throw')
  assert.match(二.error, /ISO/)
})

test('去重命中时传数字时间戳：一样要拒，不许被 clean() 挡成「没写」静默吞掉', async () => {
  const { tools } = await setup()
  const 一 = await tools.get('hc_remember').execute({ kind: 'commitment', verify_ref: 'manual:测试夹具', source: 'owner', body: 约定正文, owed_by: 'self' })
  assert.ok(一.ok)
  const 二 = await tools.get('hc_remember').execute({ kind: 'commitment', verify_ref: 'manual:测试夹具', source: 'owner', body: 约定正文, owed_by: 'self', due_at: 1700000000000 })
  assert.equal(二.ok, false, '第四轮复核 B3：这条路上数字曾被 ok:true 静默吞掉')
  assert.match(String(二.error), /ISO/)
})

test('注入侧的逾期判断与落盘侧同口径：归一期限 认不出的日期，不算逾期', async () => {
  const { pickUnfinished } = await import('../lib/prompt.js')
  const 卡 = (due) => ({ id: 'c1', kind: 'commitment', verify_ref: 'manual:测试夹具', owed_by: 'self', source: 'owner', body: '答应的事一句话说完。', due_at: due, status: '' })
  const now = Date.parse('2026-01-01T00:00:00.000Z')
  assert.equal(pickUnfinished([卡('2020/01/01')], 3, now).逾期.rows.length, 0, '斜杠日期落盘时就被拒，注入侧也不许自己 Date.parse 出来当逾期')
  assert.equal(pickUnfinished([卡(' 2020-01-01T00:00:00.000Z ')], 3, now).逾期.rows.length, 1, '带空格的合法 ISO 落盘时会被 trim，注入侧也得认')
  assert.equal(pickUnfinished([卡('2020-01-01T00:00:00.000Z')], 3, now).逾期.rows.length, 1)
})

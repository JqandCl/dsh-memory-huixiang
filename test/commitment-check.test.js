// C5：约定体检脚本的四条边界 + interval 推期（2026-12-06，3.2 定稿 C5）
//
// 这不是「再写一遍 store 的校验」，是验脚本自己那四条承诺：
// 1. cmd: 只跑白名单前缀，带拼接字符的一律不跑；2. quote: 报 unknown 不猜；
// 3. 核不出来报 unknown 不报 fail（分不清「没做到」和「没核成」）；
// 4. 默认不写库，--apply 只推 interval 的期，exact 的到期日一个字不动。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { HippocampusStore } from '../lib/store.js'
import { 核cmd, 核path, 核rpid, 核quote, main } from '../scripts/commitment-check.mjs'

const DAY = 86400000
const 约定正文 = '每七天核一次 B 站那三条回复。结清＝做过（页面上能看见任意一条）。'
const 静音 = async (fn) => {
  const 原log = console.log
  console.log = () => {}
  try { return await fn() } finally { console.log = 原log }
}
const 新库 = () => new HippocampusStore(mkdtempSync(join(tmpdir(), 'hc-check-')))

test('① cmd 不在白名单：不跑，报核不了（别把约定卡变成任意命令入口）', async () => {
  const r = await 核cmd('cmd:rm -rf /tmp/whatever')
  assert.equal(r.态, 'unknown')
  assert.match(r.说明, /不在白名单/)
})

test('② cmd 带拼接字符：直接拒跑，即使前缀在白名单里', async () => {
  const r = await 核cmd('cmd:ls /tmp; rm -rf /tmp/x')
  assert.equal(r.态, 'unknown')
  assert.match(r.说明, /不跑/)
})

test('③ cmd 在白名单内：真跑，退出 0 报 ok、非 0 报 fail', async () => {
  assert.equal((await 核cmd('cmd:test -f /etc/hostname')).态, 'ok')
  assert.equal((await 核cmd('cmd:test -f /nope-not-here')).态, 'fail')
})

test('④ path：存在 ok、不存在 fail', () => {
  assert.equal(核path('path:/etc/hostname').态, 'ok')
  assert.equal(核path('path:/nope-not-here').态, 'fail')
})

test('⑤ rpid：缺 oid 或格式不对都报核不了，不报 fail（三态里最保守的那档）', async () => {
  assert.equal((await 核rpid('rpid:322209863889')).态, 'unknown')
  assert.equal((await 核rpid('rpid:abc')).态, 'unknown')
})

test('⑥ quote：脚本核不了，报 unknown 让人类去对原话', () => {
  assert.equal(核quote('quote:月亮可以欠着').态, 'unknown')
})

test('⑦ 默认不写库：核过也不动 last_done_at / due_at', async () => {
  const store = 新库()
  store.ensure()
  const 旧期 = new Date(Date.now() - 3 * DAY).toISOString()
  const r = store.put({ id: 'm-int-1', kind: 'commitment', owed_by: 'self', body: 约定正文, due_kind: 'interval', interval_days: 7, due_at: 旧期, verify_ref: 'path:/etc/hostname' })
  await 静音(() => main({ dataDir: store.dir }))
  const c = store.get(r.id)
  assert.equal(c.last_done_at, undefined, '没 --apply 就不该记 last_done_at')
  assert.equal(c.due_at, 旧期, '没 --apply 就不该推期')
})

test('⑧ --apply：interval 核过就推一个间隔，exact 的到期日一个字不动', async () => {
  const store = 新库()
  store.ensure()
  const 旧期 = new Date(Date.now() - 3 * DAY).toISOString()
  const i = store.put({ id: 'm-int-1', kind: 'commitment', owed_by: 'self', body: 约定正文, due_kind: 'interval', interval_days: 7, due_at: 旧期, verify_ref: 'path:/etc/hostname' })
  const e = store.put({ id: 'm-exact-1', kind: 'commitment', owed_by: 'self', body: '他生日那天陪着。结清＝做过（那天我在）。', due_at: 旧期, verify_ref: 'path:/etc/hostname' })
  const 前 = Date.now()
  await 静音(() => main({ dataDir: store.dir, apply: true }))
  const ci = store.get(i.id)
  assert.ok(ci.last_done_at, '核过要记上一次做到的时刻')
  assert.ok(Date.parse(ci.due_at) - 前 >= 7 * DAY - 5000, 'due_at 往后推一个间隔')
  assert.equal(store.get(e.id).due_at, 旧期, 'exact 型的到期日是约好的日子，核到了也不许改')
})

// 复核 E3（2026-12-06 驳回）：原来只有 ok/fail 两态，超时和「命令跑不成」全落进 fail ⇒ 把「没核成」报成「没做到」。
test('⑦ 判据式命令退出码 2（文件不存在）：报核不了，不报没做到', async () => {
  const r = await 核cmd('cmd:grep -q 结清 /tmp/hc-no-such-file-ever-20261206')
  assert.equal(r.态, 'unknown', '命令自己跑不成 ≠ 判据不成立；实际 ' + JSON.stringify(r))
})

test('⑧ 判据式命令退出码 1（真没找到）：这才是没做到', async () => {
  const r = await 核cmd('cmd:grep -q zzz-not-there-20261206 /etc/hostname')
  assert.equal(r.态, 'fail', '实际 ' + JSON.stringify(r))
})

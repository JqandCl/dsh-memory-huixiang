// 2026-12-06：lib/lock.js 的同步等待上限从 15s 改成 1s、退避 5/10/20ms。
// 守三条：①真争用时快速失败（不再冻 15 秒）②无争用别被退避拖慢 ③锁释放后要马上醒，不许傻等满退避。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, existsSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { withLock, LOCK_WAIT_MS } from '../lib/lock.js'

const LOCK_SRC = new URL('../lib/lock.js', import.meta.url).pathname
const dir = () => mkdtempSync(join(tmpdir(), 'lock-wait-'))

// 子进程持锁 ms 毫秒（把自己挡在临界区里），持到时间自己退出
function hold(lockPath, ms) {
  const code = [
    'import(' + JSON.stringify(LOCK_SRC) + ').then((m) => {',
    '  m.withLock(' + JSON.stringify(lockPath) + ', () => { const e = Date.now() + ' + ms + '; while (Date.now() < e) {} })',
    '}).catch((e) => { console.error(e); process.exit(1) })',
  ].join('\n')
  return spawn(process.execPath, ['-e', code], { stdio: 'ignore' })
}

test('①争用超过上限：1.5s 的锁要让本进程在 ~1s 内抛错，而不是冻到锁释放', async () => {
  const d = dir()
  const target = join(d, 'db.json')
  const child = hold(target, 1_500)
  // 等子进程把锁建出来（最多 300ms）
  const t0 = Date.now()
  while (!existsSync(target + '.lock') && Date.now() - t0 < 300) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 2)
  assert.ok(existsSync(target + '.lock'), '子进程没建出锁文件，用例无效')

  const s = performance.now()
  let err = null
  try { withLock(target, () => {}) } catch (e) { err = e }
  const blocked = performance.now() - s
  child.kill()

  assert.ok(err, `没抛错：冻了 ${blocked.toFixed(0)}ms 一直在等锁释放（旧行为是 15s 上限）`)
  assert.match(err.message, /写锁超时/)
  assert.ok(blocked <= 1_300, `冻得太久：${blocked.toFixed(0)}ms，上限 LOCK_WAIT_MS=${LOCK_WAIT_MS}`)
  assert.ok(blocked >= 900, `还没到上限就抛了：${blocked.toFixed(0)}ms（太早失败会让正常长持锁误报）`)
  rmSync(d, { recursive: true, force: true })
})

test('②无争用 200 次：全成功且总耗时 < 2000ms（退避不许拖慢正常路径）', () => {
  const d = dir()
  const target = join(d, 'db.json')
  const s = performance.now()
  for (let i = 0; i < 200; i++) withLock(target, () => {})
  const total = performance.now() - s
  // 上界 2000ms＝平均 10ms/次：无争用时每次只是「建锁文件 + 删」，实测 ~1ms/次；真争用才会睡。
  // 原写 500ms，机器一忙（并行起子进程）就抖红——量的是负载不是行为；旧代码固定睡 20ms 时这里至少 4000ms，2000 仍能明确分开两者。
  assert.ok(total < 2000, `200 次用了 ${total.toFixed(0)}ms，退避把正常路径拖慢了`)
  assert.equal(existsSync(target + '.lock'), false, '锁文件没清干净')
  rmSync(d, { recursive: true, force: true })
})

test('③锁释放后要马上醒：持锁 120ms ⇒ 不早于锁释放进临界区、也不晚过 320ms', async () => {
  const d = dir()
  const target = join(d, 'db.json')
  const HOLD = 120
  const child = hold(target, HOLD)
  const t0 = Date.now()
  while (!existsSync(target + '.lock') && Date.now() - t0 < 800) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 2)
  assert.ok(existsSync(target + '.lock'), '子进程没建出锁文件，用例无效')

  // 时间基线取锁文件自己的 mtime＝子进程拿到锁的那一刻。
  // 不能取 spawn 前后的 Date.now()：那会把 node 启动那 100ms 也算进去，抢锁的 bug 照样能蒙过下界。
  const lockBorn = statSync(target + '.lock').mtimeMs
  let entered = 0
  withLock(target, () => { entered = Date.now() })
  const waited = Math.round(entered - lockBorn)
  child.kill()
  assert.ok(waited >= HOLD - 2, `抢到太早：子进程持锁 ${HOLD}ms，本进程第 ${waited}ms 就进临界区了（＝把别人的活锁当过期抢了）`)
  assert.ok(waited <= 320, `醒得太慢：锁 ${HOLD}ms 后释放，本进程 ${waited}ms 才进临界区，退避把唤醒拖长了`)
  rmSync(d, { recursive: true, force: true })
})

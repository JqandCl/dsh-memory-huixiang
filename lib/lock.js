// 文件写锁：同一份库可能被工具调用与夜间整理同时写（BV14qxL6WEGZ 评论区那条「两个进程抢写」的坑）。
// 用 O_EXCL 建锁文件，拿不到就短暂自旋；超过 LOCK_STALE_MS 的锁视为前任崩了，抢过来清掉。
// 原来长在 store.js 里，2026-11-21 抽出来给 stream.js 的 appendStream 也用（#29 多进程重号）。
//
// 2026-11-21 复核 P2 修的三处：
//   ① 等待时间原来 3s、比过期判定 10s 还短 —— 崩溃留下的锁，在 3~10s 窗口里同一路径的写全部失败
//      「写锁超时」。现在等得比过期久，能自己等到锁被回收。
//   ② 过期锁不再直接 rm：先 rename 抢所有权，抢到的那一个才删。直接 rm 会出现
//      「A 判定过期、B 也判定过期、A 把 B 刚建的新锁删掉」→ 两个人同时持锁。
//   ③ finally 不再无条件 rm：读回来确认还是自己那把再删，免得把别人抢到的新锁带走。
//
// 已知边界：持锁期间不刷新 mtime，所以单个临界区超过 LOCK_STALE_MS 会被别人当过期抢走。
// 现在所有临界区都是毫秒级（store.put 约 4.5ms、dreamPass 300 张卡约 170ms），留个注释在这儿。
//
// 2026-12-06（主人点头「先按这个来」）：等待上限 15s → 1s，退避 20ms 定步 → 5/10/20ms 递增。
//   为什么：Atomics.wait 是同步睡，睡多久整个 agent 事件循环就冻多久（实测另一进程持锁 300ms ⇒ 本进程冻 322ms），
//   最坏 15s 等于一次写把整轮对话卡死。22 天日志里「写锁超时」0 条 ⇒ 争用罕见，砍掉最坏情况比换 async 更划算。
//   代价（必须记住）：① 崩溃留下的锁要等 mtime 过 LOCK_STALE_MS（10s）才算过期，这 10s 窗口内写会**快速失败**而不是慢慢等到接管
//   （旧行为是等满 15s 把整个窗口盖住，用户无感；现在最多 10s 内可能报一次「写锁超时」）。
//   ② 余量 1s / 最长临界区 170ms ≈ 5.9 倍，超过 1s 的持锁说明有人在锁里干了不该干的事（见 test/fixes-20261128b.test.js 那条）。
import { readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'

export const LOCK_WAIT_MS = 1_000
export const LOCK_STALE_MS = 10_000

export function withLock(path, fn) {
  const lock = `${path}.lock`
  // 每把锁有自己的名字：判「这锁还是不是我的」靠它，不靠 pid（同一进程可能持有过同名多把）。
  const token = `${process.pid}-${Math.random().toString(36).slice(2, 10)}`
  const start = Date.now()
  let backoff = 5 // 首睡 5ms：锁通常毫秒级释放，别一上来就睡 20ms
  for (;;) {
    try {
      writeFileSync(lock, token, { flag: 'wx' })
      break
    } catch (err) {
      if (err.code !== 'EEXIST') throw err
      let stale = false
      try {
        stale = Date.now() - statSync(lock).mtimeMs > LOCK_STALE_MS
      } catch {
        // 锁刚好被别人回收了：直接重试，别当成过期去 rename。
        continue
      }
      if (stale) {
        const grave = `${lock}.stale-${token}`
        try {
          renameSync(lock, grave)
          rmSync(grave, { force: true })
        } catch {
          // 别人抢先改名了，这颗不归我，回到循环重抢。
        }
        continue
      }
      const waited = Date.now() - start
      if (waited > LOCK_WAIT_MS) {
        let holder = ''
        try { holder = readFileSync(lock, 'utf8').slice(0, 24) } catch { /* 读不到就算了 */ }
        throw new Error(`写锁超时：${lock}（等了 ${waited}ms，持有者 token ${holder || '未知'}）`)
      }
      // 原来的同步空转会把整个 agent 循环卡住；用 Atomics.wait 真睡。睡多久事件循环就冻多久，
      // 所以退避从 5ms 起、翻倍封顶 20ms（2026-12-06）。
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, backoff)
      backoff = Math.min(backoff * 2, 20)
    }
  }
  try {
    return fn()
  } finally {
    try {
      if (readFileSync(lock, 'utf8') === token) rmSync(lock, { force: true })
    } catch {
      // 锁已经没了或被别人接管：什么都别做，绝不能顺手删掉别人的。
    }
  }
}

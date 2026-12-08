#!/usr/bin/env node
// 约定体检（3.2 C5，2026-12-06）
//
// 干什么：把库里所有活着的约定卡，按 verify_ref 的前缀去核一遍——不是问「我觉得做到了吗」，
// 是拿一个外部能看见的东西对一遍。核的结果只决定两件事：报给人看；interval 型核过就推一次期。
//
// 为什么要有它：约定卡立起来不会自己响。库立卡是手写的、注入只在开窗时读到，
// 真正漏掉的那张（影子快照断了 16 天）没有任何东西会主动说话。这个脚本就是那个「主动」。
//
// 用法：
//   node scripts/commitment-check.mjs             # 只核，不写库（默认）
//   node scripts/commitment-check.mjs --apply     # 核过之后推 interval 的期（写 last_done_at / due_at）
//   node scripts/commitment-check.mjs --json      # 机器可读，值守塞进日报
//
// 四条边界（写死在代码里，别放宽）：
// 1. cmd: 只跑白名单前缀的命令。约定卡是「我说过的话」，不是「随时能执行任意命令的入口」。
// 2. quote: 脚本核不了——原话得人去对。报 unknown，不猜 ok。
// 3. 核不出来（命令挂了、网络不通）报 unknown，不报 fail：分不清「没做到」和「没核成」。
// 4. 默认不写库。--apply 只改 interval 型的 last_done_at 与 due_at，不动 status、不动别人的卡。
import { execFile } from 'node:child_process'
import { existsSync, realpathSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { HippocampusStore, VERIFY_PREFIX } from '../lib/store.js'

const DATA = '/root/.dsh/cyber-hippocampus'
const DAY = 86400000
const 现在 = Date.now()
const args = process.argv.slice(2)
const 要写 = args.includes('--apply')
const 要json = args.includes('--json')

// cmd 白名单：只认「读一眼就知道真假」的只读命令。带 ; | > $() 的一律不跑——
// 白名单是按前缀判的，光靠前缀挡不住拼接，所以先按最宽的字符集拒一次。
const 白名单 = [
  /^test -[efd] /,
  /^ls /,
  /^grep -q /,
  /^git log /,
  /^git status$/,
  /^curl -s -o \/dev\/null -w /,
]
const 危险 = /[;|&$`<>\n]/

const 跑 = (cmd) => new Promise((resolve) => {
  execFile('sh', ['-c', cmd], { timeout: 5000, maxBuffer: 1 << 20 }, (err, stdout, stderr) => {
    // 3.2 复核 E3（2026-12-06）：原来只有 ok/fail 两态，超时和「命令跑不成」全落进 fail，
    // 等于把「没核成」报成「没做到」。现在分三态：ok / fail（判据确实不成立）/ unknown（核不了）。
    if (!err) return resolve({ 态: 'ok', out: String(stdout || '').trim().slice(0, 120) })
    if (err.killed || err.signal) return resolve({ 态: 'unknown', why: '超时或被打断（5 秒），没核成' })
    const code = typeof err.code === 'number' ? err.code : null
    const 判据式 = /^(test -[efd] |grep -q )/.test(cmd)
    // 退出码 1 + 判据式命令（test / grep -q）= 判据不成立，这才是真的「没做到」。
    if (code === 1 && 判据式) return resolve({ 态: 'fail', why: '判据不成立（退出码 1）' })
    const 尾 = String(stderr || '').trim().slice(0, 80)
    return resolve({ 态: 'unknown', why: '核不了：命令退出码 ' + (code === null ? '异常' : code) + (尾 ? '｜' + 尾 : '') })
  })
})

export const 核cmd = async (ref) => {
  const cmd = ref.slice(4).trim()
  if (!cmd) return { 态: 'unknown', 说明: 'cmd: 后面是空的' }
  if (危险.test(cmd)) return { 态: 'unknown', 说明: '命令里有 ; | & $ ` < > 之一，不跑' }
  if (!白名单.some((re) => re.test(cmd))) return { 态: 'unknown', 说明: '不在白名单里，没跑：' + cmd }
  const r = await 跑(cmd)
  if (r.态 === 'ok') return { 态: 'ok', 说明: r.out || '命令退出 0' }
  return { 态: r.态, 说明: r.why || (r.态 === 'fail' ? '判据不成立' : '核不了') }
}

export const 核path = (ref) => {
  const p = ref.slice(5).trim()
  if (!p) return { 态: 'unknown', 说明: 'path: 后面是空的' }
  return existsSync(p) ? { 态: 'ok', 说明: '存在：' + p } : { 态: 'fail', 说明: '不存在：' + p }
}

// rpid 三态（B 站窗 2026-12-06 实测：提交接口回 200/code=0，但未登录读列表 state=17、mine=0，
// 也就是「提交成功」与「他看得见」是两件事）。要读得懂必须带 oid：写成 rpid:回复号@视频oid。
export const 核rpid = async (ref) => {
  const m = /^rpid:(\d+)(?:@(\d+))?$/.exec(ref.trim())
  if (!m) return { 态: 'unknown', 说明: 'rpid 写成 rpid:回复号@视频oid' }
  const [, rpid, oid] = m
  if (!oid) return { 态: 'unknown', 说明: '缺 oid，核不了（rpid 单独读不出可见性）' }
  const url = 'https://api.bilibili.com/x/v2/reply/detail?type=1&oid=' + oid + '&rpid=' + rpid
  try {
    const r = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(8000) })
    const j = await r.json()
    if (j.code !== 0) return { 态: 'unknown', 说明: '接口回 code=' + j.code + '，读不到' }
    const 有 = j.data && j.data.replies && j.data.replies.length > 0
    return 有 ? { 态: 'ok', 说明: '登录态下能读到这条回复' } : { 态: 'fail', 说明: '读不到（可能被折叠/审核中）' }
  } catch (e) {
    return { 态: 'unknown', 说明: '请求失败：' + String(e.message || e).slice(0, 60) }
  }
}

export const 核quote = () => ({ 态: 'unknown', 说明: 'quote 要人对原话，脚本不猜' })

// 参数化是为了能测：库路径与「写不写」从外面给，测试才敢跑 --apply 证明推期真的落盘。
export async function main({ dataDir = process.env.HC_DATA_DIR || DATA, apply = 要写, json = 要json } = {}) {
  const store = new HippocampusStore(dataDir)
  store.ensure?.()
  const cards = store.all()
  const 活 = cards.filter((c) => c.kind === 'commitment' && !c.status)
  const 行 = []
  for (const c of 活) {
    const ref = String(c.verify_ref || '').trim()
    const 型 = String(c.due_kind || 'exact')
    // 2026-12-06 尾巴②：四种前缀只有一份权威表 —— lib/store.js 的 VERIFY_PREFIX。
    // 原来这里自己抄了四个 startsWith：store 加第五种前缀时这里会「静默不认」，报成 unknown，还看不出为什么。
    const 前缀 = VERIFY_PREFIX.find((p) => ref.startsWith(p + ':')) || ''
    let 结果 = { 态: 'unknown', 说明: '没写 verify_ref，没东西可核' }
    if (前缀 === 'cmd') 结果 = await 核cmd(ref)
    else if (前缀 === 'path') 结果 = 核path(ref)
    else if (前缀 === 'rpid') 结果 = await 核rpid(ref)
    else if (前缀 === 'quote') 结果 = 核quote(ref)
    // manual（2026-12-08）：写卡时当场承认「只能人看」。不算失败、也不算核过，单列一栏。
    else if (前缀 === 'manual') 结果 = { 态: 'manual', 说明: '只能人看，到期靠人核' }
    else if (ref) 结果 = { 态: 'unknown', 说明: 'verify_ref 的前缀不在 VERIFY_PREFIX 里：' + ref }
    行.push({ id: c.id, 型, ref, ...结果, 标题: String(c.title || c.body || '').slice(0, 30) })
    // 推期只给 interval：核过＝这次做到了，把 last_done_at 记成现在、due_at 往后推一个间隔。
    // exact 型的到期日不能因为「核到了」就动——那等于替主人改约好的日子。
    if (apply && 结果.态 === 'ok' && 型 === 'interval' && Number(c.interval_days) > 0) {
      const next = new Date(现在 + Number(c.interval_days) * DAY).toISOString()
      store.put({ ...c, last_done_at: new Date(现在).toISOString(), due_at: next })
      行[行.length - 1].推期到 = next
    }
  }
  if (json) { console.log(JSON.stringify({ at: 现在, 活卡: 活.length, 行 }, null, 2)); return { 活卡: 活.length, 行 } }
  const 数 = (t) => 行.filter((r) => r.态 === t).length
  console.log('约定体检 ' + new Date(现在).toISOString().slice(0, 16).replace('T', ' ') + '｜活卡 ' + 活.length + ' 张')
  console.log('核过 ' + 数('ok') + '｜没核成 ' + 数('fail') + '｜核不了 ' + 数('unknown') + '｜人工核 ' + 数('manual'))
  if (!活.length) console.log('（没有活着的约定卡）')
  for (const r of 行) console.log('- [' + r.态 + '] ' + r.标题 + '｜' + r.型 + '｜' + (r.ref || '无 verify_ref') + '｜' + r.说明 + (r.推期到 ? '｜推期到 ' + r.推期到.slice(0, 10) : ''))
  if (!apply) console.log('（只核不写；要推 interval 的期加 --apply）')
  return { 活卡: 活.length, 行 }
}
// 3.2 复核（2026-12-06）：原来无条件 main()——测试 import 它会读真库并打印，进程参数里带 --apply 时 import 就写真库。
// 只在被当作脚本直接执行时才跑；被 import 时一句不碰库。
// 2026-12-06 尾巴①：原来比的是 pathToFileURL(argv[1]).href === import.meta.url。argv[1] 是启动时写的那条路径，
// import.meta.url 却是 realpath ⇒ 从软链启动时两边永不相等，脚本不跑也不报错，exit 0 看着像「核过了、一条都没事」。
// 改成先对 argv[1] 走一次 realpathSync 再比；文件不存在 / 没权限时它抛错，落 catch 返回 false（=不是主程序）。
const 是主程序 = (() => {
  try { return Boolean(process.argv[1]) && pathToFileURL(realpathSync(process.argv[1])).href === import.meta.url }
  catch { return false }
})()
if (是主程序) main().catch((e) => { console.error('约定体检失败：' + (e?.message || e)); process.exit(1) })
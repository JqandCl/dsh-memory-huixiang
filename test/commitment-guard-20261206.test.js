// 2026-12-06 尾巴① ②：这两条都是「静默失效」——错了不报错，只是不再干活。
// ① 主程序判定用 argv[1] 比 import.meta.url：软链启动时两边永不相等 ⇒ 不跑、不报错、exit 0。
// ② verify_ref 前缀表在脚本里另抄一份：store 加前缀时这里静默不认，报成 unknown 还看不出为什么。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, symlinkSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { HippocampusStore } from '../lib/store.js'
import { main } from '../scripts/commitment-check.mjs'

const 脚本 = fileURLToPath(new URL('../scripts/commitment-check.mjs', import.meta.url))
const 静音 = async (fn) => {
  const 原log = console.log
  console.log = () => {}
  try { return await fn() } finally { console.log = 原log }
}
const 空库 = () => {
  const dir = mkdtempSync(join(tmpdir(), 'hc-guard-'))
  const data = join(dir, 'data')
  mkdirSync(data)
  return { dir, data }
}

test('尾巴① 软链启动：主程序要真跑（旧码在这里一字不打印、exit 0）', () => {
  const { dir, data } = 空库()
  const link = join(dir, 'link.mjs')
  symlinkSync(脚本, link)
  const r = spawnSync(process.execPath, [link], { encoding: 'utf8', env: { ...process.env, HC_DATA_DIR: data } })
  assert.equal(r.status, 0, 'stderr: ' + r.stderr)
  assert.match(r.stdout, /约定体检/, '软链启动必须真跑主程序；实际 stdout=' + JSON.stringify(r.stdout))
})

test('尾巴① 直跑：仍然要跑（防「把判定改死成恒 false」这种修法）', () => {
  const { data } = 空库()
  const r = spawnSync(process.execPath, [脚本], { encoding: 'utf8', env: { ...process.env, HC_DATA_DIR: data } })
  assert.equal(r.status, 0, 'stderr: ' + r.stderr)
  assert.match(r.stdout, /约定体检/, '直接启动必须照跑；实际 stdout=' + JSON.stringify(r.stdout))
})

test('尾巴②-1 前缀确实被认：path: 的卡照旧核得出 ok', async () => {
  const store = new HippocampusStore(mkdtempSync(join(tmpdir(), 'hc-guard-')))
  store.ensure()
  const 正文 = '每七天核一次。结清＝做过（跑一遍）。'
  const 期 = new Date(Date.now() + 7 * 86400000).toISOString()
  store.put({ id: 'm-g-1', kind: 'commitment', owed_by: 'self', body: 正文, due_at: 期, verify_ref: 'path:/etc/hostname' })
  const r = await 静音(() => main({ dataDir: store.dir, json: true }))
  const 一 = r.行.find((x) => x.id === 'm-g-1')
  assert.equal(一.态, 'ok', 'path: 前缀要认出并核出来；实际 ' + JSON.stringify(一))
})

// 为什么②-2 只能静态验：store.put 自己就挡表外前缀（lib/store.js:678 抛「verify_ref 要以 cmd: / path: / rpid: / quote: 开头」），
// 正常写入路径写不进 hello: 这种卡，行为层够不到「静默不认」那条分支。剩下能出问题的只有一件事：
// 脚本手里那张表与 store 手里那张表分叉。所以这里守的是「只有一份」本身。
test('尾巴②-2 前缀表只有一份：脚本不许再手抄 startsWith', () => {
  const src = readFileSync(脚本, 'utf8')
  assert.match(src, /VERIFY_PREFIX/, '要用 lib/store.js 导出的权威表')
  for (const p of ['cmd', 'path', 'rpid', 'quote']) {
    assert.equal(src.includes("startsWith('" + p + ":'))"), false, '不许手抄 ' + p + ': 前缀（会与 VERIFY_PREFIX 分叉）')
  }
})


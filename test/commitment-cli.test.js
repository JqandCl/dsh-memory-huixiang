// 2026-12-07：约定体检怎么启动（这个文件锁的是「静默不跑」这一类）
// 背景：包装脚本里 await import('.../commitment-check.mjs') 不会让真身把自己当主程序
// （它拿 realpathSync(argv[1]) 比 import.meta.url），于是一行不打印、exit 0，
// 看着像「体检过了」其实没跑。有命令行入口就直跑入口，别再写包装脚本转发。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const 真身 = fileURLToPath(new URL('../scripts/commitment-check.mjs', import.meta.url))
const 入口 = fileURLToPath(new URL('../scripts/commitment-check-cli.mjs', import.meta.url))

const 空库 = () => {
  const dir = mkdtempSync(join(tmpdir(), 'hc-cli-'))
  const data = join(dir, 'data')
  mkdirSync(data)
  return data
}
const 跑 = (脚本, 参数, data) =>
  spawnSync(process.execPath, [脚本, ...参数], {
    encoding: 'utf8',
    env: { ...process.env, HC_DATA_DIR: data },
  })

test('命令行入口直跑：有输出（不是静默 exit 0）', () => {
  const data = 空库()
  const r = 跑(入口, [], data)
  assert.equal(r.status, 0, 'stderr: ' + r.stderr)
  assert.match(r.stdout, /约定体检/, '入口必须真跑；实际 stdout=' + JSON.stringify(r.stdout))
})

test('命令行入口 --json：输出可解析，字段齐', () => {
  const data = 空库()
  const r = 跑(入口, ['--json'], data)
  assert.equal(r.status, 0, 'stderr: ' + r.stderr)
  const 结果 = JSON.parse(r.stdout)
  assert.ok(结果.at, '要有 at')
  assert.equal(typeof 结果.活卡, 'number', '活卡要是数字')
  assert.ok(Array.isArray(结果.行), '行要是数组')
  assert.equal(结果.活卡, 0, '空库里该是 0 张活卡')
})

test('反向锁定：包装脚本 await import 真身 —— 一个字都不打印（所以别这么写）', () => {
  const data = 空库()
  const dir = mkdtempSync(join(tmpdir(), 'hc-cli-wrap-'))
  const 包装 = join(dir, 'wrap.mjs')
  writeFileSync(包装, 'await import(' + JSON.stringify(真身) + ')\n')
  const r = 跑(包装, [], data)
  assert.equal(r.status, 0, 'stderr: ' + r.stderr)
  assert.equal(r.stdout, '', '真身被 import 时不该自己跑；一旦这里开始有输出，说明「只在被当脚本时跑」的判据被改动了，回头确认测试 import 它会不会写真库')
  assert.deepEqual(readdirSync(data), [], '被 import 时也不能碰库：这里有文件说明它偷偷跑了或写了东西')
})

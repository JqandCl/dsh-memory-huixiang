// 必修⑫：留历史（history 旧版）失败必须出声，且不许连累正事写入。
// 代码 2026-11-28 必修⑬ 已修（lib/store.js:651-653 兜底 warn + :678 catch 里 warn）；
// 这个文件补的是**测试**——此前没有任何一条测试证明「写不进去时会出声」。属防回归，不是修复证据。
// 造法说明（坑速查第 82 条要答三句）：
//   扫的是什么＝saveHistory 的 catch 分支与 put 的兜底 warn 是否真的响；
//   什么时候＝2026-12-06 00:0x；
//   什么方法＝临时目录里把 history 这个位置放成一个**普通文件**，让 mkdirSync(history/<id>) 报 ENOTDIR。
// 为什么不用 chmod：我们是 root，权限位拦不住写，喂 0444 目录照样成功——那样测出来的「失败」是假的。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { HippocampusStore } from '../lib/store.js'

function withWarnCapture(fn) {
  const warns = []
  const origin = console.warn
  console.warn = (...a) => { warns.push(a.map((x) => String(x)).join(' ')) }
  try { return { out: fn(warns), warns } } finally { console.warn = origin }
}

test('留历史失败要出声，正事写入照成（history 位置被占成文件）', () => {
  const dir = mkdtempSync(join(tmpdir(), 'hc-histfail-'))
  try {
    const store = new HippocampusStore(dir)
    store.ensure()
    const ts = Date.now()
    const id = 'hist-fail-1'
    store.put({ id, kind: 'experience', title: '留历史失败', body: '第一版正文', created: new Date(ts).toISOString(), last_hit: ts })
    // 障碍：history 是普通文件，不是目录 ⇒ saveHistory 里 mkdirSync 必失败
    writeFileSync(join(dir, 'history'), 'not a dir')
    const { warns } = withWarnCapture(() => {
      store.put({ ...store.get(id), body: '第二版正文' })
    })
    const onDisk = readFileSync(join(dir, 'notes', id + '.md'), 'utf8')
    assert.match(onDisk, /第二版正文/, '留历史失败不许连累正事写入：新内容要已经落盘')
    assert.ok(
      warns.some((w) => w.includes('留历史失败') || w.includes('覆盖前留旧版失败')),
      '留历史失败必须出声（现在再叠一层 put 的兜底），实际 warn：' + JSON.stringify(warns),
    )
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('留历史正常时不许乱喊（反向：没有障碍就该一条 warn 都没有）', () => {
  const dir = mkdtempSync(join(tmpdir(), 'hc-histok-'))
  try {
    const store = new HippocampusStore(dir)
    store.ensure()
    const ts = Date.now()
    const id = 'hist-ok-1'
    store.put({ id, kind: 'experience', title: '留历史正常', body: '第一版正文', created: new Date(ts).toISOString(), last_hit: ts })
    const { warns } = withWarnCapture(() => {
      store.put({ ...store.get(id), body: '第二版正文' })
    })
    assert.equal(warns.length, 0, '正常留历史不该有 warn，实际：' + JSON.stringify(warns))
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

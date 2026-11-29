// 里屋隔离（2026-11-29 主人定）：private.json 里列的目录，对话原文一条都不落盘。
// 判据只对未来生效；历史靠人工抹（两个会话在 n 7643-8023 交叉互记）。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, writeFileSync, existsSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { apply } from '../index.js'
import { isPrivateSession } from '../lib/stream.js'

function fakeCtx() {
  const tools = new Map()
  const handlers = []
  const ctx = {
    effect: (fn) => fn(),
    tools: { register: (def) => tools.set(def.name, def) },
    on: (event, fn) => handlers.push({ event, fn }),
    inject: (names, cb) => {
      cb({
        effect: (fn) => fn(),
        systemPrompt: { section: () => {}, context: () => {} },
      })
    },
  }
  return { ctx, tools, handlers }
}

const countLines = (p) => (existsSync(p) ? readFileSync(p, 'utf8').split('\n').filter(Boolean).length : 0)

test('isPrivateSession：只有 cwd 命中 workdirs / sid 命中 sids 才算，配置不在就不过滤', () => {
  const a = mkdtempSync(join(tmpdir(), 'hc-priv-a-'))
  assert.equal(isPrivateSession({ id: 'session-x', header: { cwd: '/sdcard/下载' } }, { dir: a }), false, '没有 private.json 时不能过滤正经记录')

  const b = mkdtempSync(join(tmpdir(), 'hc-priv-b-'))
  writeFileSync(join(b, 'private.json'), JSON.stringify({ workdirs: ['/sdcard/下载/'], sids: ['session-3c271311'] }))
  assert.equal(isPrivateSession({ id: 'session-x', header: { cwd: '/sdcard/下载' } }, { dir: b }), true)
  assert.equal(isPrivateSession({ id: 'session-x', header: { cwd: '/sdcard/下载/子目录' } }, { dir: b }), true)
  assert.equal(isPrivateSession({ id: 'session-2d6472db', header: { cwd: '/root/workspace' } }, { dir: b }), false, '飞书主窗不能被连带堵掉')
  assert.equal(isPrivateSession({ id: 'session-3c271311-a989', header: {} }, { dir: b }), true, 'cwd 缺失时按 sid 前缀兜底')
  assert.equal(isPrivateSession(null, { dir: b }), false)

  const c = mkdtempSync(join(tmpdir(), 'hc-priv-c-'))
  writeFileSync(join(c, 'private.json'), '{ 这不是 json')
  assert.equal(isPrivateSession({ id: 'session-x', header: { cwd: '/sdcard/下载' } }, { dir: c }), false, '配置坏了按不过滤处理，宁可多记不可静默丢')
})

test('私聊窗不写流水与因果链；别的窗口照旧各 +1', async () => {
  const dataDir = mkdtempSync(join(tmpdir(), 'hc-priv-fire-'))
  writeFileSync(join(dataDir, 'private.json'), JSON.stringify({ workdirs: ['/sdcard/下载'], sids: [] }))
  const { ctx, handlers } = fakeCtx()
  await apply(ctx, { dataDir })
  const fire = (session, type, text) => handlers[0].fn(session, { type, data: { text } })
  const stream = join(dataDir, 'stream.jsonl')
  const chain = join(dataDir, 'chain.txt')

  fire({ id: 'session-3c271311', header: { cwd: '/sdcard/下载' } }, 'user/message', '里屋说的话不该落盘')
  fire({ id: 'session-3c271311', header: { cwd: '/sdcard/下载' } }, 'assistant/message', '里屋的回话也不该落盘')
  assert.equal(countLines(stream), 0, '私聊窗不该写 stream.jsonl')
  assert.equal(countLines(chain), 0, '私聊窗不该写 chain.txt')

  fire({ id: 'session-2d6472db', header: { cwd: '/root/workspace' } }, 'user/message', '飞书主窗的正经记录')
  fire({ id: 'session-2d6472db', header: { cwd: '/root/workspace' } }, 'assistant/message', '主窗的回复')
  assert.equal(countLines(stream), 2, '主窗要照旧各 +1')
  assert.equal(countLines(chain), 2)
})

test('私聊窗被折叠也不留交接字条（handover 里没有原文）', async () => {
  const dataDir = mkdtempSync(join(tmpdir(), 'hc-priv-ho-'))
  writeFileSync(join(dataDir, 'private.json'), JSON.stringify({ workdirs: ['/sdcard/下载'], sids: [] }))
  const { ctx, handlers } = fakeCtx()
  await apply(ctx, { dataDir })
  handlers[0].fn({ id: 'session-3c271311', header: { cwd: '/sdcard/下载' } }, {
    type: 'compaction/summary',
    data: { shadowedTokenCount: 12000, shadowedRange: { start: 1, end: 200 }, summary: '里屋被折叠了' },
  })
  const ho = join(dataDir, 'handover')
  const files = existsSync(ho) ? readdirSync(ho) : []
  assert.deepEqual(files, [], '私聊窗折叠不该写 handover')
})

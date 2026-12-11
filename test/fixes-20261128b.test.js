// 修后复核（2026-11-28 12:4x）报的 1 MUST + 3 CONCERN 的回归测试。
// 为什么单独一个文件：这批改的是「锁 / 归档索引 / 注入去重」，与 16 条必修不同批。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, appendFileSync, existsSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { HippocampusStore } from '../lib/store.js'
import { recallByCue } from '../lib/recall.js'
import { renderSnapshot } from '../lib/prompt.js'
import { maybeDream } from '../lib/autodream.js'

const mk = () => new HippocampusStore(mkdtempSync(join(tmpdir(), 'hc-fix2-')))
const CARD = { kind: 'knowledge', source: 'owner', verify_ref: 'manual:测试夹具', tags: ['测试'], title: '西溪湿地的摇橹船', body: '那天下了小雨，船娘唱了一段。' }

test('复核MUST：gitSnapshot 必须在卡片锁外调用（两次 git 各 5s 会顶过 LOCK_STALE_MS）', () => {
  const src = readFileSync(new URL('../lib/store.js', import.meta.url), 'utf8')
  const bad = src.split('\n').filter((l) => l.includes('this.gitSnapshot(') && /^\s{6,}\S/.test(l))
  assert.deepEqual(bad, [], 'gitSnapshot 又被缩进回锁里了：持锁最长 10s = LOCK_STALE_MS，别的窗口会抢锁')
})

test('复核CONCERN：归档索引里的悬空指针与字符串 tags，都不能让召回抛错或报假的 archived', () => {
  const store = mk()
  store.put({ id: 'g1', ...CARD })
  assert.equal(store.archive('g1'), true)
  // 悬空指针：索引写了、文件不存在（append 成功后被 kill）。tags 是字符串（手改/老版本）。
  appendFileSync(join(store.dir, 'archive', 'index.jsonl'), JSON.stringify({
    id: 'ghost', title: '西溪湿地摇橹船', tags: '测试', summary: '西溪湿地摇橹船那天',
    at: new Date().toISOString(), file: 'archive/2026-11-28/ghost.md',
  }) + '\n')
  const r = recallByCue(store, '西溪湿地摇橹船那次')
  assert.ok(!JSON.stringify(r).includes('ghost'), '悬空指针不该被当成归档命中')
})

test('复核CONCERN：dryRun 也要推演练水位，否则每条消息都整库跑一遍 dreamPass', () => {
  const store = mk()
  for (let i = 0; i < 25; i++) store.appendStream({ n: i, at: new Date().toISOString(), role: 'owner', sid: 's1', text: '第' + i + '句' })
  const first = maybeDream(store, { dryRun: true, everyLines: 20, cooldownMs: 0 })
  assert.equal(first.ran, true)
  const second = maybeDream(store, { dryRun: true, everyLines: 20, cooldownMs: 0 })
  assert.equal(second.ran, false, '演练过一次就不该每句话都再跑')
  assert.equal(second.reason, 'below-threshold')
  assert.equal(Number(store.dreamState()?.line) || 0, 0, '演练不能推真跑的水位')
})

test('复核CONCERN：同一次折叠，【折叠交接】和【刚被折叠】不能同轮各念一遍', () => {
  const store = mk()
  store.put({ id: 'h9', ...CARD })
  store.recordCompaction({ tokens: 1200, seqStart: 1, seqEnd: 5, sid: 's1' })
  store.appendHandover({ sid: 's1', lines: ['我刚被折叠：seq 1–5，约 1.2k token。'] })
  const text = renderSnapshot({ store, hot: [], briefs: [], catalog: [], catalogTotal: 0, totalCards: 1, sid: 's1', chainLines: 0 })
  assert.match(text, /【刚被折叠】/)
  assert.doesNotMatch(text, /【折叠交接】/, '同一次折叠说两遍只是噪音')
})

test('复核CONCERN：同一份交接只念一轮，12h 窗口内不许每轮重复', () => {
  const store = mk()
  store.put({ id: 'h10', ...CARD })
  store.appendHandover({ sid: 's1', lines: ['我刚被折叠：seq 1–5，约 1.2k token。'] })
  const opts = { store, hot: [], briefs: [], catalog: [], catalogTotal: 0, totalCards: 1, sid: 's1', chainLines: 0 }
  assert.match(renderSnapshot(opts), /【折叠交接】/, '第一次装配应该带上交接')
  assert.doesNotMatch(renderSnapshot(opts), /【折叠交接】/, '同一份交接每轮都念，等于常驻噪声')
})

test('复核UNSURE：handover.seen 最多留 50 个会话，按插入序裁最老', () => {
  const store = mk()
  for (let i = 0; i < 55; i += 1) store.markHandoverShown('s' + i, '2026-11-28 12:00')
  const seen = JSON.parse(readFileSync(join(store.dir, 'handover.seen.json'), 'utf8'))
  assert.equal(Object.keys(seen).length, 50, '超过 50 个会话要裁，不然这个文件长跑里一直长')
  assert.equal(seen.s54, '2026-11-28 12:00')
  assert.equal(seen.s0, undefined, '裁的是插入序最老的会话')
})



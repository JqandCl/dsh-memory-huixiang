// 第十轮（2026-11-21，Kimi 复核）：死归纳卡占 tag / 噪声行漏剔 / 只增文件全读 / 同分排序不稳 /
// 读故障抛错 / 坏时间戳显示 0 天前 / 未来卡进窗口 / 白算一遍 / 正则每次重编 / 无 frontmatter 的 last_hit 每次变。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, utimesSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { HippocampusStore } from '../lib/store.js'
import { dreamPass } from '../lib/dream.js'
import { rankCards } from '../lib/heat.js'
import { containsToken } from '../lib/recall.js'
import { CHAIN_NOISE } from '../lib/prompt.js'
import { tailLines } from '../lib/tail.js'
import { stripHostNoise, rotateOpsText, createdAgeText } from '../index.js'

function tempStore(prefix = 'hc-r10-') {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  const store = new HippocampusStore(dir)
  store.ensure()
  return { store, dir, done: () => rmSync(dir, { recursive: true, force: true }) }
}

test('K1 已失效的归纳卡不再占住同族 tag', () => {
  const { store, done } = tempStore()
  try {
    const now = Date.now()
    const created = new Date(now - 2 * 86_400_000).toISOString()
    // 一张已经被接替的归纳卡：不该再让同标签的事永远归不了。
    store.put({ id: 'ins-dead', kind: 'insight', title: '归纳：ws:dead', body: '这条归纳已经被新说法接替，不该再占着这个标签。', tags: ['ws:dead'], created, last_hit: now, superseded_by: 'ins-new' })
    for (const i of [1, 2, 3, 4]) {
      // 正文要够厚，否则先被体积闸拦下，测不到「死卡占着 tag」这一层（体积闸本身是正常行为）。
      store.put({ id: 'dead-exp-' + i, kind: 'experience', title: '死标签第 ' + i + ' 件', body: '同一件小事攒下的第 ' + i + ' 回：今天把这一阵的笔记重新翻了一遍，发现有几处说法前后不一样，先记下来等以后核对；核对的时候又发现上次记的日期也错了，于是把整段经历按时间顺序重写了一遍，并标出哪些是当时记错的、哪些是后来改对的，方便下个月再回来看。', tags: ['ws:dead'], created, last_hit: now })
    }
    const r = dreamPass(store, { now, lookbackDays: 14, dryRun: false })
    const reasons = (r.skipped || []).map((s) => String(s.reason || '')).join(' | ')
    assert.equal(r.wrote >= 1, true, '死卡占着 tag，同一批事永远归不出新卡（wrote=' + r.wrote + '）')
    assert.equal(reasons.includes('已有同族归纳卡'), false, '不该因为一张死卡就跳过：' + reasons)
  } finally { done() }
})

test('K2 三类别宿主噪声行在正文和因果链里都要剔掉', () => {
  const mixed = ['<acp tokens="2.1K" type="text">m00123</acp>', '【陪伴记忆快照】兜底那行', '【你心里惦记的事】B站那条还没回', '主人今天说了一句正经话'].join('\n')
  assert.equal(stripHostNoise(mixed), '主人今天说了一句正经话')
  for (const line of ['2026-11-21 12:00 主人: <acp tokens="2.1K">m1</acp>', '2026-11-21 12:00 主人: 【陪伴记忆快照】x', '2026-11-21 12:00 主人: 【你心里惦记的事】y']) {
    assert.equal(CHAIN_NOISE.test(line), true, '因果链没剔掉：' + line)
  }
  assert.equal(CHAIN_NOISE.test('2026-11-21 12:00 主人: 今天修了回响的折叠账'), false)
})

test('K3 轮转 ops 日志时不会把半行 JSON 留下', () => {
  const lines = Array.from({ length: 30 }, (_, i) => JSON.stringify({ i }))
  const text = lines.join('\n') + '\n{"i":30,"半'
  const out = rotateOpsText(text, 10)
  const kept = out.split('\n').filter(Boolean)
  assert.equal(kept.length, 10)
  for (const row of kept) assert.doesNotThrow(() => JSON.parse(row))
  assert.equal(kept[kept.length - 1], JSON.stringify({ i: 29 }))
})

test('K4 同分卡的顺序不随输入顺序漂移', () => {
  const now = Date.now()
  const mk = (id) => ({ id, kind: 'experience', title: id, body: id, tags: [], created: new Date(now - 86_400_000).toISOString(), last_hit: now, weight: 1.5 })
  const a = rankCards([mk('ccc'), mk('aaa'), mk('bbb')], now).map((c) => c.id)
  const b = rankCards([mk('bbb'), mk('ccc'), mk('aaa')], now).map((c) => c.id)
  assert.deepEqual(a, b)
  assert.deepEqual(a, ['aaa', 'bbb', 'ccc'])
})

test('K5 尾读和全读等价；回忆账按增量读', () => {
  const { store, dir, done } = tempStore()
  try {
    const rows = Array.from({ length: 50 }, (_, i) => 'line-' + i)
    writeFileSync(store.chainPath, rows.join('\n') + '\n')
    assert.deepEqual(tailLines(store.chainPath, 5), rows.slice(-5))
    assert.deepEqual(tailLines(store.chainPath, 500), rows)
    assert.deepEqual(tailLines(join(dir, 'nope.txt'), 5), [])
    // 回忆账：增量读出来的结果必须和全量重算一致
    store.logRehearsal({ id: 'c1', from: 1, to: 2, cue: 'a' })
    store.logRehearsal({ id: 'c1', from: 2, to: 3, cue: 'b' })
    store.logRehearsal({ id: 'c2', from: 1, to: 1.5, cue: 'c' })
    assert.deepEqual([...store.rehearsalsMap()].sort(), [['c1', 2], ['c2', 1]])
    store.logRehearsal({ id: 'c2', from: 1, to: 2, cue: 'd' })
    const full = new Map()
    for (const raw of readFileSync(store.rehearsalPath, 'utf8').split('\n').filter(Boolean)) {
      const e = JSON.parse(raw)
      full.set(e.id, (full.get(e.id) || 0) + 1)
    }
    assert.deepEqual([...store.rehearsalsMap()].sort(), [...full].sort())
  } finally { done() }
})

test('K6 文件被换成目录（读故障）时注入链路不许抛', () => {
  const { store, done } = tempStore()
  try {
    for (const p of [store.chainPath, store.selfNotePath, store.compactionPath]) {
      rmSync(p, { force: true })
      mkdirSync(p)
    }
    assert.deepEqual(store.chainTail(3), [])
    assert.equal(store.chainSize(), 0)
    assert.deepEqual(store.selfNotes(), [])
    assert.equal(store.lastCompaction(''), null)
  } finally { done() }
})

test('K7 created 坏掉时显示「日期不明」，不显示 0 天前', () => {
  const now = Date.parse('2026-11-21T12:00:00Z')
  assert.equal(createdAgeText('不是日期', now), '日期不明')
  assert.equal(createdAgeText('', now), '日期不明')
  assert.equal(createdAgeText(new Date(now - 3 * 86_400_000).toISOString(), now), '3 天前')
})

test('K8 未来 created 的卡不进归纳窗口', () => {
  const { store, done } = tempStore()
  try {
    const now = Date.now()
    for (const i of [1, 2, 3]) {
      store.put({ id: 'future-' + i, kind: 'experience', title: '未来第 ' + i + ' 件', body: '时间戳被写坏发生在三年后的第 ' + i + ' 件事，别让它进这一趟归纳。', tags: ['ws:future'], created: new Date(now + 3 * 365 * 86_400_000).toISOString(), last_hit: now })
    }
    const r = dreamPass(store, { now, lookbackDays: 14, dryRun: false })
    const used = (r.insights || []).flatMap((x) => x.sourceIds || [])
    assert.equal(used.some((id) => String(id).startsWith('future-')), false, '未来的卡进了归纳：' + used.join(','))
    assert.equal(r.wrote, 0)
  } finally { done() }
})

test('K10 containsToken 走缓存后行为不变', () => {
  assert.equal(containsToken('email box', 'ai'), false)
  assert.equal(containsToken('ai box', 'ai'), true)
  assert.equal(containsToken('爱回响', '回响'), true)
  for (let i = 0; i < 3; i++) {
    assert.equal(containsToken('main thing', 'ai'), false)
    assert.equal(containsToken('an ai system', 'ai'), true)
  }
})

test('K11 没有 frontmatter 的卡 last_hit 不再每次读都变', () => {
  const { store, done } = tempStore()
  try {
    const path = join(store.notesDir, 'nofmcard.md')
    writeFileSync(path, '这是一张没有 frontmatter 的老卡，正文就是全部内容。\n')
    const mtime = new Date('2026-09-01T00:00:00Z')
    utimesSync(path, mtime, mtime)
    const a = store.get('nofmcard')
    const b = store.get('nofmcard')
    assert.equal(typeof a.last_hit, 'number')
    assert.equal(a.last_hit, b.last_hit, '两次读的 last_hit 不一样，等于每次读都给自己续命')
    assert.equal(Math.abs(a.last_hit - mtime.getTime()) < 2000, true)
  } finally { done() }
})

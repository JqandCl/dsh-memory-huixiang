import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { HippocampusStore } from '../lib/store.js'
import { renderSnapshot, injectionCover } from '../lib/prompt.js'

const setup = () => {
  const store = new HippocampusStore(mkdtempSync(join(tmpdir(), 'hc-cover-')))
  store.ensure()
  return store
}

const seed = (store, n = 40) => {
  for (let i = 0; i < n; i += 1) {
    store.put({ id: `k${i}`, kind: 'knowledge', source: 'self', tags: ['ws:测试'], title: `测试卡片第${i}号标题`, body: '正文。' })
  }
  return store.all()
}

test('① 封面只报域/条数/最新一张，且不到 200 字', () => {
  const cards = [
    { id: 'c1', title: '主人本名陈璐', tags: ['global:身份'], last_write: 3000 },
    { id: 'c2', title: '回响的注入顺序', tags: ['ws:回响'], last_write: 2000 },
    { id: 'c3', title: '这窗的临时状态', tags: ['sess:状态'], last_write: 1000 },
    { id: 'c4', title: '一张没打标签的卡', tags: [], last_write: 500 },
  ]
  const line = injectionCover(cards, { total: 130 })
  assert.match(line, /记忆封面 · 130 条/)
  assert.match(line, /global 1 · ws 1 · sess 1 · 其他 1/)
  assert.match(line, /最新：主人本名陈璐/)
  assert.ok(line.length < 200, `封面 ${line.length} 字`)
})

test('① 封面模式：目录整块换成一行封面，注入字符明显变少', () => {
  const store = setup()
  const catalog = seed(store)
  const normal = renderSnapshot({ store, catalog, catalogTotal: catalog.length, briefs: [], hot: [], style: 'catalog' })
  const cover = renderSnapshot({ store, catalog, catalogTotal: catalog.length, briefs: [], hot: [], style: 'cover' })
  assert.ok(normal.includes('【记忆目录'), '默认仍给目录')
  assert.match(cover, /【记忆封面 · 40 条】/)
  assert.ok(!cover.includes('【记忆目录'), '封面模式不该再列目录')
  assert.ok(cover.length < normal.length - 500, `封面 ${cover.length} 字 vs 目录 ${normal.length} 字`)
})

test('① 传了 style 就以传的为准：env 被盖过，生产路径永远走这条（保护性，改前就绿）', () => {
  const store = setup()
  const catalog = seed(store, 12)
  const old = process.env.HC_INJECT_STYLE
  try {
    process.env.HC_INJECT_STYLE = 'cover'
    const out = renderSnapshot({ store, catalog, catalogTotal: catalog.length, briefs: [], hot: [], style: 'catalog' })
    assert.ok(out.includes('【记忆目录'), '显式传 catalog 时 env=cover 不该生效')
    assert.ok(!out.includes('【记忆封面'), '显式传 catalog 时不该出现封面行')
  } finally {
    if (old === undefined) delete process.env.HC_INJECT_STYLE
    else process.env.HC_INJECT_STYLE = old
  }
})

test('① 环境变量也能切到封面模式（只在调用方不传 style 时生效，生产路径用不到）', () => {
  const store = setup()
  const catalog = seed(store, 12)
  const old = process.env.HC_INJECT_STYLE
  try {
    process.env.HC_INJECT_STYLE = 'cover'
    const out = renderSnapshot({ store, catalog, catalogTotal: catalog.length, briefs: [], hot: [] })
    assert.match(out, /【记忆封面 · 12 条】/)
  } finally {
    if (old === undefined) delete process.env.HC_INJECT_STYLE
    else process.env.HC_INJECT_STYLE = old
  }
})

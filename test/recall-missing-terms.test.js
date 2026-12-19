// 缺词提示：top1 才带「缺词」，只读，不改分/不写库。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { HippocampusStore } from '../lib/store.js'
import { recallByCue, missingTermsFor } from '../lib/recall.js'
import { apply } from '../index.js'

const fresh = () => {
  const store = new HippocampusStore(mkdtempSync(join(tmpdir(), 'hc-missing-')))
  store.ensure()
  return store
}
const put = (store, over = {}) => {
  store.put({ id: 'm1', kind: 'knowledge', source: 'owner', verify_ref: 'manual:缺词夹具', tags: ['ws:南湖'], title: '南湖面馆', body: '南湖面馆那家店味道不错。', ...over })
  return store.get('m1')
}

test('缺词：top1 列查询实词里卡没出现的词，全命中就不带可选字段，只读', () => {
  const store = fresh()
  put(store)
  const before = JSON.stringify(store.all())
  const r = recallByCue(store, '南湖面馆 加班')
  assert.equal(r.status, 'matched')
  assert.equal(r.items[0].id, 'm1')
  assert.deepEqual(r.items[0].缺词, ['加班'])
  assert.equal(JSON.stringify(store.all()), before, '缺词提示只读，不改库/不加热')
  const hit = recallByCue(store, '南湖面馆')
  assert.equal(hit.status, 'matched')
  assert.equal('缺词' in hit.items[0], false, '全部实词都命中时不带缺词字段')
})

test('缺词：最多 5 个，且不列已命中的词', () => {
  const store = fresh()
  put(store, { title: 'alpha', body: 'alpha。', tags: [] })
  const r = recallByCue(store, 'alpha beta gamma delta epsilon zeta eta theta')
  assert.equal(r.items[0].id, 'm1')
  assert.equal(r.items[0].缺词.length, 5)
  assert.ok(!r.items[0].缺词.includes('alpha'))
})

test('hc_recall 出口透出 top1 缺词，且全命中时不多出字段', async () => {
  const tools = new Map()
  const ctx = { effect: (fn) => fn(), tools: { register: (def) => tools.set(def.name, def) }, on: () => {}, inject: (names, cb) => cb({ effect: (fn) => fn(), systemPrompt: { section: () => {}, context: () => {} } }) }
  await apply(ctx, { dataDir: mkdtempSync(join(tmpdir(), 'hc-missing-plugin-')) })
  const wrote = await tools.get('hc_remember').execute({ kind: 'knowledge', source: 'owner', verify_ref: 'manual:缺词夹具', tags: ['ws:南湖'], title: '南湖面馆', body: '南湖面馆那家店味道不错。' })
  assert.equal(wrote.ok, true)
  const r = await tools.get('hc_recall').execute({ cue: '南湖面馆 加班' })
  assert.equal(r.status, 'matched')
  assert.deepEqual(r.items[0].缺词, ['加班'])
  assert.deepEqual(r.缺词, ['加班'])
  const hit = await tools.get('hc_recall').execute({ cue: '南湖面馆' })
  assert.equal(hit.status, 'matched')
  assert.equal('缺词' in hit.items[0], false)
  assert.equal('缺词' in hit, false)
})

test('缺词：超过 8 个查询词时也要看到后段实词', () => {
  const store = fresh()
  put(store, { title: '北山书店', body: '北山书店。', tags: ['ws:北山'] })
  const r = recallByCue(store, '北山书店 排队')
  assert.equal(r.status, 'matched')
  assert.equal(r.items[0].id, 'm1')
  assert.ok(r.items[0].缺词.includes('排队'), '排队被 keywords 8 词截断，缺词应仍列出来')
})

test('多 cue 合并后只有 top1 项带缺词', async () => {
  const tools = new Map()
  const ctx = { effect: (fn) => fn(), tools: { register: (def) => tools.set(def.name, def) }, on: () => {}, inject: (names, cb) => cb({ effect: (fn) => fn(), systemPrompt: { section: () => {}, context: () => {} } }) }
  await apply(ctx, { dataDir: mkdtempSync(join(tmpdir(), 'hc-missing-multi-')) })
  await tools.get('hc_remember').execute({ kind: 'knowledge', source: 'owner', verify_ref: 'manual:缺词夹具', tags: ['ws:南湖'], title: '南湖面馆', body: '南湖面馆。' })
  await tools.get('hc_remember').execute({ kind: 'knowledge', source: 'owner', verify_ref: 'manual:缺词夹具', tags: ['ws:北山'], title: '北山书店', body: '北山书店。' })
  const r = await tools.get('hc_recall').execute({ cues: ['南湖面馆 加班', '北山书店 加班'] })
  assert.equal(r.status, 'matched')
  assert.ok(r.items.length >= 2)
  assert.ok(r.items.slice(1).every((it) => !('缺词' in it)), '非 top1 卡不带缺词')
  assert.deepEqual(r.缺词, r.items[0].缺词)
})

test('缺词：口语词已由同义标准词覆盖时不算缺词', () => {
  const card = { title: '删除规则', body: '删除文件先挪进 trash', tags: ['ws:规矩'] }
  const missing = missingTermsFor(card, { allKeywords: ['删掉'] })
  assert.deepEqual(missing, [], '删掉 应通过同义词 删除 判定为已覆盖')
})

test('缺词：同义展开不拿单字兜底词误判覆盖', () => {
  const card = { title: '处理流程', body: '处理流程见下。', tags: [] }
  const missing = missingTermsFor(card, { allKeywords: ['住哪'] })
  assert.deepEqual(missing, ['住哪'], '住哪不应因为单字 处 被判已覆盖')
})

test('缺词：同义表显式单字标准词仍算覆盖', () => {
  const card = { title: '吃饭', body: '主人吃饭。', tags: [] }
  const missing = missingTermsFor(card, { allKeywords: ['点菜'] })
  assert.deepEqual(missing, [], '点菜 的同义标准词 吃 是显式配置，应算覆盖')
})

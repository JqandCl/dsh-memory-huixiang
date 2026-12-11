import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, existsSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { HippocampusStore } from '../lib/store.js'
import { recallByCue } from '../lib/recall.js'

const setup = () => {
  const store = new HippocampusStore(mkdtempSync(join(tmpdir(), 'hc-arch-')))
  store.ensure()
  return store
}

test('④ 归档：卡挪出活库、原文保留、指针落 index.jsonl', () => {
  const store = setup()
  store.put({ id: 'a1', kind: 'experience', source: 'owner', verify_ref: 'manual:测试夹具', title: '南湖面馆的阳春面', body: '主人带本鲸去吃过，汤头偏甜。', tags: ['南湖'] })
  assert.equal(store.archive('a1', { reason: '换成新卡' }), true)
  assert.ok(!store.get('a1'), '归档后不该还能当活卡取到')
  const idx = store.archiveIndex()
  assert.equal(idx.length, 1)
  assert.equal(idx[0].id, 'a1')
  assert.match(idx[0].title, /南湖面馆/)
  assert.match(idx[0].summary, /汤头偏甜/)
  const dayDir = idx[0].at ? true : false
  assert.ok(dayDir)
})

test('④ 归档后仍能按标题找回，状态是 archived 不是 matched', () => {
  const store = setup()
  store.put({ id: 'a2', kind: 'experience', source: 'owner', verify_ref: 'manual:测试夹具', title: '西溪湿地的摇橹船', body: '那天下了小雨，船娘唱了一段。', tags: ['西溪'] })
  store.archive('a2')
  const hit = recallByCue(store, '你还记得西溪湿地坐摇橹船那次吗')
  assert.equal(hit.status, 'archived')
  assert.equal(hit.items[0].id, 'a2')
  assert.equal(hit.items[0].archived, true)
})

test('④ 归档指针命中率 ≥90%（10 条各问一次）', () => {
  const store = setup()
  const cases = [
    ['a3', '雁荡山看日出'],
    ['a4', '扬州早茶的三丁包'],
    ['a5', '杭州西湖边骑单车'],
    ['a6', '南京博物院看画'],
    ['a7', '上海外滩吹海风'],
    ['a8', '苏州拙政园喂鱼'],
    ['a9', '镇江锅盖面排队'],
    ['a10', '常州恐龙园坐过山车'],
    ['a11', '无锡鼋头渚看樱花'],
    ['a12', '嘉兴南湖坐船看红船'],
  ]
  for (const [id, title] of cases) {
    store.put({ id, kind: 'experience', source: 'owner', verify_ref: 'manual:测试夹具', title, body: `${title}，值得记一下。`, tags: [] })
    store.archive(id)
  }
  let ok = 0
  const miss = []
  for (const [, title] of cases) {
    const hit = recallByCue(store, `还记得我们去${title}那次吗`)
    if (hit.status === 'archived' && hit.items.length > 0) ok += 1
    else miss.push(title)
  }
  assert.ok(ok / cases.length >= 0.9, `指针命中率 ${ok}/${cases.length}，漏了：${miss.join('、')}`)
})

test('④ 归档兜底不放过不相干的负样本', () => {
  const store = setup()
  store.put({ id: 'a13', kind: 'experience', source: 'owner', verify_ref: 'manual:测试夹具', title: '南湖面馆的阳春面', body: '汤头偏甜。', tags: [] })
  store.archive('a13')
  const hit = recallByCue(store, '我平时用的洗发水是什么牌子')
  assert.equal(hit.status, 'not_found')
})

test('④ 写前往返校验：标题换行压平、正文去首尾空白、kind/source 补默认值', () => {
  const store = setup()
  const out = store.put({ id: 'w1', title: '第一行\n第二行', body: '  正文  ', tags: ['global:x'] })
  assert.equal(out.kind, 'experience')
  assert.equal(out.source, 'self')
  assert.equal(out.body, '正文')
  assert.match(out.title, /第一行 ⏎ 第二行/)
  const back = store.get('w1')
  assert.equal(back.title, out.title)
  assert.equal(back.kind, 'experience')
  assert.deepEqual(back.tags, ['global:x'])
})

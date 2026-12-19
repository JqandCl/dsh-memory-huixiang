import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
const PLUGIN = process.env.HC_PLUGIN || fileURLToPath(new URL('..', import.meta.url))
const { HippocampusStore } = await import(join(PLUGIN, 'lib/store.js'))

const SCRIPT = fileURLToPath(new URL('../scripts/hc-starmap.mjs', import.meta.url))

test('星图生成：卡文本含 $ 特殊替换记号不会破坏 HTML；默认目录尊重 DSH_HOME/huixiang', () => {
  const dir = mkdtempSync(join(tmpdir(), 'hc-starmap-'))
  try {
    const root = join(dir, '.dsh')
    const dataDir = join(root, 'huixiang')
    const store = new HippocampusStore(dataDir)
    store.ensure()
    store.put({ id: 'm-dollar', kind: 'knowledge', source: 'self', verify_ref: 'manual:星图夹具', title: "报价 $' 结尾", body: "正文 $& 和 $$ 以及 $'", weight: 1 })
    const outDir = join(dir, 'out')
    const r = spawnSync(process.execPath, [SCRIPT, '--out-dir', outDir], { encoding: 'utf8', env: { ...process.env, DSH_HOME: root } })
    assert.equal(r.status, 0, r.stderr)
    const html = readFileSync(join(outDir, 'starmap.html'), 'utf8')
    assert.ok(html.includes("报价 $'"), 'HTML 内嵌 JSON 应保留卡文本的 $ 特殊记号')
    const data = JSON.parse(readFileSync(join(outDir, 'data.json'), 'utf8'))
    assert.equal(data.nodes.length, 1, '默认数据目录应落在 DSH_HOME/huixiang/notes')
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('星图生成：数值 last_hit、本地日界死卡、U+2028/U+2029 转义', () => {
  const dir = mkdtempSync(join(tmpdir(), 'hc-starmap-time-'))
  try {
    const root = join(dir, '.dsh')
    const dataDir = join(root, 'huixiang')
    const store = new HippocampusStore(dataDir)
    store.ensure()
    store.put({ id: 'm-last', kind: 'knowledge', source: 'self', verify_ref: 'manual:星图夹具', title: '数值 last_hit', body: '正文', weight: 1 })
    const cardPath = join(dataDir, 'notes', 'm-last.md')
    const raw = readFileSync(cardPath, 'utf8').replace(/^last_hit: .*$/m, 'last_hit: 1700000000000')
    writeFileSync(cardPath, raw)
    const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Shanghai' })
    store.put({ id: 'm-valid', kind: 'knowledge', source: 'self', verify_ref: 'manual:星图夹具', title: '今日有效', body: '正文', weight: 1, valid_until: today })
    store.put({ id: 'm-sep', kind: 'knowledge', source: 'self', verify_ref: 'manual:星图夹具', title: '分隔符', body: '正文', weight: 1 })
    const sepPath = join(dataDir, 'notes', 'm-sep.md')
    writeFileSync(sepPath, readFileSync(sepPath, 'utf8').replace(/^title: .*$/m, 'title: 分隔\u2028\u2029符'))
    const outDir = join(dir, 'out')
    const r = spawnSync(process.execPath, [SCRIPT, '--out-dir', outDir], { encoding: 'utf8', env: { ...process.env, DSH_HOME: root, TZ: 'Asia/Shanghai' } })
    assert.equal(r.status, 0, r.stderr)
    const data = JSON.parse(readFileSync(join(outDir, 'data.json'), 'utf8'))
    const last = data.nodes.find((n) => n.id === 'm-last')
    assert.equal(last.last_hit, 1700000000000, '数值型 last_hit 应按毫秒数字读取')
    const valid = data.nodes.find((n) => n.id === 'm-valid')
    assert.equal(valid.dead, false, 'valid_until 纯日期应按本机时区日终过期')
    assert.ok(!valid.deadReasons.includes('expired'))
    const html = readFileSync(join(outDir, 'starmap.html'), 'utf8')
    assert.ok(!html.includes('\u2028'), 'HTML 内嵌 JSON 不应保留裸 U+2028')
    assert.ok(!html.includes('\u2029'), 'HTML 内嵌 JSON 不应保留裸 U+2029')
    assert.ok(html.includes('\\u2028'))
    assert.ok(html.includes('\\u2029'))
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('星图：superseded_by 图边端点与 evidence from/to 一致，字段归属另记', () => {
  const dir = mkdtempSync(join(tmpdir(), 'hc-starmap-dir-'))
  try {
    const dataDir = join(dir, 'data')
    const store = new HippocampusStore(dataDir)
    store.ensure()
    store.put({ id: 'old', kind: 'knowledge', source: 'self', title: '旧卡', body: '旧正文', superseded_by: 'new' })
    store.put({ id: 'new', kind: 'knowledge', source: 'self', title: '新卡', body: '新正文' })
    const outDir = join(dir, 'out')
    const r = spawnSync(process.execPath, [SCRIPT, '--data-dir', join(dataDir, 'notes'), '--out-dir', outDir], { encoding: 'utf8' })
    assert.equal(r.status, 0, r.stderr)
    const data = JSON.parse(readFileSync(join(outDir, 'data.json'), 'utf8'))
    const e = data.edges.find((x) => x.field === 'superseded_by')
    assert.ok(e, '应生成 superseded_by 边')
    assert.equal(e.source, 'new')
    assert.equal(e.target, 'old')
    assert.equal(e.evidence.fromId, e.source)
    assert.equal(e.evidence.toId, e.target)
    assert.equal(e.evidence.fieldOwnerId, 'old')
    assert.equal(e.evidence.fieldTargetId, 'new')
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('星图：pinned/conflict 兼容 1/TRUE 布尔写法', () => {
  const dir = mkdtempSync(join(tmpdir(), 'hc-starmap-bool-'))
  try {
    const dataDir = join(dir, 'data')
    const store = new HippocampusStore(dataDir)
    store.ensure()
    store.put({ id: 'm-bool', kind: 'knowledge', source: 'self', verify_ref: 'manual:星图夹具', title: '布尔', body: '正文', weight: 1, pinned: true, conflict: true })
    const p = join(dataDir, 'notes', 'm-bool.md')
    let raw = readFileSync(p, 'utf8')
    raw = raw.replace(/^pinned: .*$/m, 'pinned: 1').replace(/^conflict: .*$/m, 'conflict: TRUE')
    writeFileSync(p, raw)
    const outDir = join(dir, 'out')
    const r = spawnSync(process.execPath, [SCRIPT, '--data-dir', join(dataDir, 'notes'), '--out-dir', outDir], { encoding: 'utf8' })
    assert.equal(r.status, 0, r.stderr)
    const data = JSON.parse(readFileSync(join(outDir, 'data.json'), 'utf8'))
    const n = data.nodes.find((x) => x.id === 'm-bool')
    assert.equal(n.pinned, true)
    assert.equal(n.conflict, true)
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('星图：中心名字默认回响，--soul-name 可覆盖', () => {
  const dir = mkdtempSync(join(tmpdir(), 'hc-starmap-soul-'))
  try {
    const dataDir = join(dir, 'data')
    const store = new HippocampusStore(dataDir)
    store.ensure()
    store.put({ id: 'm-soul', kind: 'knowledge', source: 'self', verify_ref: 'manual:星图夹具', title: '名字测试', body: '正文', weight: 1 })
    const out1 = join(dir, 'out-default')
    const env = { ...process.env, DSH_HOME: join(dir, '.dsh') }
    const r1 = spawnSync(process.execPath, [SCRIPT, '--data-dir', join(dataDir, 'notes'), '--out-dir', out1], { encoding: 'utf8', env })
    assert.equal(r1.status, 0, r1.stderr)
    const d1 = JSON.parse(readFileSync(join(out1, 'data.json'), 'utf8'))
    assert.equal(d1.soulName, '回响')
    const h1 = readFileSync(join(out1, 'starmap.html'), 'utf8')
    assert.ok(h1.includes('const SOUL_NAME = DATA.soulName || "回响";'))
    assert.ok(!h1.includes('fillText("鲸玘"'))

    const out2 = join(dir, 'out-custom')
    const r2 = spawnSync(process.execPath, [SCRIPT, '--data-dir', join(dataDir, 'notes'), '--out-dir', out2, '--soul-name', '鲸玘'], { encoding: 'utf8', env })
    assert.equal(r2.status, 0, r2.stderr)
    const d2 = JSON.parse(readFileSync(join(out2, 'data.json'), 'utf8'))
    assert.equal(d2.soulName, '鲸玘')
    const h2 = readFileSync(join(out2, 'starmap.html'), 'utf8')
    assert.ok(h2.includes('"soulName":"鲸玘"'))
    assert.ok(!h2.includes('fillText("鲸玘"'))

    const out3 = join(dir, 'out-config')
    mkdirSync(join(dir, '.dsh'), { recursive: true })
    writeFileSync(join(dir, '.dsh', 'starmap.json'), JSON.stringify({ soulName: '鲸玘' }))
    const r3 = spawnSync(process.execPath, [SCRIPT, '--data-dir', join(dataDir, 'notes'), '--out-dir', out3], { encoding: 'utf8', env })
    assert.equal(r3.status, 0, r3.stderr)
    const d3 = JSON.parse(readFileSync(join(out3, 'data.json'), 'utf8'))
    assert.equal(d3.soulName, '鲸玘')
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

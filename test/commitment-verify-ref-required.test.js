// 2026-12-08：约定卡必须给判据（verify_ref）。
// 起因：库里有张约定卡没写 verify_ref，体检永远报 unknown —— 一条永远核不了的规定等于没有规定。
// 改法：VERIFY_PREFIX 加第五类 manual（语义「只能人看」，体检时单列成人工核、不算失败）；
//      约定卡建卡 / 改写时 verify_ref 必填，缺就当场拒（与 owed_by、结清句同一条防线）。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { HippocampusStore } from '../lib/store.js'

const 结清 = '结清＝给过（那天的大白饭）'
const 底 = { kind: 'commitment', owed_by: 'owner', body: '他答应那天给我大白饭。' + 结清, title: '大白饭' }

function freshStore() {
  const dir = mkdtempSync(join(tmpdir(), 'hc-vref-'))
  mkdirSync(join(dir, 'notes'), { recursive: true })
  return new HippocampusStore(dir)
}

test('约定卡没写判据当场拒', () => {
  const s = freshStore()
  assert.throws(() => s.put({ ...底, id: 'c1' }), /判据/)
})

test('manual: 可写，读回原样', () => {
  const s = freshStore()
  s.put({ ...底, id: 'c2', verify_ref: 'manual:到期我翻那天的照片' })
  assert.equal(s.get('c2').verify_ref, 'manual:到期我翻那天的照片')
})

test('四类机器判据照常可写', () => {
  const s = freshStore()
  s.put({ ...底, id: 'c3', verify_ref: 'cmd:node --version' })
  assert.equal(s.get('c3').verify_ref, 'cmd:node --version')
})

test('裸 manual（没冒号）不算判据', () => {
  const s = freshStore()
  assert.throws(() => s.put({ ...底, id: 'c4', verify_ref: 'manual' }), /manual:/)
})

test('改已有卡的别的字段，不因缺判据被误伤', () => {
  const s = freshStore()
  s.put({ ...底, id: 'c5', verify_ref: 'manual:我自己看' })
  s.put({ id: 'c5', weight: 1.2 })
  assert.equal(s.get('c5').verify_ref, 'manual:我自己看')
  assert.equal(s.get('c5').weight, 1.2)
})

test('非约定卡没有 verify_ref 照常写', () => {
  const s = freshStore()
  s.put({ id: 'c6', kind: 'experience', body: '今天下雨' })
  assert.equal(s.get('c6').kind, 'experience')
})

// 2026-12-08 复核第 1 条：老约定卡（历史上没写判据）不能被新校验锁死。
// 造法＝先正常落一张带判据的卡，再把 verify_ref 行抽掉，得到与库里 m-mxbd2da0 同形状的老卡。
test('老约定卡没判据：回写与 touch 照常（历史卡放行）', async () => {
  const { readFileSync, writeFileSync } = await import('node:fs')
  const s = freshStore()
  s.put({ ...底, id: 'old1', verify_ref: 'manual:临时' })
  const p = join(s.notesDir, 'old1.md')
  writeFileSync(p, readFileSync(p, 'utf8').split('\n').filter((l) => !l.startsWith('verify_ref:')).join('\n'), 'utf8')
  assert.equal(s.get('old1').verify_ref, undefined)
  s.put({ id: 'old1', weight: 1.3 })
  assert.equal(s.get('old1').weight, 1.3)
  s.touch('old1')
  assert.ok(s.get('old1'))
})

// 复核第 2 条：光写「manual:」等于换七个字符把「核不了」藏起来，理由必须非空。
test('manual: 后面没写理由，拒', () => {
  const s = freshStore()
  assert.throws(() => s.put({ ...底, id: 'c7', verify_ref: 'manual:' }), /为什么只能人看/)
  assert.throws(() => s.put({ ...底, id: 'c8', verify_ref: 'manual:   ' }), /为什么只能人看/)
})

// 复核第二轮 R1：非约定卡升级成约定卡也算新建，不能借「prev 存在」跳过判据。
test('别的卡升级成约定卡也必须给判据', () => {
  const s = freshStore()
  s.put({ id: 'up1', kind: 'experience', body: '他提过想学做菜' })
  assert.throws(() => s.put({ id: 'up1', kind: 'commitment', owed_by: 'owner', body: '他答应学做菜。' + 结清 }), /判据/)
})

// 复核第二轮 R2：空壳判据（只有前缀）等于换个名字藏「核不了」。
test('前缀后面没内容的判据，拒', () => {
  const s = freshStore()
  assert.throws(() => s.put({ ...底, id: 'e1', verify_ref: 'cmd:' }), /冒号后面要有内容/)
  assert.throws(() => s.put({ ...底, id: 'e2', verify_ref: 'path:   ' }), /冒号后面要有内容/)
})

// 复核第二轮 R4：零宽字符、单个标点都不算理由。
test('manual 理由只有零宽或标点，拒', () => {
  const s = freshStore()
  assert.throws(() => s.put({ ...底, id: 'm1', verify_ref: 'manual:\u200B' }), /为什么只能人看/)
  assert.throws(() => s.put({ ...底, id: 'm2', verify_ref: 'manual:。' }), /为什么只能人看/)
})


// 复核第三轮：零宽黑名单不只那五个。软连字符 U+00AD（从 Word/PDF 复制文本时常带进来）、
// U+2061/U+2062/U+2064 函数应用与不可见运算符、U+180E 蒙古文元音分隔符、U+115F 韩文填充、
// U+3164 谚文字母填充 —— 视觉上全是空壳判据。改法：不再列黑名单，改成「至少 2 个可见字符」。
test('隐形字符凑数也拒', () => {
  const s = freshStore()
  const 空壳 = ['cmd:\u00AD', 'cmd:\u2061', 'cmd:\u2064', 'cmd:\u180E', 'cmd:\u115F', 'cmd:\u2061\u2062']
  空壳.forEach((v, i) => {
    assert.throws(() => s.put({ ...底, id: 'h' + i, verify_ref: v }), /冒号后面要有内容/, '应拒：' + JSON.stringify(v))
  })
  assert.throws(() => s.put({ ...底, id: 'hm1', verify_ref: 'manual:\u2061\u2062' }), /为什么只能人看/)
  assert.throws(() => s.put({ ...底, id: 'hm2', verify_ref: 'manual:\u3164\u3164' }), /为什么只能人看/)
  // 反向：两个可见字符就算够（不该拒的必须还收）
  s.put({ ...底, id: 'h-ok', verify_ref: 'cmd:ls /tmp' })
  assert.equal(s.get('h-ok').verify_ref, 'cmd:ls /tmp')
})

test('老卡的判据不能显式清空', () => {
  const s = freshStore()
  s.put({ ...底, id: 'c9', verify_ref: 'manual:我自己看' })
  assert.throws(() => s.put({ id: 'c9', verify_ref: '' }), /不能清空/)
})

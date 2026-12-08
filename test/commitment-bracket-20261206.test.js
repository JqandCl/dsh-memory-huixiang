// 约定行结清句括号配对（2026-12-06，病灶单 T1–T8）
//
// 病灶：lib/prompt.js:162 旧取句正则 /结清＝[^，。；\n]{2,30}/ 会在括号里的全角逗号处断，
// 渲染出「结清＝做过（回响体检目录里有 2026-12-06.md」这种 1 开 0 闭的半句；
// 再加 :187 / :202 / :200 三处 truncate 纯 slice，也会切在括号中间。
// 两条不变式：①渲染行里括号必须配对 ②省略号必须是字段最后一个字符。
// T5 / T6 是反向检查（修完必须还绿），其余六条在旧码上必须红。
import test from 'node:test'
import assert from 'node:assert/strict'
import { renderSnapshot } from '../lib/prompt.js'

process.env.TZ = 'Asia/Shanghai'
const NOW = Date.parse('2026-12-06T00:00:00.000Z')
const 卡 = (id, body, 额外 = {}) => ({ id, kind: 'commitment', verify_ref: 'manual:测试夹具', owed_by: 'self', title: '约定 ' + id, body, created: '2026-11-01T00:00:00.000Z', ...额外 })
const stubStore = () => ({
  persona: () => ({ base: '底色一行。', state: '状态一行。' }),
  chainTail: () => [], selfNotes: () => [], lastCompaction: () => null, all: () => [],
})
const 注入 = (list) => renderSnapshot({
  store: stubStore(), hot: [], briefs: [], catalog: [], catalogTotal: 0, totalCards: list.length,
  chainLines: 12, now: NOW, compressionLog: '/tmp/hc-no-such-compression-log', unfinished: list,
})
const 深 = (s) => {
  let d = 0
  for (const ch of s) {
    if (ch === '（' || ch === '(') d++
    else if (ch === '）' || ch === ')') d = Math.max(0, d - 1)
  }
  return d
}
// 取出这张卡那一行（找 id 之外的锚：用 title 里的 id 不行，行里不带 id ⇒ 用正文里的独有词找）
const 行内 = (text, 锚) => {
  const 行 = text.split('\n').find((l) => l.includes(锚)) || ''
  assert.ok(行, '前置：没找到含「' + 锚 + '」的行；实际注入：\n' + text)
  return 行
}

test('T1 括号里有全角逗号：结清句整句完整、配对、只出现 1 次', () => {
  const body = '他答应补跑影子快照。结清＝做过（回响体检目录里有 2026-12-06.md）'
  const text = 注入([卡('t1', body)])
  const 行 = 行内(text, '约定 t1')
  assert.ok(行.includes('结清＝做过（回响体检目录里有 2026-12-06.md）'), '结清句应完整带闭合括号；实际行：' + 行)
  assert.equal(深(行), 0, '整行括号必须配对；实际行：' + 行)
  assert.equal((行.match(/结清＝/g) || []).length, 1, '结清句只许出现一次；实际行：' + 行)
})

test('T2 括号内无逗号但整句超 24 字：截断后括号仍配对', () => {
  const body = '他答应了。结清＝做过（回响体检目录里那份 2026-12-06.md 已补跑并挂进值守清单里了）'
  const text = 注入([卡('t2', body)])
  const 行 = 行内(text, '约定 t2')
  assert.equal(深(行), 0, '截断后括号必须配对；实际行：' + 行)
  assert.ok(!/…[^｜\s]/.test(行), '省略号必须是字段最后一个字符；实际行：' + 行)
})

test('T3 正文里自带竖线：不吞「｜」后面的字段', () => {
  const body = '结清＝做过｜这张卡还写了别的备注，不该被当成结清句'
  const text = 注入([卡('t3', body, { title: 'T3 卡' })])
  const 行 = 行内(text, 'T3 卡')
  assert.ok(!行.includes('还写了别的备注'), '结清句不该吃掉竖线后的内容；实际行：' + 行)
  assert.ok(行.includes('结清＝做过'), '结清句本身要在；实际行：' + 行)
})

test('T4 首句就是结清句：只出现 1 次、完整、不被 :202 切坏', () => {
  const body = '结清＝做过（回响体检目录里有 2026-12-06.md，值守第 ⑦ 步）。后面还有一句。'
  const text = 注入([卡('t4', body, { title: '' })])
  const 行 = 行内(text, '结清＝做过')
  assert.equal((行.match(/结清＝/g) || []).length, 1, '结清句只许出现一次；实际行：' + 行)
  assert.ok(行.includes('（回响体检目录里有 2026-12-06.md，值守第 ⑦ 步）'), '括号内容不许被切；实际行：' + 行)
  assert.equal(深(行), 0, '整行括号必须配对；实际行：' + 行)
})

test('T5 顿号不算分隔符（反向检查，修完必须还绿）', () => {
  const body = '结清＝核过 A、B 两处'
  const text = 注入([卡('t5', body)])
  const 行 = 行内(text, '核过')
  assert.ok(行.includes('结清＝核过 A、B 两处'), '顿号必须保留；实际行：' + 行)
})

test('T6 没有结清句（反向检查，修完必须还绿）', () => {
  const text = 注入([卡('t6', '只有一句普通正文。', { title: '' })])
  const 行 = 行内(text, '普通正文')
  assert.ok(!行.includes('结清＝'), '没有结清句就不该造一个；实际行：' + 行)
  assert.equal(深(行), 0, '整行括号必须配对；实际行：' + 行)
})

test('T7 半角括号：同样配对', () => {
  const body = '结清＝做过 (ab，cd，ef)'
  const text = 注入([卡('t7', body)])
  const 行 = 行内(text, '做过')
  assert.ok(行.includes('(ab，cd，ef)'), '半角括号内容应完整；实际行：' + 行)
  assert.equal(深(行), 0, '整行括号必须配对（全角半角同算）；实际行：' + 行)
})

test('T8「上次：」里的括号不被切半（:200 已一并换 平衡截）', () => {
  const note = '上次：核过（两处都通，第三处还在等人回话，等回来再核一遍才算了结）'
  const text = 注入([卡('t8', '结清＝做过', { status_note: note })])
  const 行 = 行内(text, '上次：')
  assert.equal(深(行), 0, '「上次：」那段括号必须配对；实际行：' + 行)
  assert.ok(!/…[^｜\s]/.test(行), '省略号必须是字段最后一个字符；实际行：' + 行)
})

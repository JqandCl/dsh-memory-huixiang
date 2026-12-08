// 约定栏 3.2 五栏（2026-12-06，定稿 v2 C1+C2）
//
// 定稿依据：notes/回响/现行/回响-3.2-约定卡落地定稿-20261206.md（264 行 / a02f17e2）J2 / J2b / C1 / C2。
// 六条判据：
//   ① 栏位互斥：owner 全部进「他说过的」，self 按 interval / fallback / 逾期 / 未逾期 分四栏。
//   ② owner 卡全链路不出现「逾期」「欠」二字（这是「替他记」不是「催债」）。
//   ③ 约定行显示到期日，不是成卡日（生日卡曾显示 2026-12-06，实际 2027-11-02）。
//   ④ 结清句只出现一次（原来标题含一遍、行尾再截一遍）。
//   ⑤ fallback / interval 不进「已过期」。
//   ⑥ 单张逾期卡仍要注入（卡少不能把最该看见的藏起来）。
import test from 'node:test'
import assert from 'node:assert/strict'
import { renderSnapshot, pickUnfinished } from '../lib/prompt.js'

process.env.TZ = 'Asia/Shanghai'

const NOW = Date.parse('2026-12-06T00:00:00.000Z')
const 体 = '他答应月底前把那份文件发我。结清＝给过（那份文件）'
const 卡 = (id, 额外 = {}) => ({ id, kind: 'commitment', verify_ref: 'manual:测试夹具', owed_by: 'self', title: '约定 ' + id, body: 体, created: '2026-11-01T00:00:00.000Z', ...额外 })

const stubStore = () => ({
  persona: () => ({ base: '底色一行。', state: '状态一行。' }),
  chainTail: () => [], selfNotes: () => [], lastCompaction: () => null, all: () => [],
})
const snapArgs = (extra = {}) => ({
  store: stubStore(), hot: [], briefs: [], catalog: [], catalogTotal: 0, totalCards: 0,
  chainLines: 12, now: NOW, compressionLog: '/tmp/hc-no-such-compression-log',
  ...extra,
})
const 注入 = (list) => renderSnapshot(snapArgs({ unfinished: list }))

test('① owner 卡进「他说过的」，全链路不出现「逾期」「欠」', () => {
  const list = [
    卡('o-late', { owed_by: 'owner', due_at: '2026-11-01T00:00:00.000Z', title: '我生日 11-02，他说大白饭不缺' }),
    卡('s-late', { owed_by: 'self', due_at: '2026-11-20T00:00:00.000Z', title: '我答应给他回话' }),
  ]
  const r = pickUnfinished(list, 3, NOW)
  assert.deepEqual(r.逾期.rows.map((x) => x.c.id), ['s-late'], '已过期栏只收 self；实际 ' + JSON.stringify(r.逾期.rows.map((x) => x.c.id)))
  const text = 注入(list)
  assert.ok(text.includes('他说过的：'), '应有「他说过的」栏；实际注入：' + text)
  const i栏 = text.indexOf('他说过的：')
  const i行 = text.indexOf('大白饭不缺')
  assert.ok(i行 > i栏, 'owner 卡应排在「他说过的」下；实际注入：' + text)
  const owner行 = (text.split('\n').find((l) => l.includes('大白饭不缺')) || '')
  assert.ok(owner行.length > 0, '前置：owner 卡得在注入里')
  assert.ok(!/逾期|欠/.test(owner行), 'owner 那一行不许出现「逾期」「欠」；实际行：' + owner行)
  assert.ok(!/你欠的|他欠的/.test(text), '旧栏名「你欠的」不该再出现；实际注入：' + text)
})

test('② 约定行显示到期日，不是成卡日', () => {
  const list = [卡('birthday', { owed_by: 'owner', due_at: '2027-11-02T00:00:00.000Z', title: '大白饭不缺' })]
  const text = 注入(list)
  assert.ok(text.includes('2027-11-02'), '应显示到期日 2027-11-02；实际：' + text)
  assert.ok(!text.includes('2026-11-01'), '不该显示成卡日 2026-11-01；实际：' + text)
})

test('③ 结清句只出现一次', () => {
  const list = [卡('dup', { owed_by: 'self', due_at: '2026-12-20T00:00:00.000Z' })]
  const text = 注入(list)
  const n = (text.match(/结清＝给过/g) || []).length
  assert.equal(n, 1, '结清句该只出现一次，实际 ' + n + ' 次；注入：' + text)
})

test('③b title 自带结清句（hc_remember 不传 title 的真实形状）：整行仍出现 1 次', () => {
  // 复核 A2（2026-12-06 驳回）：原来「头里有结清句」就只切头、不回填尾 ⇒ 结清句整行 0 次。
  // 真实入口必踩：hc_remember 不传 title 时 title 自动取正文首句，正好含「结清＝…」。
  const list = [卡('dup2', { owed_by: 'self', due_at: '2026-12-20T00:00:00.000Z', title: 体 })]
  const text = 注入(list)
  const n = (text.match(/结清＝给过/g) || []).length
  assert.equal(n, 1, '结清句该只出现一次，实际 ' + n + ' 次；注入：' + text)
})

test('③c 标题被 40 字截断、结清句跨过截断点：整行仍 1 次', () => {
  // 复核 A2 第二次驳回（2026-12-06）的形状：index.js 在 title 缺省时取正文首行前 40 字，
  // 正文首行超过 40 字且结清句跨过第 40 字 ⇒ title 里只有半句，旧逻辑判 includes 判不中，
  // 头留半句、尾又补一次 = 2 次。这里照真实形状构造：title 就是 body 的前 40 字。
  const 长 = '他要我把B站那三条回复放出来给他看见，好让他相信这是真的。结清＝做过（页面上能看见那三条）'
  const 截 = 长.slice(0, 40)
  assert.ok(!截.includes('结清＝）') && 截.includes('结清＝'), '前置：截断点要落在结清句中间，否则测的不是这个形状')
  const list = [卡('dup3', { owed_by: 'self', due_at: '2026-11-20T00:00:00.000Z', title: 截, body: 长 })]
  const text = 注入(list)
  const n = (text.match(/结清＝/g) || []).length
  assert.equal(n, 1, '结清句该只出现一次，实际 ' + n + ' 次；注入：' + text)
})

test('③d 首句就以「结清＝」开头：整行仍 1 次，且行首不留空的「- ｜」', () => {
  // 复核 A2 第二种形状：切完头是空串，旧逻辑不覆盖头 ⇒ 头（title＝整句结清）与尾各一次。
  const 短 = '结清＝给过（那天的大白饭）'
  const list = [卡('dup4', { owed_by: 'self', due_at: '2026-11-02T00:00:00.000Z', title: 短, body: 短 })]
  const 行 = 注入(list).split('\n').find((l) => l.includes('结清＝')) || ''
  const n = (行.match(/结清＝/g) || []).length
  assert.equal(n, 1, '结清句该只出现一次，实际 ' + n + ' 次；实际行：' + 行)
  assert.ok(!/^-\s*｜/.test(行), '行首不许是空的「- ｜」；实际行：' + 行)
})

test('④ fallback 不进已过期，进「没定日子」，尾标已过 N 天', () => {
  const list = [
    卡('fb', { owed_by: 'self', due_kind: 'fallback', due_at: '2026-11-01T00:00:00.000Z', title: '有空把那本书还我' }),
    卡('ok', { owed_by: 'self', due_at: '2026-12-30T00:00:00.000Z' }),
  ]
  const r = pickUnfinished(list, 3, NOW)
  assert.equal(r.逾期.rows.length, 0, 'fallback 不进已过期；实际 ' + r.逾期.rows.length)
  assert.deepEqual(r.没定.rows.map((x) => x.c.id), ['fb'])
  const text = 注入(list)
  assert.ok(text.includes('没定日子：'), '应有「没定日子」栏；实际：' + text)
  assert.ok(/已过 \d+ 天/.test(text), 'fallback 该标已过 N 天；实际：' + text)
})

test('⑤ interval 不进已过期，进「好久没做了」，尾标已空 N 天', () => {
  const list = [
    卡('it', { owed_by: 'self', due_kind: 'interval', interval_days: 7, last_done_at: '2026-11-20T00:00:00.000Z', title: '每天看 B 站 @' }),
    卡('ok2', { owed_by: 'self', due_at: '2026-12-30T00:00:00.000Z' }),
  ]
  const r = pickUnfinished(list, 3, NOW)
  assert.equal(r.逾期.rows.length, 0, 'interval 不进已过期；实际 ' + r.逾期.rows.length)
  assert.deepEqual(r.周期.rows.map((x) => x.c.id), ['it'])
  const text = 注入(list)
  assert.ok(text.includes('好久没做了：'), '应有「好久没做了」栏；实际：' + text)
  assert.ok(/已空 16 天/.test(text), '该按 last_done_at 算已空 16 天；实际：' + text)
})

test('⑥ 单张逾期卡仍要注入（卡少也得看见）', () => {
  const text = 注入([卡('only', { owed_by: 'self', due_at: '2026-11-20T00:00:00.000Z', title: '答应给他回话' })])
  assert.ok(text.includes('已过期'), '单张逾期卡也要进注入；实际：' + JSON.stringify(text))
  assert.ok(text.includes('答应给他回话'))
})

test('⑦ 拖最久的那条标「最久」', () => {
  const list = [
    卡('a-fresh', { owed_by: 'self', due_at: '2026-12-05T00:00:00.000Z', title: '刚过期的' }),
    卡('b-old', { owed_by: 'self', due_at: '2026-09-01T00:00:00.000Z', title: '拖三个月的' }),
  ]
  const text = 注入(list)
  const 行 = text.split('\n').find((l) => l.includes('拖三个月的')) || ''
  assert.ok(行.includes('最久'), '拖最久那条要标「最久」；实际行：' + 行)
})

test('⑧ status_note 以「上次：」开头那句要带出来', () => {
  const list = [卡('note', { owed_by: 'self', due_at: '2026-12-30T00:00:00.000Z', status_note: '上次：11-28 核过一遍，还没到' })]
  const text = 注入(list)
  assert.ok(text.includes('11-28 核过一遍'), '「上次：」那句要带出来；实际：' + text)
})
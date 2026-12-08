// 3.1（2026-12-05 主人定）：约定卡到期、履约第五词。
// 口径三条：
//   ① 到期按「答应那一刻」算 100 天，存到毫秒 ISO（显示层只到天，在 lib/prompt.js 那边）。
//   ② due_at 复用 valid_until 会出事：valid_until 到期由 isDead 静默清出检索，due_at 到期只是记成逾期。
//   ③ 兑现是第五个 status_note 词——前四词全是「没做到」，结清时 status=done 配「食言:」自相矛盾。
// 改前红（实测，不是推的）：本文件在改前 lib/store.js（md5 3c2551a2）上跑，①②④⑥ 四条红，③⑤ 保护性绿。
// 注：② 必须带「磁盘上真有 due_at 行」这条断言才在改前红——只比 put 返回值会假绿：
// norm 是 {...merged} 展出来的，传入的 due_at 被带了过去，磁盘上根本没写这一行（2026-12-05 复核 H 驳回，
// 它按「必红」推的、我按实测写的，两条只在补了磁盘断言后才对齐——改测试不是改注释去迎合）。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { HippocampusStore } from '../lib/store.js'

const 结清 = '结清＝看过（一起看完一次大鱼海棠）'
const DAY = 86400000

function freshStore() {
  const dir = mkdtempSync(join(tmpdir(), 'hc-due-'))
  const notes = join(dir, 'notes')
  mkdirSync(notes, { recursive: true })
  return { store: new HippocampusStore(dir), notes }
}

const 约定 = (over = {}) => ({
  id: 'commit-due-1',
  kind: 'commitment', verify_ref: 'manual:测试夹具',
  owed_by: 'self',
  title: '陪他看完大鱼海棠',
  body: '我答应陪他一起看完。' + 结清,
  ...over,
})

test('到期①：commitment 卡不传 due_at，落盘自带 created + 100 天', () => {
  const { store, notes } = freshStore()
  const saved = store.put(约定())
  assert.ok(saved.due_at, 'commitment 卡落盘后应有 due_at；实际没有：' + JSON.stringify(Object.keys(saved)))
  const gap = Date.parse(saved.due_at) - Date.parse(saved.created)
  assert.equal(gap, 100 * DAY,
    'due_at 应等于 created + 100 天；实际相差 ' + (gap / DAY) + ' 天'
    + '（created=' + saved.created + ' due_at=' + saved.due_at + '）')
  const onDisk = readFileSync(join(notes, 'commit-due-1.md'), 'utf8')
  assert.match(onDisk, /^due_at: \d{4}-\d{2}-\d{2}T/m, '磁盘上应有一行 due_at；实际文件头：' + onDisk.split('\n').slice(0, 8).join(' | '))
})

test('到期②：显式给了 due_at 就不重算（延期＝重新答应，不是把旧日子往后挪）', () => {
  const { store, notes } = freshStore()
  const 手写 = '2027-03-01T00:00:00.000Z'
  const saved = store.put(约定({ due_at: 手写 }))
  assert.equal(saved.due_at, 手写,
    '显式 due_at 被覆盖了：写 ' + 手写 + '，读回 ' + saved.due_at + '（补算逻辑该只在缺值时动手）')
  // 光比返回值不够（2026-12-05 复核 H）：norm 展开 merged 会把传入值带出来，磁盘上不写也照样相等。
  const onDisk = readFileSync(join(notes, 'commit-due-1.md'), 'utf8')
  assert.match(onDisk, /^due_at: 2027-03-01T00:00:00\.000Z$/m,
    '手写 due_at 该原样落盘；实际文件头：' + onDisk.split('\n').slice(0, 8).join(' | '))
})

test('到期③：非 commitment 卡不凭空多出 due_at 行（368 张老卡的形状不能被带歪）', () => {
  const { store, notes } = freshStore()
  const saved = store.put({ id: 'plain-1', kind: 'knowledge', title: '一条普通知识', body: '正文。' })
  assert.equal(saved.due_at, undefined,
    '普通卡不该有 due_at；实际 ' + saved.due_at + '（自动补算只该对 commitment 生效）')
  const onDisk = readFileSync(join(notes, 'plain-1.md'), 'utf8')
  assert.ok(!/^due_at:/m.test(onDisk), '普通卡的磁盘文件里不该出现 due_at 行；实际：' + onDisk)
})

test('到期⑦：due_at 与 created 精确相差 100 天（两处不许各取一次 now）', () => {
  // 复核 I-2：原 dueAtFrom 在 created 解析失败时退 Date.now()，而 put 里 created 已经是 nowIso()，
  // 等于先后取两次 now —— 差额差出几毫秒，「100 天」变成「100 天零几毫秒」。
  // 判据：坏 created 传进来会被 put 规范成 now（0.2.0 既有行为），due_at 必须严格跟着它走。
  const { store, notes } = freshStore()
  const saved = store.put(约定({ created: '不是日期' }))
  assert.ok(Number.isFinite(Date.parse(saved.created)), 'created 该被规范成合法 ISO；实际 ' + saved.created)
  const gap = Date.parse(saved.due_at) - Date.parse(saved.created)
  assert.equal(gap, 100 * DAY,
    'due_at 必须严格等于 created + 100 天（差 0 毫秒）；实际相差 ' + gap + ' 毫秒（＝' + gap / DAY + ' 天）')
  const onDisk = readFileSync(join(notes, 'commit-due-1.md'), 'utf8')
  assert.match(onDisk, /^due_at: \d{4}-\d{2}-\d{2}T/m, '磁盘上应有 due_at 行；实际：' + onDisk.split('\n').slice(0, 8).join(' | '))
})

test('履约④：status_note 以「兑现:」开头能通过校验', () => {
  const { store } = freshStore()
  const saved = store.put(约定({ status: 'done', status_note: '兑现:那天一起看完了' }))
  assert.equal(saved.status, 'done')
  assert.equal(saved.status_note, '兑现:那天一起看完了')
})

test('履约⑤：旧四词仍能通过（加第五词不该把前四个挤掉）', () => {
  const { store } = freshStore()
  for (const note of ['食言:那天临时有事', '放下:这件事不提了', '推后:下个月再说', '各让一步:只看一半']) {
    const saved = store.put(约定({ status: 'done', status_note: note }))
    assert.equal(saved.status_note, note, '旧词被拒了：' + note)
  }
})

test('履约⑥：乱词仍被拒，且错误文案里点得出第五个词', () => {
  const { store } = freshStore()
  assert.throws(
    () => store.put(约定({ status: 'done', status_note: '反正就这样吧' })),
    (err) => {
      assert.match(String(err.message), /兑现:/, '报错该把「兑现:」也列出来，让人知道履约怎么写；实际：' + err.message)
      assert.match(String(err.message), /食言:/, '报错该保留原有四词；实际：' + err.message)
      return true
    },
  )
})

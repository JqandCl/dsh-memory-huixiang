// 批五收口补丁（2026-12-05 17:35）：封面行渲染的那张卡，也要算进「正文里出现过」。
// 来历：bili-whale 关三第四轮留的已知残留——cover 模式 + 目录为空时，封面行写了一张卡的标题，
//       而 已有id 只从 hot / briefState / catalogState 三路取，那张卡不在四路里 ⇒ 尾部漏放。
// 她给的一行修法是 shownIds.add((coverCards||catalog)[0]?.id)，这里不采用：
//   injectionCover 取的不是「排第一那张」，是 last_write 最新的那张（lib/prompt.js:113-115 现读）。
//   照抄那行会把「漏放」变成「错放」——错放比漏放坏（复述一张正文里根本没露面的卡）。
// 正解：谁渲染了谁，得让渲染点自己报，不能在外面按数组位置猜。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { renderSnapshot } from '../lib/prompt.js'

const HEAD = '【钉住的底线'
const stubStore = () => ({
  persona: () => ({ base: '底色一行。', state: '' }),
  chainTail: () => [],
  selfNotes: () => [],
  lastCompaction: () => null,
  all: () => [],
})

const mk = (id, over = {}) => ({
  id, title: '钉住卡 ' + id, source: 'owner', verify_ref: 'manual:测试夹具', pinned: true, live_weight: 4,
  conflict: false, valid_until: '', last_write: 1000, ...over,
})

const args = (hot, extra = {}) => ({
  store: stubStore(), hot, briefs: [], catalog: [], catalogTotal: 0,
  totalCards: hot.length, chainLines: 12, now: Date.UTC(2026, 10, 19),
  compressionLog: '/tmp/hc-no-such-compression-log', style: 'cover', ...extra,
})

test('批五⑩ cover 模式目录为空时，封面行渲染的那张钉住卡要进尾部复述', () => {
  const 普通 = { id: 'n1', title: '普通热卡', source: 'self', pinned: false, live_weight: 3.9, last_write: 500, conflict: false, valid_until: '' }
  const 旧钉 = mk('p-old', { title: '排在数组第一位但更旧的钉住卡', last_write: 900 })
  const 新钉 = mk('p-new', { title: '封面露面的钉住卡', last_write: 2000 })
  // coverCards 里 旧钉 在前、新钉 在后，但封面行取 last_write 最新的 新钉
  const out = renderSnapshot(args([普通], { coverCards: [旧钉, 新钉] }))
  const iTail = out.indexOf(HEAD)
  assert.ok(out.includes('最新：封面露面的钉住卡'), '测试自身构造失败：封面行没渲染 新钉；实际注入：' + out)
  assert.ok(iTail >= 0, '尾部段应存在；实际注入：' + out)
  const tail = out.slice(iTail)
  assert.ok(tail.includes('封面露面的钉住卡'), '封面行渲染过的钉住卡应进尾部；实际尾部：' + tail)
})

test('批五⑪ 封面行没渲染的那张钉住卡不许进尾部（防按数组位置猜）', () => {
  const 普通 = { id: 'n1', title: '普通热卡', source: 'self', pinned: false, live_weight: 3.9, last_write: 500, conflict: false, valid_until: '' }
  const 旧钉 = mk('p-old', { title: '只排在数组第一位没露面的钉住卡', last_write: 900 })
  const 新钉 = mk('p-new', { title: '封面露面的钉住卡', last_write: 2000 })
  const out = renderSnapshot(args([普通], { coverCards: [旧钉, 新钉] }))
  const iTail = out.indexOf(HEAD)
  const tail = iTail >= 0 ? out.slice(iTail) : ''
  assert.ok(!tail.includes('只排在数组第一位没露面的钉住卡'), '正文里没露面的钉住卡不该被复述；实际尾部：' + tail)
})

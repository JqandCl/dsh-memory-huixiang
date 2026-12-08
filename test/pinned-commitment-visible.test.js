// 钉住的约定卡必须在正文里露全文（2026-12-06，修只读复核第 6 条）
//
// 病灶：index.js 把约定卡 id 全部塞进 hot/便签/目录的 excludeIds（避免同一件事讲两遍），
// 于是钉住的约定卡只剩约定栏那 34 字一行；而 renderPinnedTail 只复述「正文里出现过」的 pinned 卡，
// 装配层不知道约定栏算「出现过」——一张钉住的约定卡时，尾部【钉住的底线】整块消失。
// 结果：pinned 的约定卡丢了 condition / valid_until / 重量，只剩一个标题（批五刚做的功能被 3.1 顶掉）。
//
// 修法两条：① 钉住的约定卡不参与「让位」（它必须全文出现）② 约定栏进栏的 id 也算正文出现过。
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { HippocampusStore } from '../lib/store.js'
import { renderSnapshot, pickUnfinished } from '../lib/prompt.js'
import { hotForInjection } from '../lib/recall.js'

const mk = () => new HippocampusStore(mkdtempSync(join(tmpdir(), 'hc-pc-')))
const 体 = '他答应月底前把那份文件发我。结清＝给过（那份文件）'

function 装配(s, cards, now) {
  // 照 index.js 的装配：约定先挑 → hot 排除约定 → 渲染
  const unfinished = cards.filter((c) => c.kind === 'commitment' && !c.status)
  const 约定优先 = [...pickUnfinished(unfinished, 3, now).ids]
  return { unfinished, 约定优先 }
}

test('① 钉住的约定卡要有尾部复述（不是整块消失）', () => {
  const s = mk()
  s.ensure()
  s.put({ id: 'pin-commit', kind: 'commitment', verify_ref: 'manual:测试夹具', owed_by: 'owner', title: '把文件发我', body: 体, pinned: true })
  s.put({ id: 'ok1', kind: 'knowledge', title: '普通卡', body: '普通内容' })
  const now = Date.now()
  const cards = s.all()
  const { unfinished, 约定优先 } = 装配(s, cards, now)
  // 照 index.js：约定卡全部排除出热卡（这就是病灶——钉住的也被排掉）
  const hot = hotForInjection(s, { now, limit: 2, cards, excludeIds: 约定优先 })
  const stats = {}
  const text = renderSnapshot({ store: s, hot, briefs: [], catalog: [], catalogTotal: 0, coverCards: cards, chainLines: 0, now, totalCards: cards.length, unfinished, stats })
  assert.ok(/【钉住的底线/.test(text), '注入里应有【钉住的底线】段；实际尾部：' + JSON.stringify(text.slice(-160)))
  assert.ok(/把文件发我/.test(text.slice(text.indexOf('【钉住的底线'))), '尾部应列出那张钉住卡；实际：' + JSON.stringify(text.slice(-160)))
})

test('② 约定栏进栏的卡也算「正文出现过」（即使它不在 hot 里）', () => {
  const s = mk()
  s.ensure()
  // 非 pinned 的约定卡：会被排除出 hot，只以约定栏一行出现——但尾部只复述 pinned，不该列它
  s.put({ id: 'c-open', kind: 'commitment', verify_ref: 'manual:测试夹具', owed_by: 'owner', title: '没钉住的约定', body: 体 })
  s.put({ id: 'pin2', kind: 'knowledge', title: '钉住的普通卡', body: '底线内容', pinned: true })
  const now = Date.now()
  const cards = s.all()
  const { unfinished, 约定优先 } = 装配(s, cards, now)
  const hot = hotForInjection(s, { now, limit: 2, cards, excludeIds: 约定优先 })
  const stats = {}
  const text = renderSnapshot({ store: s, hot, briefs: [], catalog: [], catalogTotal: 0, coverCards: cards, chainLines: 0, now, totalCards: cards.length, unfinished, stats })
  assert.ok(/【钉住的底线/.test(text), '尾部段应在')
  const tail = text.slice(text.indexOf('【钉住的底线'))
  assert.ok(/钉住的普通卡/.test(tail), '钉住卡要在尾部')
  assert.ok(!/没钉住的约定/.test(tail), '没钉住的约定不进尾部（尾部只复述钉住卡）')
})

// 「N 条没进注入」不许与原事实相反（2026-12-06，修只读复核第 8 条）
//
// 病灶：约定栏被预算/条数挤掉的卡，index.js 不会把它放进 excludeIds（那边只排除「进了栏的」），
// 于是它照常进热卡全文。可末尾警示行仍写「约定「我欠的」有 1 条没进注入」——
// 同一段注入里，它明明在三十行上方全文露着。警示与事实相反，比不报更坏：我读到「没进」就不去找了。
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { HippocampusStore } from '../lib/store.js'
import { renderSnapshot, pickUnfinished } from '../lib/prompt.js'
import { hotForInjection } from '../lib/recall.js'

const mk = () => new HippocampusStore(mkdtempSync(join(tmpdir(), 'hc-cutwarn-')))
const 体 = '他答应月底前把那份文件发我。结清＝给过（那份文件）'

function 装配(s, cards, now) {
  const unfinished = cards.filter((c) => c.kind === 'commitment' && !c.status)
  const 约定优先 = [...pickUnfinished(unfinished, 3, now).ids]
  const hot = hotForInjection(s, { now, limit: 2, cards, excludeIds: 约定优先 })
  return { unfinished, hot }
}

test('① 被约定栏挤掉、但进了热卡的卡，不该报「没进注入」', () => {
  const s = mk()
  s.ensure()
  // 四张我欠的约定，limit 3 → 第四张（成卡最晚）被挤掉，但它不在 excludeIds 里，会进热卡
  for (const [i, d] of ['2026-09-01', '2026-09-02', '2026-09-03', '2026-09-04'].entries()) {
    s.put({ id: 'w' + i, kind: 'commitment', verify_ref: 'manual:测试夹具', owed_by: 'self', title: '我答应的事' + i, body: 体, created: d + 'T00:00:00.000Z' })
  }
  const now = Date.parse('2026-09-05T00:00:00.000Z')
  const cards = s.all()
  const { unfinished, hot } = 装配(s, cards, now)
  const stats = {}
  const text = renderSnapshot({ store: s, hot, briefs: [], catalog: [], catalogTotal: 0, coverCards: null, chainLines: 0, now, totalCards: cards.length, unfinished, stats })
  const hotIds = new Set(hot.map((c) => c.id))
  const 被挤那张 = 'w3'
  assert.ok(hotIds.has(被挤那张), '前置：第四张应进热卡（否则这条测不到）')
  assert.ok(/我答应的事3/.test(text), '前置：它确实在正文里')
  assert.ok(!/约定「我欠的」有 1 条没进注入/.test(text),
    '它已经全文在正文里，不该再说「没进注入」；实际 warn=' + JSON.stringify(stats.warn || ''))
})

test('② 被挤掉又没进热卡的，照报', () => {
  const s = mk()
  s.ensure()
  for (const [i, d] of ['2026-09-01', '2026-09-02', '2026-09-03', '2026-09-04'].entries()) {
    s.put({ id: 'v' + i, kind: 'commitment', verify_ref: 'manual:测试夹具', owed_by: 'self', title: '约定' + i, body: 体, created: d + 'T00:00:00.000Z' })
  }
  const now = Date.parse('2026-09-05T00:00:00.000Z')
  const cards = s.all()
  const unfinished = cards.filter((c) => c.kind === 'commitment' && !c.status)
  // 热卡一张都不给（模拟 hot 为空 / 被截断）：此时说出来才是真的
  const stats = {}
  const text = renderSnapshot({ store: s, hot: [], briefs: [], catalog: [], catalogTotal: 0, coverCards: null, chainLines: 0, now, totalCards: cards.length, unfinished, stats })
  assert.ok(/约定「我欠的」有 1 条没进注入/.test(text), '确实没进才报；实际 warn=' + JSON.stringify(stats.warn || ''))
})

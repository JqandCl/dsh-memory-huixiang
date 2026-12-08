// 复核 D4（2026-12-06 驳回）：due_kind: none 的报错只说「归档」，没点名工具名 hc_archive——
// 照着做的人会去翻文档才知道往哪归档，或者干脆把 kind 改掉（那就把一张承诺卡从账上抹了）。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { checkCommitment } from '../lib/store.js'

test('due_kind: none 的拒绝文案要点名 hc_archive', () => {
  const r = checkCommitment({ kind: 'commitment', verify_ref: 'manual:测试夹具', body: '答应发那份文件。结清＝给过（那份文件）', due_kind: 'none' })
  assert.ok(typeof r === 'string' && r.length, '应当被拒；实际：' + JSON.stringify(r))
  assert.ok(r.includes('hc_archive'), '文案要点名 hc_archive，实际：' + r)
})

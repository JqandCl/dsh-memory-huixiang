// 批一附加判据（里窗 2026-12-05 14:10 要求）：FIELDS 顺序快照。
// 为什么单独立一条：字段顺序只靠 367 张卡写回变字节来兜，代价是改完才发现、还得回头数 key；
// 这条五秒钟、红得早、指向准。期望数组是从 lib/store.js:219-250 renderCard 的行序**现读抄下来**
// （2026-12-05 14:12），不是凭记忆列——抄错这条本身就成了假判据。
// 改前红：FIELDS 还没铺、也没导出，动态 import 拿到 undefined。
// 2026-12-05 3.1：加 due_at（约定到期），EXPECTED 在 valid_until 之后插一个——这是加字段，不是调顺序，
// 与上面「顺序错了别改 EXPECTED」不冲突：调顺序＝把已有 key 挪位，加字段＝尾巴上多一项。
import { test } from 'node:test'
import assert from 'node:assert/strict'

const EXPECTED = [
  // 2026-12-06 3.2 C4：due_at 之后加四个（due_kind / interval_days / last_done_at / verify_ref）——
  // 同属「加字段，不是调顺序」：现有 key 一个没挪位，新 key 插在各自语义相邻的位置。
  // 2026-12-12 A1 丙：source 之后加 src_ws / src_uid（出处窗口），同样是「加字段」——
  // 现有 key 相对顺序一个没挪，新 key 插在语义相邻处（source 说的是谁说的，这两个说哪个窗口写的）。
  'kind', 'source', 'src_ws', 'src_uid', 'source_type', 'basis', 'tags', 'weight', 'last_hit', 'created', 'valid_until', 'due_at',
  'due_kind', 'interval_days', 'last_done_at', 'verify_ref',
  'condition', 'source_date', 'supersedes', 'superseded_by', 'quote', 'conflict',
  'status', 'status_at', 'status_note', 'owed_by', 'sourceIds', 'links',
  'title', 'aka', 'pinned', 'last_write',
]

test('字段表⑤：FIELDS 顺序与 renderCard 现序一字不差（24 个 key）', async () => {
  const mod = await import('../lib/store.js')
  const FIELDS = mod.FIELDS
  assert.ok(Array.isArray(FIELDS),
    'lib/store.js 没有导出 FIELDS 数组（拿到 ' + typeof FIELDS + '）：字段表还没铺，或铺了忘了 export。'
    + ' 顺序快照这条就在等它，先加 FIELDS 常量并导出，这条才有意义。')
  const got = FIELDS.map((f) => f.key)
  assert.deepEqual(got, EXPECTED,
    'FIELDS 的 key 顺序与 renderCard 现序不一致（期望 ' + EXPECTED.length + ' 个，实际 ' + got.length + ' 个）。'
    + ' 顺序错了不会报错，只会让 367 张卡写回时整批变字节——按上面 diff 调回去，别去改 EXPECTED。')
})
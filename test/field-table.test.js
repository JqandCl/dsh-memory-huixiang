// 批一（FIELDS 地基）判据：三处手写派生（parseCard / renderCard / roundTripProblems）改成一张字段表驱动，
// 不加字段、不改行为。四条测试分工：
//   ① 虚构字段 zzProbe 能往返 —— 证明「表驱动真的接上了」（改前红）。
//   ② 367 张真卡逐字段解析不变 —— 拿旧数据验新代码（新实现验新实现等于拿答案验过程）。
//   ③ 367 张写回后字节不变（对基线）—— 最强等价证明，顺带管住字段顺序。
//      基线不是「原文 md5」：其中 30 张是早期格式（字段顺序旧、缺 condition/quote/aka/pinned 行），
//      首次写回会被 renderCard 规范化，所以基线存的是「首次写回后的 md5」。
//   ④ 字段不全的老卡默认值不变：kind=experience / source=self / tags=[] / weight=1。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, utimesSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { gunzipSync } from 'node:zlib'
import { HippocampusStore } from '../lib/store.js'

const FIX = JSON.parse(gunzipSync(readFileSync(new URL('./fixtures/cards-367.json.gz', import.meta.url))).toString('utf8'))
const md5 = (s) => createHash('md5').update(s).digest('hex')

function freshStore(cards = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'hc-fields-'))
  const notes = join(dir, 'notes')
  mkdirSync(notes, { recursive: true })
  for (const [id, item] of Object.entries(cards)) {
    const p = join(notes, id + '.md')
    writeFileSync(p, item.raw)
    if (Number.isFinite(item.mtimeMs)) utimesSync(p, new Date(item.mtimeMs), new Date(item.mtimeMs))
  }
  return new HippocampusStore(dir)
}

test('字段表①：FIELDS 里每个字段都真的接通（写进卡 → 读回来一致）', async () => {
  // 原来这条用虚构字段 zzProbe 验「表驱动生效了」。改表驱动之后发现它验错了方向：
  // 我们的设计是「加字段只改一处」，不是「任意字段都能写」——白名单是有意的，字段失控会污染 367 张卡。
  // 真该验的是「表里每个字段都接通」，而且这条顺带补一个真空洞：
  // 现取 367 张里 conflict / status / status_at / status_note / links 五个字段 100% 为空，
  // ②③ 两条（拿真卡比）根本覆盖不到它们——表驱动把这五个写错了，测试照样全绿。
  const { FIELDS } = await import('../lib/store.js')
  assert.ok(Array.isArray(FIELDS), 'lib/store.js 没导出 FIELDS：字段表还没铺')
  const shapeless = FIELDS.filter((f) => typeof f.from !== 'function' || typeof f.to !== 'function').map((f) => f.key)
  assert.deepEqual(shapeless, [], '这些字段缺 from 或 to：' + shapeless.join(', '))
  const card = {
    id: 'zz-all-1', kind: 'knowledge', source: 'owner', verify_ref: 'manual:测试夹具', source_type: '亲口', basis: 'joint_agreement',
    // 出入窗口（2026-12-12，A1 丙）：可选字段，但「表里每个字段都接通」这条要求夹具也得给值。
    src_ws: 'a18545c5-347b-414b-82c4-3ae84fee9036', src_uid: '261668622',
    tags: ['甲', '乙'], weight: 2.5,
    last_hit: Date.parse('2026-12-01T00:00:00.000Z'),
    valid_until: '2027-01-01', due_at: '2027-06-01T00:00:00.000Z',
    // 3.2 C4 的四个字段（2026-12-06）：全字段卡要真的每个字段都有值，否则 from 返回 undefined、
    // 这张卡不落那几行，测出来是「字段没写进去」而根因是夹具漏给值。
    due_kind: 'interval', interval_days: 7, last_done_at: '2026-11-20T00:00:00.000Z', verify_ref: 'cmd:ls /tmp',
    condition: '条件一', source_date: '2026-12-01',
    supersedes: 'm-old', superseded_by: 'm-new', quote: '原话一句',
    conflict: true, status: 'done', status_at: '2026-12-02T00:00:00.000Z', status_note: '食言: 忘了',
    sourceIds: ['m-a', 'm-b'], links: ['m-c'], owed_by: 'self',
    title: '全字段卡', aka: ['别名一'], pinned: true,
    last_write: Date.parse('2026-12-03T00:00:00.000Z'), body: '正文。',
  }
  const store = freshStore()
  // links 现在会校验目标存在（2026-12-05 批四）：先写一张被链的卡，不然写不进去。
  store.put({ id: 'm-c', kind: 'knowledge', body: '被链的卡。' })
  store.put(card)
  const onDisk = readFileSync(join(store.notesDir, 'zz-all-1.md'), 'utf8')
  const notWritten = FIELDS.map((f) => f.key).filter((k) => !new RegExp('^' + k + ':', 'm').test(onDisk))
  assert.deepEqual(notWritten, [], '这些字段没写进卡文件：' + notWritten.join(', '))
  const back = store.get('zz-all-1')
  const bad = []
  // created 不在比对里：put 的 normalize 用 `prev?.created || nowIso()` 强制接管（lib/store.js:497），
  // 调用方给什么都不算。它是「这张卡第一次落盘」，不是可写字段。
  assert.ok(Number.isFinite(Date.parse(back.created)), 'created 读回来不是合法时间：' + JSON.stringify(back.created))
  for (const f of FIELDS) {
    const k = f.key
    if (k === 'created') continue
    const want = card[k]
    const got = back[k]
    const numeric = k === 'weight' || k === 'last_hit' || k === 'last_write'
    const ok = numeric ? Number(got) === Number(want) : JSON.stringify(got) === JSON.stringify(want)
    if (!ok) bad.push(k + '：写 ' + JSON.stringify(want) + '，读回 ' + JSON.stringify(got))
  }
  assert.deepEqual(bad, [], '这些字段写进去读不回来（共 ' + bad.length + ' 个）：' + bad.join('｜'))
})

test('字段表②：367 张真卡逐字段解析不变（旧数据验新代码；改前绿、改后必须仍绿）', () => {
  const store = freshStore(FIX)
  const diffs = []
  const ids = Object.keys(FIX)
  for (const id of ids) {
    const want = FIX[id].parsed
    const got = store.get(id)
    if (!got) { diffs.push(id + '：整张卡读不回来'); continue }
    for (const k of new Set([...Object.keys(want), ...Object.keys(got)])) {
      const a = JSON.stringify(want[k])
      const b = JSON.stringify(got[k])
      if (a !== b) diffs.push(id + ' 字段 ' + k + '：期望 ' + a + '，实际 ' + b)
    }
  }
  assert.deepEqual(diffs, [], '共 ' + diffs.length + ' 处字段不符（上面已逐条列出卡 id 与字段名）')
  assert.equal(ids.length, 367, '样本卡数应为 367，实际 ' + ids.length)
})

test('字段表③：367 张写回后字节不变（逐张 md5 对基线）', () => {
  const store = freshStore(FIX)
  const bad = []
  for (const [id, item] of Object.entries(FIX)) {
    store.put(store.get(id))
    const now = md5(readFileSync(join(store.notesDir, id + '.md'), 'utf8'))
    if (now !== item.putMd5) bad.push(id + '：基线 ' + item.putMd5.slice(0, 8) + '，现在 ' + now.slice(0, 8))
  }
  assert.deepEqual(bad, [], '共 ' + bad.length + ' 张写回后字节变了（字段顺序或默认行被改了）')
})

test('字段表④：字段不全的老卡默认值不变', () => {
  const bare = '---\ntitle: 缺字段的老卡\n---\n正文一句话。\n'
  const store = freshStore({ 'old-bare-1': { raw: bare, mtimeMs: 1700000000000 } })
  const c = store.get('old-bare-1')
  assert.equal(c.kind, 'experience', '缺 kind 的老卡必须仍是 experience，实际 ' + JSON.stringify(c.kind))
  assert.equal(c.source, 'self', '缺 source 的老卡必须仍是 self，实际 ' + JSON.stringify(c.source))
  assert.deepEqual(c.tags, [], '缺 tags 的老卡必须仍是 []，实际 ' + JSON.stringify(c.tags))
  assert.equal(c.weight, 1, '缺 weight 的老卡必须仍是 1，实际 ' + JSON.stringify(c.weight))
  assert.equal(c.pinned, false, '缺 pinned 的老卡必须仍是 false，实际 ' + JSON.stringify(c.pinned))
  const badWeight = store.get('old-bare-1')
  assert.ok(badWeight, '老卡要能读回来')
})
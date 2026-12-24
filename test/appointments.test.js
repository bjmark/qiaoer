import test from 'node:test'
import assert from 'node:assert/strict'
import { Qiaoer } from '../src/qiaoer.js'

const A = 'a'.repeat(32)
const B = 'b'.repeat(32)
const C = 'c'.repeat(32)
const BASE = 1_800_000_000_000 // 正好在十分钟的格子上
const SLOT = 10 * 60 * 1000
const MIN = 60 * 1000

function makeQiaoer(t, options = {}) {
  let now = BASE
  const q = new Qiaoer({ now: () => now, ai: null, ...options })
  t.after(() => { now = 0 })
  return { q, advance: ms => { now += ms }, now: () => now }
}

test('预约板一开始是空的；约了才出现一条，按时间聚合人数，不带别人的 sid', t => {
  const { q } = makeQiaoer(t)
  assert.deepEqual(q.snapshot(A).appointments, [])

  const at = BASE + SLOT
  const aSees = q.appoint(A, at)
  assert.deepEqual(aSees.appointments.map(item => ({ at: item.at, count: item.count, mine: item.mine })), [
    { at, count: 1, mine: true },
  ])
  assert.equal(aSees.appointments[0].inMs, SLOT)

  const bSees = q.snapshot(B)
  assert.equal(bSees.appointments.length, 1)
  assert.equal(bSees.appointments[0].count, 1)
  assert.equal(bSees.appointments[0].mine, false)
  assert.equal(JSON.stringify(bSees).includes(A), false)

  q.appoint(B, at)
  const both = q.snapshot(C)
  assert.deepEqual(both.appointments.map(item => ({ at: item.at, count: item.count, mine: item.mine })), [
    { at, count: 2, mine: false },
  ])
  assert.equal(q.snapshot(A).appointments[0].mine, true)
})

test('一人一票：再约别的时间是挪票，取消后回到空板', t => {
  const { q } = makeQiaoer(t)
  const first = BASE + SLOT
  const second = BASE + 2 * SLOT

  q.appoint(A, first)
  q.appoint(A, first) // 同一格再点一次不算第二票
  assert.equal(q.snapshot(A).appointments.length, 1)
  assert.equal(q.snapshot(A).appointments[0].count, 1)

  q.appoint(A, second)
  const moved = q.snapshot(B).appointments
  assert.equal(moved.length, 1)
  assert.equal(moved[0].at, second)
  assert.equal(moved[0].count, 1)
  assert.equal(moved[0].mine, false)

  q.cancelAppointment(A)
  assert.deepEqual(q.snapshot(A).appointments, [])
})

test('只收未来 24 小时内、至少一分钟以后的时间，零头往前对齐到十分钟', t => {
  const { q, now } = makeQiaoer(t)
  const base = now()

  assert.throws(() => q.appoint(A, base), error => error.code === 'too_soon')
  assert.throws(() => q.appoint(A, base + 24 * 60 * MIN + SLOT), error => error.code === 'too_far')
  assert.throws(() => q.appoint(A, 'tomorrow'), error => error.code === 'bad_time')
  assert.throws(() => q.appoint(A, null), error => error.code === 'bad_time')

  // 26 分 12 秒之后 → 对齐到 30 分那一格
  const snapped = q.appoint(A, base + 26 * MIN + 12 * 1000)
  assert.equal(snapped.appointments[0].at, base + 30 * MIN)
  assert.equal(snapped.appointments[0].at % SLOT, 0)

  // 零头会被往前推到下一格：半分钟之后 → 十分钟之后
  const nudged = q.appoint(C, base + 30 * 1000)
  assert.equal(nudged.appointments.find(item => item.mine).at, base + SLOT)

  // 正好 24 小时之后是允许的
  q.appoint(B, base + 24 * 60 * MIN)
  assert.ok(q.snapshot(B).appointments.some(item => item.at === base + 24 * 60 * MIN && item.mine))
})

test('到点后留五分钟提醒，宽限一过就悄悄消失', t => {
  const { q, advance } = makeQiaoer(t)
  const at = BASE + SLOT
  q.appoint(A, at)

  advance(SLOT) // 到点
  const reached = q.snapshot(A).appointments
  assert.equal(reached.length, 1)
  assert.equal(reached[0].inMs, 0)

  advance(5 * MIN - 1)
  assert.equal(q.snapshot(A).appointments.length, 1)

  advance(1)
  assert.deepEqual(q.snapshot(A).appointments, [])
})

test('预约能随状态一起存取：重启后还在', t => {
  const { q } = makeQiaoer(t)
  const at = BASE + SLOT
  q.appoint(A, at)

  const restored = new Qiaoer({ now: () => BASE + 30 * 1000, ai: null })
  assert.equal(restored.restore(q.serialize()), true)
  const view = restored.snapshot(A).appointments
  assert.equal(view.length, 1)
  assert.equal(view[0].at, at)
  assert.equal(view[0].mine, true)
  assert.equal(view[0].count, 1)

  // 没有 appointments 字段的旧存档也能读，当空板
  const legacy = restored.serialize()
  delete legacy.appointments
  const old = new Qiaoer({ now: () => BASE, ai: null })
  assert.equal(old.restore(legacy), true)
  assert.deepEqual(old.snapshot(A).appointments, [])
})

test('到点的票不会挡住十分钟的词池匹配', async t => {
  const { q, advance } = makeQiaoer(t)
  q.appoint(A, BASE + SLOT)
  advance(SLOT + 3 * MIN)
  assert.equal(q.snapshot(A).appointments[0].inMs, 0)
  q.submit(A, '月亮')
  assert.equal(q.snapshot(A).phase, 'waiting')
})

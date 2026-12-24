import test from 'node:test'
import assert from 'node:assert/strict'
import { Qiaoer, QiaoerError } from '../src/qiaoer.js'
import { defaultActivities } from '../src/activities/index.js'

const A = 'a'.repeat(32)
const B = 'b'.repeat(32)
const C = 'c'.repeat(32)

const TIMING = {
  countdownMs: 1000,
  clipMs: 3000,
  choicesMs: 1000,
  leadMs: 100,
  skipMs: 100,
  advanceMs: 100,
  maxMs: 60_000,
  inviteMs: 1000,
}

function fakeAI() {
  return {
    async choose(text, candidates) {
      return { pick: candidates[0].id, reason: '两个词在同一刻撞到了一起，巧了。' }
    },
  }
}

async function settle() {
  for (let i = 0; i < 6; i += 1) await new Promise(resolve => setImmediate(resolve))
}

function makeQiaoer(t, options = {}) {
  let now = 1_800_000_000_000
  const { activities = defaultActivities({ duet: TIMING }), ...rest } = options
  const q = new Qiaoer({ now: () => now, ai: fakeAI(), activities, ...rest })
  t.after(() => { now = 0 })
  return { q, advance: ms => { now += ms }, getNow: () => now }
}

async function linkedRoom(t, options = {}) {
  const harness = makeQiaoer(t, options)
  const { q, advance } = harness
  q.submit(A, '烧鸡')
  advance(10)
  q.submit(B, '曹操')
  await settle()
  const roomId = q.snapshot(A).room.id
  return { ...harness, roomId }
}

function inviteFromA(q, roomId) {
  return q.inviteActivity(A, roomId, 'duet').room.invites.at(-1)
}

function startDuet(q, roomId) {
  const invite = inviteFromA(q, roomId)
  return { invite, state: q.respondInvite(B, roomId, invite.id, 'accept') }
}

function advanceUntil(q, advance, predicate, limit = 40) {
  for (let i = 0; i < limit; i += 1) {
    const state = q.snapshot(A)
    if (predicate(state)) return state
    advance(1)
  }
  throw new Error('advanceUntil 没有等到想要的状态')
}

test('邀请是通用的房间事件：发出、对方看见、接受后开始活动', async t => {
  const { q, roomId } = await linkedRoom(t)
  assert.deepEqual(q.snapshot(A).activities.map(item => item.id), ['duet', 'unison', 'relay'])

  const afterInvite = q.inviteActivity(A, roomId, 'duet')
  const invite = afterInvite.room.invites[0]
  assert.equal(invite.activityId, 'duet')
  assert.equal(invite.name, '一起听')
  assert.equal(invite.status, 'pending')
  assert.equal(invite.mine, true)
  assert.equal(invite.expiresInMs, 1000)
  assert.equal(afterInvite.room.activity, null)

  const asB = q.snapshot(B).room.invites[0]
  assert.equal(asB.mine, false)
  assert.equal(asB.status, 'pending')
  assert.equal(JSON.stringify(q.snapshot(A)).includes(B), false)
  assert.equal(JSON.stringify(q.snapshot(A)).includes('"sid"'), false)

  const started = q.respondInvite(B, roomId, invite.id, 'accept')
  assert.equal(started.room.activity.type, 'duet')
  assert.equal(started.room.activity.phase, 'countdown')
  assert.equal(started.room.idlePaused, true)
  assert.equal(started.room.idleLeftMs, started.room.idleTotalMs)
  assert.equal(started.room.invites[0].status, 'accepted')
  assert.equal(q.snapshot(B).room.activity.phase, 'countdown')

  assert.throws(() => q.activityAction(A, roomId, { action: 'answer', value: 'like' }),
    error => error.code === 'not_now')
})

test('邀请只能由对方接受；可以婉拒、撤回，也会过期', async t => {
  const { q, advance, roomId } = await linkedRoom(t)
  const first = inviteFromA(q, roomId)

  assert.throws(() => q.respondInvite(A, roomId, first.id, 'accept'), error => error.code === 'not_yours')
  assert.throws(() => q.respondInvite(A, roomId, first.id, 'decline'), error => error.code === 'not_yours')
  assert.throws(() => q.respondInvite(B, roomId, first.id, 'cancel'), error => error.code === 'not_yours')
  assert.throws(() => q.inviteActivity(A, roomId, 'not-a-real-activity'), error => error.status === 404)
  assert.throws(() => q.inviteActivity(A, roomId, 'duet'), error => error.code === 'already_invited')
  assert.throws(() => q.inviteActivity(C, roomId, 'duet'), error => error.code === 'not_found')

  const declined = q.respondInvite(B, roomId, first.id, 'decline')
  assert.equal(declined.room.invites[0].status, 'declined')
  assert.throws(() => q.respondInvite(B, roomId, first.id, 'accept'), error => error.code === 'invite_gone')

  const second = inviteFromA(q, roomId)
  assert.equal(q.respondInvite(A, roomId, second.id, 'cancel').room.invites.at(-1).status, 'cancelled')

  const third = inviteFromA(q, roomId)
  advance(1000)
  const expired = q.snapshot(B)
  assert.equal(expired.room.invites.find(item => item.id === third.id).status, 'expired')
  assert.throws(() => q.respondInvite(B, roomId, third.id, 'accept'), error => error.code === 'invite_gone')
})

test('两边同时递邀请：接受一张，其余待处理的自动作废', async t => {
  const { q, roomId } = await linkedRoom(t)
  const fromA = inviteFromA(q, roomId)
  const fromB = q.inviteActivity(B, roomId, 'duet').room.invites.at(-1)
  assert.equal(q.snapshot(A).room.invites.filter(item => item.status === 'pending').length, 2)

  const started = q.respondInvite(B, roomId, fromA.id, 'accept')
  assert.equal(started.room.activity.type, 'duet')
  const statuses = started.room.invites.reduce((all, item) => ({ ...all, [item.id]: item.status }), {})
  assert.equal(statuses[fromA.id], 'accepted')
  assert.equal(statuses[fromB.id], 'superseded')
  assert.throws(() => q.inviteActivity(B, roomId, 'duet'), error => error.code === 'activity_busy')
})

test('一起听：十秒后才可选，双方都选完，逐段听到十段结束并回到聊天', async t => {
  const { q, advance, roomId } = await linkedRoom(t)
  const { state } = startDuet(q, roomId)
  assert.equal(state.room.activity.total, 10)
  assert.equal(state.room.activity.index, 0)
  assert.equal(state.room.activity.clips.length, 10)

  let seenChoices = 0
  let likedTogether = 0
  for (let clip = 0; clip < 10; clip += 1) {
    let view = q.snapshot(A).room.activity
    assert.ok(view)
    assert.equal(view.index, clip)
    while (!view.choicesOpen) {
      if (view.phase === 'playing' && view.choicesInMs > 0) {
        assert.throws(() => q.activityAction(A, roomId, { action: 'answer', value: 'like' }),
          error => error.code === 'choices_not_open')
      }
      advance(view.phase === 'countdown' ? view.countdownInMs + 1 : view.choicesInMs + 1)
      view = q.snapshot(A).room.activity
      assert.ok(view)
    }
    seenChoices += 1
    assert.equal(view.myChoice, null)

    const afterA = q.activityAction(A, roomId, { action: 'answer', value: 'like' })
    assert.equal(afterA.room.activity.myChoice, 'like')
    assert.equal(q.snapshot(B).room.activity.theirChoice, 'like')
    const afterB = q.activityAction(B, roomId, { action: 'answer', value: 'like' })
    assert.equal(afterB.room.activity.myChoice, 'like')
    assert.equal(afterB.room.activity.theirChoice, 'like')
    likedTogether += 1

    // 两首都喜欢：音乐放完 30 秒，再隔一小会儿，下一段开始。
    while (q.snapshot(A).room.activity?.index === clip) {
      const current = q.snapshot(A).room.activity
      if (current.phase === 'playing') advance(current.clipLeftMs + 1)
      else if (current.phase === 'advance') advance(current.advanceInMs + 1)
      else assert.fail(`两边都答完后不该停在这里：${current.phase}`)
    }
  }

  assert.equal(seenChoices, 10)
  assert.equal(likedTogether, 10)
  const finished = q.snapshot(A)
  assert.equal(finished.room.activity, null)
  assert.equal(finished.room.activityResults.length, 1)
  const card = finished.room.activityResults[0]
  assert.equal(card.name, '一起听')
  assert.equal(card.tone, 'complete')
  assert.equal(card.title, '十段听完了。')
  assert.equal(card.items.length, 10)
  assert.equal(card.detail.includes('说喜欢'), true)
  assert.equal(finished.room.idlePaused, false)
  assert.equal(finished.room.idleLeftMs, finished.room.idleTotalMs)
  assert.equal(JSON.stringify(finished).includes('"views"'), false)
  assert.equal(JSON.stringify(finished).includes(A), false)
})

test('一起听：都不喜欢就跳过一段；选过的不能改', async t => {
  const { q, advance, roomId } = await linkedRoom(t)
  startDuet(q, roomId)

  let view = q.snapshot(A).room.activity
  while (!view.choicesOpen) {
    advance(view.phase === 'countdown' ? view.countdownInMs + 1 : view.choicesInMs + 1)
    view = q.snapshot(A).room.activity
  }

  q.activityAction(A, roomId, { action: 'answer', value: 'like' })
  assert.throws(() => q.activityAction(A, roomId, { action: 'answer', value: 'meh' }), error => error.code === 'already_answered')
  assert.throws(() => q.activityAction(A, roomId, { action: 'answer', value: 'maybe' }), error => error.code === 'bad_choice')
  assert.throws(() => q.activityAction(A, roomId, { action: 'unknown' }), error => error.code === 'unknown_action')
  const afterBoth = q.activityAction(B, roomId, { action: 'answer', value: 'dislike' })
  assert.equal(afterBoth.room.activity.theirChoice, 'like', 'A 选了喜欢，不能因为 B 选不喜欢就跳过')

  // 再开一局，用双方都“不喜欢”来验证跳过。
  q.stopActivity(A, roomId)
  const second = inviteFromA(q, roomId)
  q.respondInvite(B, roomId, second.id, 'accept')
  view = q.snapshot(A).room.activity
  while (!view.choicesOpen) {
    advance(view.phase === 'countdown' ? view.countdownInMs + 1 : view.choicesInMs + 1)
    view = q.snapshot(A).room.activity
  }
  q.activityAction(A, roomId, { action: 'answer', value: 'dislike' })
  const skipped = q.activityAction(B, roomId, { action: 'answer', value: 'dislike' })
  assert.equal(skipped.room.activity.phase, 'skipping')
  advance(skipped.room.activity.skipInMs + 1)
  const next = q.snapshot(A).room.activity
  assert.equal(next.index, 1)
  assert.equal(next.phase, 'playing')
  assert.equal(next.myChoice, null)
  assert.equal(next.theirChoice, null)
})

test('按停：双方回到聊天，各自看到是谁按了停；不生成汇总', async t => {
  const { q, roomId } = await linkedRoom(t)
  startDuet(q, roomId)
  const after = q.stopActivity(A, roomId)
  assert.equal(after.room.activity, null)
  assert.equal(after.room.activityResults.length, 1)
  assert.equal(after.room.activityResults[0].tone, 'stopped')
  assert.match(after.room.activityResults[0].detail, /是你/)
  const b = q.snapshot(B).room.activityResults[0]
  assert.match(b.detail, /对方/)
  assert.equal(b.items.length, 0)
  assert.equal(after.room.invites[0].status, 'accepted')
  assert.throws(() => q.stopActivity(A, roomId), error => error.code === 'no_activity')
})

test('活动最长有时限；到点自动合上，不能永远占着房间', async t => {
  const { q, advance, roomId } = await linkedRoom(t, {
    activities: defaultActivities({ duet: { ...TIMING, maxMs: 500 } }),
  })
  startDuet(q, roomId)
  advance(501)
  const state = q.snapshot(A)
  assert.equal(state.room.activity, null)
  assert.equal(state.room.activityResults[0].tone, 'stopped')
  assert.match(state.room.activityResults[0].detail, /久了些/)
})

test('一起做事时十分钟倒计时暂停，回到聊天后重新起算', async t => {
  const { q, advance, roomId } = await linkedRoom(t, {
    idleMs: 10_000,
    activities: defaultActivities({ duet: { ...TIMING, maxMs: 60_000 } }),
  })
  startDuet(q, roomId)
  advance(9_000)
  let state = q.snapshot(A)
  assert.ok(state.room)
  assert.ok(state.room.activity)
  advance(10_000)
  state = q.snapshot(A)
  assert.ok(state.room, '活动期间房间不应因为十分钟没人说话而散场')
  assert.equal(state.room.idlePaused, true)
  assert.equal(state.room.idleLeftMs, 10_000)

  q.stopActivity(A, roomId)
  advance(9_999)
  assert.equal(q.snapshot(A).phase, 'chat')
  advance(2)
  assert.equal(q.snapshot(A).phase, 'ended')
})

test('邀请和活动状态能跟着房间一起持久化，重启后接着听', async t => {
  const { q, advance, roomId, getNow } = await linkedRoom(t)
  const invite = inviteFromA(q, roomId)
  q.respondInvite(B, roomId, invite.id, 'accept')
  const view = q.snapshot(A).room.activity
  advance(view.countdownInMs + 1)
  let after = q.snapshot(A).room.activity
  while (!after.choicesOpen) {
    advance(after.choicesInMs + 1)
    after = q.snapshot(A).room.activity
  }
  q.activityAction(A, roomId, { action: 'answer', value: 'like' })
  const saved = JSON.parse(JSON.stringify(q.serialize()))
  assert.equal(saved.version, 1)
  assert.equal(saved.rooms[0].activity.type, 'duet')
  assert.ok(saved.rooms[0].activity.state.clips.length === 10)

  const restored = new Qiaoer({
    now: () => getNow(),
    ai: fakeAI(),
    activities: defaultActivities({ duet: TIMING }),
  })
  assert.equal(restored.restore(saved), true)
  const stateA = restored.snapshot(A)
  assert.equal(stateA.room.activity.type, 'duet')
  assert.equal(stateA.room.activity.myChoice, 'like')
  restored.activityAction(B, roomId, { action: 'answer', value: 'like' })
  assert.equal(restored.snapshot(A).room.activity.theirChoice, 'like')
})

test('活动中有人离开：房间照常散场，活动跟着房间一起删掉', async t => {
  const { q, roomId } = await linkedRoom(t)
  startDuet(q, roomId)
  const a = q.leave(A, roomId)
  const b = q.snapshot(B)
  assert.equal(a.phase, 'ended')
  assert.equal(a.ending.reason, 'left')
  assert.equal(b.ending.reason, 'other-left')
  assert.equal(q.rooms.size, 0)
  const saved = JSON.stringify(q.serialize())
  assert.equal(saved.includes('activityResults'), false)
  assert.equal(saved.includes('"activity":'), false)
})

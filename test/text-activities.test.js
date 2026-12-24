import test from 'node:test'
import assert from 'node:assert/strict'
import { Qiaoer } from '../src/qiaoer.js'
import { createActivityRegistry } from '../src/activities/registry.js'
import { createUnisonActivity } from '../src/activities/unison.js'
import { createRelayActivity } from '../src/activities/relay.js'
import { answerKey, sameAnswer, countWord } from '../src/activities/text.js'

const A = 'a'.repeat(32)
const B = 'b'.repeat(32)

function fakeAI() {
  return {
    async choose(text, candidates) {
      return { pick: candidates[0].id, reason: '两个词在同一刻撞到了一起。' }
    },
  }
}

async function settle() {
  for (let i = 0; i < 6; i += 1) await new Promise(resolve => setImmediate(resolve))
}

function makeQiaoer(t, activity) {
  let now = 1_800_000_000_000
  const q = new Qiaoer({
    now: () => now,
    ai: fakeAI(),
    activities: createActivityRegistry([activity]),
  })
  t.after(() => { now = 0 })
  return { q, advance: ms => { now += ms } }
}

async function linkedRoom(t, activity) {
  const harness = makeQiaoer(t, activity)
  const { q, advance } = harness
  q.submit(A, '晚风')
  advance(10)
  q.submit(B, '月亮')
  await settle()
  const roomId = q.snapshot(A).room.id
  const invite = q.inviteActivity(A, roomId, activity.id).room.invites.at(-1)
  q.respondInvite(B, roomId, invite.id, 'accept')
  return { ...harness, roomId, invite }
}

function voices(q) {
  return { A: q.snapshot(A).room.activity, B: q.snapshot(B).room.activity }
}

function unisonForTests(extra = {}) {
  return createUnisonActivity({
    rounds: 2,
    prompts: ['第一题：伞', '第二题：月亮'],
    answerMs: 1000,
    revealMs: 500,
    maxAnswer: 10,
    maxMs: 60_000,
    ...extra,
  })
}

function relayForTests(extra = {}) {
  return createRelayActivity({
    turns: 3,
    maxLine: 20,
    openings: ['路灯下有一只鞋。'],
    maxMs: 60_000,
    ...extra,
  })
}

test('文字活动的顺手工具：标点、大小写、中文数字', () => {
  assert.equal(answerKey('  晴。 '), '晴')
  assert.equal(sameAnswer('Hello!', 'hello'), true)
  assert.equal(sameAnswer('晴', '晴天'), false)
  assert.equal(sameAnswer('', ''), false)
  assert.equal(countWord(5), '五')
})

test('异口同声：翻牌前不泄露对方答案，翻开后同时看见', async t => {
  const { q, roomId } = await linkedRoom(t, unisonForTests())
  const first = voices(q)
  assert.equal(first.A.phase, 'answering')
  assert.equal(first.A.round, 1)
  assert.equal(first.A.total, 2)
  assert.ok(['第一题：伞', '第二题：月亮'].includes(first.A.prompt))
  assert.equal(first.A.myAnswer, null)
  assert.equal(first.A.theirAnswer, null)
  assert.equal(first.A.theirDone, false)

  let state = q.activityAction(A, roomId, { action: 'answer', value: ' 晴 ' })
  assert.equal(state.room.activity.myAnswer, '晴')
  assert.equal(state.room.activity.theirDone, false)
  const asB = q.snapshot(B).room.activity
  assert.equal(asB.myAnswer, null)
  assert.equal(asB.theirDone, true)
  assert.equal(asB.theirAnswer, null)
  assert.equal(JSON.stringify(q.snapshot(B)).includes('"晴"'), false, '翻开前不能把 A 的答案给 B')

  state = q.activityAction(B, roomId, { action: 'answer', value: '晴。' })
  const asA = q.snapshot(A).room.activity
  assert.equal(asA.phase, 'reveal')
  assert.equal(asA.myAnswer, '晴')
  assert.equal(asA.theirAnswer, '晴。')
  assert.equal(asA.same, true)
  assert.equal(asA.sharedCount, 1)
  assert.equal(asA.revealInMs, 500)
  assert.equal(state.room.activity.myAnswer, '晴。')
  assert.equal(state.room.activity.theirAnswer, '晴')
})

test('异口同声：下一题、超时翻开、最后自动收尾', async t => {
  const { q, advance, roomId } = await linkedRoom(t, unisonForTests())
  const firstPrompt = q.snapshot(A).room.activity.prompt
  q.activityAction(A, roomId, { action: 'answer', value: '晴' })
  q.activityAction(B, roomId, { action: 'answer', value: '雨' })
  assert.equal(q.snapshot(A).room.activity.same, false)

  // 翻开时也能自己按下一题。
  let state = q.activityAction(A, roomId, { action: 'next' })
  assert.equal(state.room.activity.round, 2)
  assert.equal(state.room.activity.myAnswer, null)
  assert.equal(state.room.activity.theirDone, false)
  const secondPrompt = state.room.activity.prompt
  assert.notEqual(secondPrompt, firstPrompt)

  // 第二题谁也没写，到点自动翻开。
  advance(1000)
  state = q.snapshot(A)
  assert.equal(state.room.activity.phase, 'reveal')
  assert.equal(state.room.activity.myAnswer, null)
  assert.equal(state.room.activity.theirAnswer, null)
  assert.equal(state.room.activity.same, false)

  advance(500)
  state = q.snapshot(A)
  assert.equal(state.room.activity, null)
  assert.equal(state.room.activityResults.length, 1)
  const card = state.room.activityResults[0]
  assert.equal(card.name, '异口同声')
  assert.equal(card.title, '两道题，都翻开了。')
  assert.equal(card.items.length, 2)
  assert.deepEqual(card.items.map(item => item.prompt).sort(), ['第一题：伞', '第二题：月亮'])
  assert.equal(card.items.find(item => item.prompt === firstPrompt).mine, '晴')
  assert.equal(card.items.find(item => item.prompt === firstPrompt).theirs, '雨')
  assert.equal(card.items.find(item => item.prompt === secondPrompt).mine, '')
  assert.equal(card.items.find(item => item.prompt === secondPrompt).theirs, '')
  assert.equal(state.room.idlePaused, false)
})

test('异口同声：翻开后等一会儿会自动到下一题', async t => {
  const { q, advance, roomId } = await linkedRoom(t, unisonForTests())
  q.activityAction(A, roomId, { action: 'answer', value: '晴天' })
  const afterB = q.activityAction(B, roomId, { action: 'answer', value: '晴天' })
  assert.equal(afterB.room.activity.phase, 'reveal')
  advance(499)
  assert.equal(q.snapshot(A).room.activity.phase, 'reveal')
  advance(1)
  const next = q.snapshot(A).room.activity
  assert.equal(next.round, 2)
  assert.equal(next.phase, 'answering')
  assert.equal(next.myAnswer, null)
})

test('异口同声：输入限制、不能改答案、不能在翻牌后补答', async t => {
  const { q, roomId } = await linkedRoom(t, unisonForTests())
  assert.throws(() => q.activityAction(A, roomId, { action: 'answer', value: '' }), error => error.code === 'empty_answer')
  assert.throws(() => q.activityAction(A, roomId, { action: 'answer', value: '长'.repeat(11) }), error => error.code === 'too_long')
  assert.throws(() => q.activityAction(A, roomId, { action: 'answer', value: 'www.a.cn' }), error => error.code === 'blocked')
  assert.throws(() => q.activityAction(A, roomId, { action: 'what' }), error => error.code === 'unknown_action')

  q.activityAction(A, roomId, { action: 'answer', value: '晴' })
  assert.throws(() => q.activityAction(A, roomId, { action: 'answer', value: '云' }), error => error.code === 'already_answered')
  assert.throws(() => q.activityAction(A, roomId, { action: 'next' }), error => error.code === 'not_now')
  q.activityAction(B, roomId, { action: 'answer', value: '云' })
  assert.throws(() => q.activityAction(A, roomId, { action: 'answer', value: '晴' }), error => error.code === 'already_revealed')
})

test('异口同声：中途按停，不生成答案汇总', async t => {
  const { q, roomId } = await linkedRoom(t, unisonForTests())
  q.activityAction(A, roomId, { action: 'answer', value: '晴' })
  const stopped = q.stopActivity(A, roomId)
  assert.equal(stopped.room.activity, null)
  const card = stopped.room.activityResults.at(-1)
  assert.equal(card.tone, 'stopped')
  assert.match(card.detail, /是你/)
  assert.equal(card.items.length, 0)
  assert.match(q.snapshot(B).room.activityResults.at(-1).detail, /对方/)
})

test('一起接一句：只有轮到的接，写下的句子两边都看得见', async t => {
  const { q, roomId } = await linkedRoom(t, relayForTests())
  const first = voices(q)
  const starter = first.A.yourTurn ? A : B
  const other = starter === A ? B : A
  assert.notEqual(first.A.yourTurn, first.B.yourTurn)
  assert.equal(first.A.lines.length, 1)
  assert.equal(first.A.lines[0].by, 'opening')
  assert.equal(first.A.turn, 0)
  assert.equal(first.A.total, 3)

  assert.throws(
    () => q.activityAction(other, roomId, { action: 'write', value: '抢一句' }),
    error => error.code === 'not_your_turn',
  )
  assert.throws(() => q.activityAction(starter, roomId, { action: 'write', value: '' }), error => error.code === 'empty_answer')
  assert.throws(() => q.activityAction(starter, roomId, { action: 'write', value: '长'.repeat(21) }), error => error.code === 'too_long')
  assert.throws(() => q.activityAction(starter, roomId, { action: 'write', value: '加我 13800138000' }), error => error.code === 'blocked')
  assert.throws(() => q.activityAction(starter, roomId, { action: 'jump' }), error => error.code === 'unknown_action')

  const after = q.activityAction(starter, roomId, { action: 'write', value: '  一个人  走回家。 ' })
  const mine = starter === A ? after.room.activity : q.snapshot(A).room.activity
  assert.equal(mine.lines.length, 2)
  assert.equal(mine.lines[1].text, '一个人 走回家。')
  assert.equal(mine.lines[1].by, 'you')
  const theirView = other === A ? q.snapshot(A).room.activity : q.snapshot(B).room.activity
  assert.equal(theirView.lines[1].by, 'other')
  assert.equal(q.snapshot(other).room.activity.yourTurn, true)
  assert.equal(q.snapshot(starter).room.activity.yourTurn, false)
})

test('一起接一句：写满三句就收尾，结果卡里有开头和每一句', async t => {
  const { q, roomId } = await linkedRoom(t, relayForTests())
  const lines = ['风从街角吹过来。', '他把伞忘在了门边。', '天亮时，城市多了一条河。']

  for (let turn = 0; turn < lines.length; turn += 1) {
    const view = q.snapshot(A).room.activity
    const who = view.yourTurn ? A : B
    const state = q.activityAction(who, roomId, { action: 'write', value: lines[turn] })
    if (turn < lines.length - 1) {
      assert.ok(state.room.activity)
      assert.equal(state.room.activity.turn, turn + 1)
    } else {
      assert.equal(state.room.activity, null)
    }
  }

  const finished = q.snapshot(A)
  assert.equal(finished.room.activity, null)
  const card = finished.room.activityResults.at(-1)
  assert.equal(card.name, '一起接一句')
  assert.equal(card.tone, 'complete')
  assert.equal(card.title, '三句，接成了一个故事。')
  assert.equal(card.items.length, 4)
  assert.equal(card.items[0].by, 'opening')
  assert.equal(card.items[0].text, '路灯下有一只鞋。')
  assert.equal(card.items[1].text, lines[0])
  assert.equal(card.items[1].by, 'you')
  assert.equal(finished.room.idlePaused, false)
  assert.equal(q.snapshot(B).room.activityResults.at(-1).items.length, 4)
})

test('一起接一句：按停时写下的半截故事仍留在这张结果卡里', async t => {
  const { q, roomId } = await linkedRoom(t, relayForTests())
  const first = q.snapshot(A).room.activity
  const writer = first.yourTurn ? A : B
  const stopper = writer === A ? B : A
  q.activityAction(writer, roomId, { action: 'write', value: '门后有脚步声。' })
  const stopped = q.stopActivity(stopper, roomId)
  assert.equal(stopped.room.activity, null)
  const card = stopped.room.activityResults.at(-1)
  assert.equal(card.tone, 'stopped')
  assert.match(card.detail, /你在中途按了停|对方中途按了停/)
  assert.equal(card.items.length, 2)
  assert.equal(card.items[1].text, '门后有脚步声。')
})

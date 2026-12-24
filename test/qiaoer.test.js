import test from 'node:test'
import assert from 'node:assert/strict'
import { Qiaoer, QiaoerError, normalizeWord, normalizeMessage } from '../src/qiaoer.js'
import { parseMatchReply, fallbackChoose } from '../src/ai.js'

const A = 'a'.repeat(32)
const B = 'b'.repeat(32)
const C = 'c'.repeat(32)

function fakeAI(choose) {
  const calls = []
  return {
    calls,
    async choose(text, candidates) {
      calls.push({ text, candidates })
      if (choose) return choose(text, candidates)
      return { pick: candidates[0].id, reason: '两个词在同一刻撞到了一起，巧了。' }
    },
  }
}

async function settle() {
  for (let i = 0; i < 6; i += 1) await new Promise(resolve => setImmediate(resolve))
}

function makeQiaoer(t, options = {}) {
  let now = 1_800_000_000_000
  const q = new Qiaoer({ now: () => now, ...options })
  t.after(() => { now = 0 })
  return { q, advance: ms => { now += ms }, setNow: value => { now = value }, getNow: () => now }
}

test('一个人丢词：收到等待状态，不会和自己配对', t => {
  const ai = fakeAI()
  const { q } = makeQiaoer(t, { ai })
  const state = q.submit(A, '烧鸡')
  assert.equal(state.phase, 'waiting')
  assert.equal(state.entry.text, '烧鸡')
  assert.equal(state.entry.expiresInMs, 10 * 60 * 1000)
  assert.equal(state.waitingCount, 0)
  assert.equal(ai.calls.length, 0)
  assert.equal(q.rooms.size, 0)
  assert.throws(() => q.submit(A, '另一个词'), error => error instanceof QiaoerError && error.code === 'already_waiting')
})

test('两个人丢词：AI 只在候选里选，然后两边同时看到同一间房', async t => {
  const ai = fakeAI((text, candidates) => ({ pick: candidates[0].id, reason: '烧鸡和曹操，能拼成安徽名菜“曹操鸡”。' }))
  const { q, advance } = makeQiaoer(t, { ai })
  q.submit(A, '烧鸡')
  advance(1200)
  q.submit(B, '曹操')
  await settle()

  assert.equal(ai.calls.length, 1)
  assert.equal(ai.calls[0].text, '曹操')
  assert.deepEqual(ai.calls[0].candidates.map(c => c.text), ['烧鸡'])

  const a = q.snapshot(A)
  const b = q.snapshot(B)
  assert.equal(a.phase, 'chat')
  assert.equal(b.phase, 'chat')
  assert.equal(a.room.id, b.room.id)
  assert.equal(a.room.yourWord, '烧鸡')
  assert.equal(a.room.otherWord, '曹操')
  assert.equal(b.room.yourWord, '曹操')
  assert.equal(b.room.otherWord, '烧鸡')
  assert.equal(a.room.line, b.room.line)
  assert.equal(q.entries.size, 0)
})

test('不在场的人不会被配到；回来之后 tick 才继续', async t => {
  const ai = fakeAI()
  const { q, advance } = makeQiaoer(t, { ai, presenceMs: 1000 })
  q.submit(A, '星巴克')
  advance(1500)
  q.submit(B, '咖啡')
  await settle()
  assert.equal(ai.calls.length, 0, 'A 已经超过 presence 时间，不能偷配')
  assert.equal(q.snapshot(B).phase, 'waiting')

  q.snapshot(A) // 相当于 A 的页面又回来报到
  q.tick()
  await settle()
  assert.equal(q.rooms.size, 1)
  assert.equal(q.snapshot(A).phase, 'chat')
})

test('同一个人不能同时丢两个词', t => {
  const ai = fakeAI()
  const { q } = makeQiaoer(t, { ai })
  q.submit(A, '咖啡')
  assert.throws(() => q.submit(A, '星巴克'), error => error.code === 'already_waiting')
  assert.equal(q.rooms.size, 0)
})

test('AI 出错时用共享字兜底，房间仍能打开', async t => {
  const ai = fakeAI(() => { throw new Error('模拟网络中断') })
  const { q } = makeQiaoer(t, { ai })
  q.submit(A, '我喜欢咖啡')
  q.submit(B, '我离不开咖啡')
  await settle()
  const state = q.snapshot(A)
  assert.equal(state.phase, 'chat')
  assert.equal(state.room.line, '两个词里都藏着「咖」这个字，此刻恰好撞到了一起。')
  assert.equal(state.aiTrouble, true)
})

test('在房间里不能收回词；只有房间里的人能发消息', async t => {
  const ai = fakeAI()
  const { q } = makeQiaoer(t, { ai })
  q.submit(A, '烧鸡')
  q.submit(B, '曹操')
  await settle()
  const roomId = q.snapshot(A).room.id

  assert.throws(() => q.cancel(A), error => error.code === 'in_room')
  assert.throws(() => q.postMessage(C, roomId, '让我进去'), error => error.code === 'not_found')

  const after = q.postMessage(A, roomId, '你好呀')
  assert.equal(after.room.messages.length, 1)
  assert.equal(after.room.messages[0].mine, true)
  assert.equal(after.room.messages[0].text, '你好呀')
  const bState = q.snapshot(B)
  assert.equal(bState.room.messages[0].mine, false)
  assert.equal(bState.room.messages[0].text, '你好呀')
})

test('说话会把十分钟倒计时拨回满格', async t => {
  const ai = fakeAI()
  const { q, advance } = makeQiaoer(t, { ai, idleMs: 10 * 60 * 1000 })
  q.submit(A, '烧鸡')
  q.submit(B, '曹操')
  await settle()
  const roomId = q.snapshot(A).room.id
  advance(4 * 60 * 1000)
  assert.equal(q.snapshot(A).room.idleLeftMs, 6 * 60 * 1000)

  const after = q.postMessage(A, roomId, '还在吗')
  assert.equal(after.room.idleLeftMs, 10 * 60 * 1000)
  advance(5 * 60 * 1000)
  assert.equal(q.snapshot(A).phase, 'chat', '发过话之后，剩余时间应该重新计算')
})

test('十分钟没人说话：散场，消息不留，双方各得一张没有聊天内容的票根', async t => {
  const ai = fakeAI()
  const { q, advance } = makeQiaoer(t, { ai })
  q.submit(A, '烧鸡')
  q.submit(B, '曹操')
  await settle()
  const roomId = q.snapshot(A).room.id
  q.postMessage(A, roomId, '一句会消失的话')
  advance(10 * 60 * 1000)

  const a = q.snapshot(A)
  const b = q.snapshot(B)
  assert.equal(a.phase, 'ended')
  assert.equal(a.ending.reason, 'timeout')
  assert.equal(a.ending.messageCount, 1)
  assert.equal(a.ending.line, '两个词在同一刻撞到了一起，巧了。')
  assert.equal('messages' in a.ending, false)
  assert.equal(b.ending.reason, 'timeout')
  assert.equal(q.rooms.size, 0)
  assert.equal(JSON.stringify(q.serialize()).includes('一句会消失的话'), false)
  assert.equal(q.serialize().endings[0][1].messages, undefined)
})

test('等不到人：十分钟后词收起来，回到安静页面', t => {
  const ai = fakeAI()
  const { q, advance, getNow } = makeQiaoer(t, { ai })
  q.submit(A, '等不到的词')
  advance(10 * 60 * 1000)
  const state = q.snapshot(A)
  assert.equal(state.phase, 'idle')
  assert.equal(state.entry, null)
  assert.equal(q.entries.size, 0)
  void getNow
})

test('主动离开：走的人看到 left，对面看到 other-left', async t => {
  const ai = fakeAI()
  const { q } = makeQiaoer(t, { ai })
  q.submit(A, '烧鸡')
  q.submit(B, '曹操')
  await settle()
  const roomId = q.snapshot(A).room.id
  const a = q.leave(A, roomId)
  const b = q.snapshot(B)
  assert.equal(a.phase, 'ended')
  assert.equal(a.ending.reason, 'left')
  assert.equal(b.phase, 'ended')
  assert.equal(b.ending.reason, 'other-left')
  assert.equal(q.rooms.size, 0)
})

test('举报：记录一条证据，结束房间，对面只看到门关了', async t => {
  const ai = fakeAI()
  const { q } = makeQiaoer(t, { ai })
  q.submit(A, '烧鸡')
  q.submit(B, '曹操')
  await settle()
  const roomId = q.snapshot(A).room.id
  q.postMessage(B, roomId, '不舒服的话')
  const a = q.report(A, roomId)
  const b = q.snapshot(B)
  assert.equal(a.phase, 'ended')
  assert.equal(a.ending.reason, 'reported')
  assert.equal(b.ending.reason, 'closed')
  assert.equal(q.reports.length, 1)
  assert.equal(q.reports[0].message.text, '不舒服的话')
  assert.equal(q.rooms.size, 0)
})

test('散场后再提交新词：进入新的等待，不再显示旧票根', async t => {
  const ai = fakeAI()
  const { q, advance } = makeQiaoer(t, { ai })
  q.submit(A, '烧鸡')
  q.submit(B, '曹操')
  await settle()
  advance(10 * 60 * 1000)
  assert.equal(q.snapshot(A).phase, 'ended')
  const next = q.submit(A, '再来一次')
  assert.equal(next.phase, 'waiting')
  assert.equal(next.ending, null)
  assert.equal(next.entry.text, '再来一次')
})

test('词与消息的清洗：空白、长度、链接和脏话', () => {
  assert.equal(normalizeWord('  你好\n世界  '), '你好 世界')
  assert.throws(() => normalizeWord('   '), error => error.code === 'empty')
  assert.throws(() => normalizeWord('长'.repeat(81)), error => error.code === 'too_long')
  assert.equal(normalizeMessage(' 第一行\n\n\n\n第二行 '), '第一行\n\n第二行')
  assert.throws(() => normalizeMessage('长'.repeat(501)), error => error.code === 'too_long')

  const { q } = makeQiaoer({ after() {} }, { ai: fakeAI() })
  assert.throws(() => q.submit(A, 'https://example.com'), error => error.code === 'blocked')
  assert.throws(() => q.submit(A, '傻逼'), error => error.code === 'blocked')
})

test('AI 回复的 JSON 解析：允许围栏，拒绝不存在的候选', () => {
  const candidates = [{ id: 'c1', text: '曹操' }, { id: 'c2', text: '瑞幸' }]
  assert.deepEqual(
    parseMatchReply('```json\n{"pick":"c1","reason":"曹操鸡。"}\n```', candidates),
    { pick: 'c1', reason: '曹操鸡。' },
  )
  assert.throws(() => parseMatchReply('{"pick":"c9","reason":"不存在"}', candidates), error => error.code === 'bad_pick')
  assert.throws(() => parseMatchReply('{"pick":"c1","reason":""}', candidates), error => error.code === 'bad_reason')
})

test('兜底算法选共享字最多的候选', () => {
  const result = fallbackChoose('我喜欢咖啡', [
    { id: 'c1', text: '孤独' },
    { id: 'c2', text: '咖啡' },
  ])
  assert.equal(result.pick, 'c2')
  assert.equal(result.fallback, true)
  assert.ok(result.reason.includes('咖'))
})

test('serialize / restore 保留等待和房间，且恢复后仍能继续', async t => {
  const ai = fakeAI()
  const { q } = makeQiaoer(t, { ai })
  q.submit(A, '烧鸡')
  q.submit(B, '曹操')
  await settle()
  q.postMessage(A, q.snapshot(A).room.id, '保存前的话')
  const saved = JSON.parse(JSON.stringify(q.serialize()))

  const restored = new Qiaoer({ ai, now: () => 1_800_000_000_000 + 1000 })
  assert.equal(restored.restore(saved), true)
  const state = restored.snapshot(A)
  assert.equal(state.phase, 'chat')
  assert.equal(state.room.messages[0].text, '保存前的话')
})

test('room 中发送过的消息不包含其他参与者的 sid', async t => {
  const ai = fakeAI()
  const { q } = makeQiaoer(t, { ai })
  q.submit(A, '烧鸡')
  q.submit(B, '曹操')
  await settle()
  q.postMessage(A, q.snapshot(A).room.id, '你好')
  const serialized = JSON.stringify(q.snapshot(A))
  assert.equal(serialized.includes(B), false)
  assert.equal(serialized.includes('"sid"'), false)
})

test('举报记录只留七天', async t => {
  const ai = fakeAI()
  const { q, advance } = makeQiaoer(t, { ai })
  q.submit(A, '烧鸡')
  q.submit(B, '曹操')
  await settle()
  q.report(A, q.snapshot(A).room.id)
  assert.equal(q.reports.length, 1)
  advance(8 * 24 * 60 * 60 * 1000)
  q.cleanup()
  assert.equal(q.reports.length, 0)
})

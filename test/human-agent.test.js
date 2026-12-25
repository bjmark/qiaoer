import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { Qiaoer } from '../src/qiaoer.js'
import { createHttpServer } from '../src/app.js'
import { defaultActivities } from '../src/activities/index.js'
import { LabClient } from '../src/human-agent/client.mjs'
import { PersonaChatModel } from '../src/human-agent/chat-model.mjs'
import {
  DEFAULT_PERSONA,
  buildSystemPrompt,
  buildTurnPrompt,
  pickWord,
} from '../src/human-agent/persona.mjs'
import { parseChatReply, parseDuetChoice } from '../src/human-agent/reply.mjs'
import { SimulatedHuman } from '../src/human-agent/simulated-human.mjs'
import { installRoomObserver } from '../experiments/human-agent/observe.mjs'
import { chooseFreshCast, markUsed } from '../src/human-agent/cast.mjs'
import { PERSONAS } from '../src/human-agent/persona.mjs'
import { DEFAULT_TIMING, openingDelay, replyDelays, withTiming } from '../src/human-agent/timing.mjs'
import { HumanAgentPool } from '../src/human-agent/pool.mjs'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const PUBLIC = path.resolve(__dirname, '..', 'public')
const HUMAN_SID = 'h'.repeat(32)

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))

async function waitFor(check, { timeoutMs = 5000, label = '条件' } = {}) {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    const value = await check()
    if (value) return value
    if (Date.now() > deadline) throw new Error(`waitFor 超时：${label}`)
    await sleep(15)
  }
}

function fastTiming(overrides = {}) {
  return {
    pollWaitingMs: 8,
    pollChatMs: 8,
    openingMinMs: 60,
    openingMaxMs: 60,
    debounceMinMs: 3,
    debounceMaxMs: 3,
    readMinMs: 0,
    readPerCharMs: 0,
    readMaxMs: 0,
    thinkMinMs: 0,
    thinkMaxMs: 0,
    typingBaseMs: 0,
    typingPerCharMinMs: 0,
    typingPerCharMaxMs: 0,
    typingMaxMs: 0,
    bubbleGapMinMs: 2,
    bubbleGapMaxMs: 2,
    distractionChance: 0,
    inviteWaitMinMs: 4,
    inviteWaitMaxMs: 4,
    leaveChance: 0,
    duetPollMs: 20,
    duetAnswerMinMs: 1,
    duetAnswerMaxMs: 1,
    ...overrides,
  }
}

async function startLab(t, options = {}) {
  const qiaoer = new Qiaoer({
    ai: {
      async choose(text, candidates) {
        return { pick: candidates[0].id, reason: '这是一句测试用的连心理由。' }
      },
    },
    waitMs: 60000,
    ...options,
  })
  const server = createHttpServer({ qiaoer, publicDir: PUBLIC, log: { error() {} } })
  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolve)
  })
  t.after(async () => {
    server.closeAllConnections?.()
    await new Promise(resolve => server.close(resolve))
  })
  return { qiaoer, base: `http://127.0.0.1:${server.address().port}` }
}

function scriptedModel(script, seen = []) {
  let index = 0
  return {
    seen,
    async complete({ system, prompt }) {
      seen.push({ system, prompt })
      const next = script[index]
      index += 1
      if (typeof next === 'function') return next(prompt)
      return next ?? '{"messages":["嗯"]}'
    },
  }
}

function agentTexts(state) {
  return (state.room?.messages ?? []).filter(message => !message.mine).map(message => message.text)
}

test('parseChatReply：只收 JSON 里的 1～3 条干净消息', () => {
  assert.deepEqual(parseChatReply('{"messages":["嗯"," 你：哈哈 "]}'), ['嗯', '哈哈'])
  assert.deepEqual(parseChatReply('```json\n{"messages":["好"]}\n```'), ['好'])
  assert.deepEqual(parseChatReply('好 {"messages":["ok"]} 完'), ['ok'])
  assert.deepEqual(parseChatReply('{"messages":["a","b","c","d"]}', { maxBubbles: 3 }), ['a', 'b', 'c'])
  assert.deepEqual(parseChatReply('{"messages":["先发这句","后一句不要"]}', { maxBubbles: 1 }), ['先发这句'])
})

test('parseChatReply：空、形状不对、不是 JSON 都抛错', () => {
  assert.throws(() => parseChatReply('{}'), /messages/)
  assert.throws(() => parseChatReply('{"messages":[]}'), /空/)
  assert.throws(() => parseChatReply('我觉得可以'), /JSON/)
  assert.throws(() => parseChatReply('{"messages":[{"foo":1}]}'), /空/)
})

test('parseDuetChoice：只认 like / meh / dislike', () => {
  assert.equal(parseDuetChoice('{"choice":"like"}'), 'like')
  assert.equal(parseDuetChoice('```json\n{"choice":"meh"}\n```'), 'meh')
  assert.equal(parseDuetChoice('{"choice":"dislike"} 好'), 'dislike')
  assert.equal(parseDuetChoice('like'), 'like')
  assert.throws(() => parseDuetChoice('{"choice":"love"}'), /like/)
  assert.throws(() => parseDuetChoice('我不知道'), /like/)
})

test('人设和提示词：把屋子的开头、聊天记录和此刻该做什么都带上', () => {
  const system = buildSystemPrompt()
  assert.match(system, /小满/)
  assert.match(system, /AI/)
  assert.match(system, /一起/)
  assert.match(system, /女生/)
  assert.match(system, /打错字/)
  assert.match(system, /从小红书来的/)
  assert.match(system, /先把问题答了/)
  assert.match(system, /你是怎么看出来的/)
  assert.match(system, /被你发现了/)
  assert.equal(system.includes('你就是一个真人'), false)

  const room = { yourWord: '热水', otherWord: '冬天', line: '热水和冬天凑到一起，像刚进屋的那口气。' }
  const messages = [
    { id: 'm1', mine: false, text: '你写的啥', at: 1 },
    { id: 'm2', mine: true, text: '热水', at: 2 },
  ]
  const reply = buildTurnPrompt({
    room,
    word: { text: '热水', note: '刚接的' },
    messages,
    trigger: { kind: 'reply' },
  })
  assert.match(reply, /冬天/)
  assert.match(reply, /热水和冬天/)
  assert.match(reply, /对方：你写的啥/)
  assert.match(reply, /你：热水/)
  assert.match(reply, /只输出/)
  assert.match(reply, /1 条短消息/)
  assert.match(buildSystemPrompt(), /最多 15 个字/)

  assert.match(buildTurnPrompt({ room, word: { text: '热水' }, messages: [], trigger: { kind: 'opening' } }), /对方还没开口/)
  assert.match(buildTurnPrompt({ room, word: { text: '热水' }, messages: [], trigger: { kind: 'invite', name: '一起听' } }), /一起听/)

  const picked = pickWord(DEFAULT_PERSONA, () => 0.5, ['热水'])
  assert.notEqual(picked.text, '热水')
  assert.ok(DEFAULT_PERSONA.words.some(item => item.text === picked.text))
})

test('节奏：回复延迟在把握的范围内，消息越多 gap 越多', () => {
  const timing = withTiming({ distractionChance: 0 })
  const delays = replyDelays({
    incomingChars: 20,
    outgoing: ['确实', '我也这么觉得', '你呢'],
    timing,
    random: () => 0.5,
  })
  assert.equal(delays.gapsMs.length, 2)
  assert.ok(delays.firstDelayMs > 0)
  assert.ok(delays.firstDelayMs >= timing.readMinMs + timing.thinkMinMs)
  assert.ok(delays.firstDelayMs < 30000)
  for (const gap of delays.gapsMs) assert.ok(gap > 0 && gap < 30000)
  assert.equal(openingDelay(withTiming({ openingMinMs: 100, openingMaxMs: 100 }), () => 0.5), 100)

  const noDistract = replyDelays({ incomingChars: 0, outgoing: ['嗯'], timing, random: () => 0.99 })
  assert.equal(noDistract.distractionMs, 0)
  assert.equal(DEFAULT_TIMING.maxBubbles, 1)
  assert.equal(DEFAULT_TIMING.softBubbleChars, 15)
})

test('整局：等词、配对、开场、回话、婉拒邀请、被问是不是 AI、对方离开', async t => {
  const { base, qiaoer } = await startLab(t)
  const human = new LabClient({ baseUrl: base, sid: HUMAN_SID })
  const first = await human.submit('冬天')
  assert.equal(first.phase, 'waiting')

  const seen = []
  const model = scriptedModel([
    '{"messages":["诶 好巧"]}',
    '{"messages":["热水 哈哈 刚接的"]}',
    '{"messages":["先不啦 我就想随便聊聊"]}',
    '{"messages":["你才是吧"]}',
  ], seen)
  const agentClient = new LabClient({ baseUrl: base })
  const sim = new SimulatedHuman({
    client: agentClient,
    model,
    wordInfo: { text: '热水', note: '刚接了杯热水' },
    timing: fastTiming(),
    random: () => 0.5,
    log: () => {},
  })
  const runPromise = sim.run()
  runPromise.catch(() => {})
  t.after(() => sim.stop())

  const chat = await waitFor(async () => {
    const state = await human.state()
    return state.phase === 'chat' ? state : null
  }, { label: '被配上' })
  assert.equal(chat.room.otherWord, '热水')
  assert.equal(chat.room.line, '这是一句测试用的连心理由。')
  assert.equal(qiaoer.rooms.size, 1)

  await waitFor(async () => agentTexts(await human.state()).length >= 1, { label: '开场白' })
  assert.deepEqual(agentTexts(await human.state()), ['诶 好巧'])
  assert.match(seen[0].system, /小满/)
  assert.match(seen[0].prompt, /对方还没开口/)

  const roomId = chat.room.id
  await human.message(roomId, '你写的啥词呀')
  await waitFor(async () => agentTexts(await human.state()).length >= 2, { label: '第一轮回话' })
  assert.equal(agentTexts(await human.state()).at(-1), '热水 哈哈 刚接的')
  assert.match(seen[1].prompt, /对方：你写的啥词呀/)

  await human.inviteActivity(roomId, 'unison')
  await waitFor(async () => {
    const state = await human.state()
    return state.room?.invites?.[0]?.status === 'declined'
  }, { label: '婉拒异口同声' })
  await waitFor(async () => agentTexts(await human.state()).length >= 3, { label: '婉拒后接一句' })
  assert.equal(agentTexts(await human.state()).at(-1), '先不啦 我就想随便聊聊')
  assert.match(seen[2].prompt, /邀请/)
  assert.equal((await human.state()).room.activity, null)

  await human.message(roomId, '你是 AI 吗')
  await waitFor(async () => agentTexts(await human.state()).length >= 4, { label: '被问是不是 AI' })
  assert.equal(agentTexts(await human.state()).at(-1), '你才是吧')

  const beforeLeave = await human.state()
  assert.equal(beforeLeave.room.messages.length, 6)
  await human.leave(roomId)
  const transcript = await runPromise

  assert.equal(transcript.ending.reason, 'other-left')
  assert.equal(transcript.ending.messageCount, 6)
  assert.deepEqual(transcript.messages.map(message => message.who), [
    'agent', 'human', 'agent', 'agent', 'human', 'agent',
  ])
  assert.deepEqual(transcript.turns.map(turn => turn.kind), ['opening', 'reply', 'invite', 'reply'])
  assert.equal(transcript.turns.filter(turn => turn.fallback).length, 0)
  assert.ok(transcript.turns.every(turn => turn.messages.length > 0))
  assert.equal(transcript.endedAt, new Date(transcript.ending.atMs).toISOString())
})

test('对方先开口时就不再发预设的开场白', async t => {
  const { base } = await startLab(t)
  const human = new LabClient({ baseUrl: base, sid: HUMAN_SID })
  await human.submit('雾')

  const model = scriptedModel(['{"messages":["诶 你也在啊"]}'])
  const sim = new SimulatedHuman({
    client: new LabClient({ baseUrl: base }),
    model,
    wordInfo: { text: '路灯', note: '回来路上盯着看了一会儿' },
    timing: fastTiming({ openingMinMs: 1000, openingMaxMs: 1000 }),
    random: () => 0.5,
    log: () => {},
  })
  const runPromise = sim.run()
  runPromise.catch(() => {})
  t.after(() => sim.stop())

  const chat = await waitFor(async () => {
    const state = await human.state()
    return state.phase === 'chat' ? state : null
  }, { label: '被配上' })
  await human.message(chat.room.id, '你好呀')

  await waitFor(async () => agentTexts(await human.state()).length >= 1, { label: '先回一句' })
  assert.deepEqual(agentTexts(await human.state()), ['诶 你也在啊'])
  assert.deepEqual(model.seen.length, 1)

  await human.leave(chat.room.id)
  const transcript = await runPromise
  assert.deepEqual(transcript.turns.map(turn => turn.kind), ['reply'])
  assert.equal(transcript.messages.filter(message => message.who === 'human').length, 1)
})

test('PersonaChatModel：没有凭据就说不配置，complete 会明确拒绝', async () => {
  const model = new PersonaChatModel({
    matcher: {
      isConfigured: () => false,
      credential: () => null,
      endpoint: 'http://127.0.0.1:1/never',
      model: 'test-model',
    },
  })
  assert.equal(model.isConfigured(), false)
  await assert.rejects(
    () => model.complete({ system: 's', prompt: 'p' }),
    /没有可用的 DeepSeek 凭据/,
  )
})

test('实验观察日志：把每一条 postMessage 都记下来', async t => {
  const { qiaoer } = await startLab(t)
  const file = path.join(os.tmpdir(), `qiaoer-observer-${process.pid}-${Date.now()}.jsonl`)
  t.after(() => fs.rmSync(file, { force: true }))
  installRoomObserver(qiaoer, file)

  const first = 'a'.repeat(32)
  const second = 'b'.repeat(32)
  qiaoer.submit(first, '烧鸡')
  qiaoer.submit(second, '曹操')
  await waitFor(() => qiaoer.rooms.size === 1, { label: '观察日志用的房间' })
  const room = [...qiaoer.rooms.values()][0]
  qiaoer.postMessage(first, room.id, '你好呀')
  qiaoer.postMessage(second, room.id, '嘿嘿')

  const events = fs.readFileSync(file, 'utf8').trim().split('\n').map(line => JSON.parse(line))
  assert.equal(events.length, 2)
  assert.deepEqual(events.map(event => event.message.text), ['你好呀', '嘿嘿'])
  assert.equal(events[0].roomId, room.id)
  assert.equal(events[0].sid, first)
})

test('轮换：用过的人设和词不再出现', () => {
  const used = { usedPersonaIds: ['xiaoman'], usedWords: ['晒被子'] }
  const first = chooseFreshCast(used, () => 0, ['海风'])
  assert.notEqual(first.persona.id, 'xiaoman')
  assert.notEqual(first.wordInfo.text, '海风')
  assert.notEqual(first.wordInfo.text, '晒被子')

  markUsed(used, first)
  const second = chooseFreshCast(used, () => 0)
  assert.notEqual(second.persona.id, first.persona.id)
  markUsed(used, second)
  assert.throws(() => chooseFreshCast(used, () => 0), /没有没用过/)
  assert.equal(PERSONAS.length, 3)
})

test('随机的主动离开：说一句告别，然后自己先走', async t => {
  const { base } = await startLab(t)
  const human = new LabClient({ baseUrl: base, sid: HUMAN_SID })
  await human.submit('雨')

  const model = scriptedModel([
    '{"messages":["诶 好巧"]}',
    '{"messages":["我先走啦 拜拜"]}',
  ])
  const sim = new SimulatedHuman({
    client: new LabClient({ baseUrl: base }),
    model,
    wordInfo: { text: '海风', note: '傍晚骑车的时候，海风一直往脸上吹。' },
    timing: fastTiming({
      leaveAfterMinTurns: 1,
      leaveChance: 1,
      leaveAfterMessageMinMs: 1,
      leaveAfterMessageMaxMs: 1,
    }),
    random: () => 0.5,
    log: () => {},
  })
  const runPromise = sim.run()
  runPromise.catch(() => {})
  t.after(() => sim.stop())

  const ended = await waitFor(async () => {
    const state = await human.state()
    return state.phase === 'ended' ? state : null
  }, { label: '仿真访客主动离开' })
  assert.equal(ended.ending.reason, 'other-left')

  const transcript = await runPromise
  assert.equal(transcript.ending.reason, 'left')
  assert.deepEqual(transcript.turns.map(turn => turn.kind), ['opening', 'leave'])
  assert.equal(transcript.messages.at(-1).text, '我先走啦 拜拜')
})

test('刚要发时对方又说了新话：这一版作废，重新听', async t => {
  const { base } = await startLab(t)
  const human = new LabClient({ baseUrl: base, sid: HUMAN_SID })
  await human.submit('雾')

  let roomId = null
  let calls = 0
  const prompts = []
  const model = {
    async complete({ prompt }) {
      prompts.push(prompt)
      calls += 1
      if (calls === 1) {
        setTimeout(() => { human.message(roomId, '第二句').catch(() => {}) }, 10)
        return '{"messages":["第一句"]}'
      }
      return '{"messages":["答第二句"]}'
    },
  }
  const sim = new SimulatedHuman({
    client: new LabClient({ baseUrl: base }),
    model,
    wordInfo: { text: '路灯', note: '回来路上盯着看了一会儿' },
    timing: fastTiming({
      openingMinMs: 5000,
      openingMaxMs: 5000,
      readMinMs: 80,
      readPerCharMs: 0,
      readMaxMs: 80,
    }),
    random: () => 0.5,
    log: () => {},
  })
  const runPromise = sim.run()
  runPromise.catch(() => {})
  t.after(() => sim.stop())

  const chat = await waitFor(async () => {
    const state = await human.state()
    return state.phase === 'chat' ? state : null
  }, { label: '被配上' })
  roomId = chat.room.id
  await human.message(roomId, '你好')

  await waitFor(async () => agentTexts(await human.state()).length >= 1, { label: '回新话' })
  assert.deepEqual(agentTexts(await human.state()), ['答第二句'])
  assert.equal(calls, 2)
  assert.equal(prompts[1].includes('第二句'), true)

  await human.leave(roomId)
  const transcript = await runPromise
  assert.deepEqual(transcript.turns.map(turn => turn.kind), ['reply'])
  assert.deepEqual(transcript.turns[0].messages, ['答第二句'])
})

test('接受「一起听」：十段都表态，最后收成一张结果卡', async t => {
  const duet = {
    countdownMs: 120,
    clipMs: 280,
    choicesMs: 60,
    leadMs: 10,
    skipMs: 40,
    advanceMs: 40,
    maxMs: 30000,
    inviteMs: 3000,
  }
  const { base } = await startLab(t, { activities: defaultActivities({ duet }) })
  const human = new LabClient({ baseUrl: base, sid: HUMAN_SID })
  await human.submit('雨')

  const model = scriptedModel(Array.from({ length: 10 }, () => '{"choice":"like"}'))
  const sim = new SimulatedHuman({
    client: new LabClient({ baseUrl: base }),
    model,
    wordInfo: { text: '路灯', note: '回来路上盯着看了一会儿' },
    timing: fastTiming({ openingMinMs: 1000, openingMaxMs: 1000 }),
    random: () => 0.5,
    log: () => {},
  })
  const runPromise = sim.run()
  runPromise.catch(() => {})
  t.after(() => sim.stop())

  const chat = await waitFor(async () => {
    const state = await human.state()
    return state.phase === 'chat' ? state : null
  }, { label: '被配上' })
  await human.inviteActivity(chat.room.id, 'duet')

  const started = await waitFor(async () => {
    const state = await human.state()
    return state.room?.activity?.type === 'duet' ? state : null
  }, { label: '接受一起听的邀请' })
  assert.equal(started.room.activity.phase, 'countdown')

  let completed = null
  const deadline = Date.now() + 15000
  while (Date.now() < deadline) {
    const state = await human.state()
    if (state.phase === 'ended') break
    if (state.room && !state.room.activity && state.room.activityResults?.length) {
      completed = state
      break
    }
    const activity = state.room?.activity
    if (activity?.type === 'duet' && activity.choicesOpen && !activity.myChoice) {
      await human.answerDuet(chat.room.id, 'like')
    }
    await sleep(10)
  }
  assert.ok(completed, '一起听应该走完十段')
  assert.equal(completed.room.activityResults.at(-1).type, 'duet')
  assert.equal(completed.room.activityResults.at(-1).tone, 'complete')
  await waitFor(() => sim.transcript.duets.at(-1)?.result?.tone === 'complete', {
    label: 'AI 搭子也看见了一起听的结果',
  })

  await human.leave(chat.room.id)
  const transcript = await runPromise
  assert.equal(transcript.duets.length, 1)
  assert.equal(transcript.duets[0].answers.length, 10)
  assert.deepEqual(transcript.duets[0].answers.map(answer => answer.index), [0, 1, 2, 3, 4, 5, 6, 7, 8, 9])
  assert.ok(transcript.duets[0].answers.every(answer => answer.choice === 'like'))
  assert.equal(transcript.duets[0].result?.tone, 'complete')
  assert.equal(transcript.ending.reason, 'other-left')
  assert.equal(transcript.turns.length, 0)
})

test('正式版 AgentPool：有人单独等了一会儿，会自动来一个 AI 搭子', async t => {
  const { base, qiaoer } = await startLab(t)
  const model = scriptedModel(['{"messages":["诶 好巧"]}'])
  const pool = new HumanAgentPool({
    qiaoer,
    baseUrl: base,
    waitMs: 20,
    tickMs: 5,
    timing: fastTiming({ openingMinMs: 20, openingMaxMs: 20 }),
    random: () => 0.5,
    createModel: () => model,
    log: () => {},
  })
  pool.start()
  t.after(() => pool.stop())

  const human = new LabClient({ baseUrl: base, sid: HUMAN_SID })
  await human.submit('雨')
  const chat = await waitFor(async () => {
    const state = await human.state()
    return state.phase === 'chat' ? state : null
  }, { timeoutMs: 3000, label: 'AI 搭子自动补位' })
  assert.ok(PERSONAS.some(persona => persona.words.some(word => word.text === chat.room.otherWord)))

  await waitFor(async () => agentTexts(await human.state()).length >= 1, { label: 'AI 搭子开口' })
  assert.equal(agentTexts(await human.state())[0], '诶 好巧')

  await human.leave(chat.room.id)
  await waitFor(() => pool.activeCount === 0, { label: 'AI 搭子这一轮收场' })
})

test('AgentPool：最多同时 3 位 AI；有空位后，下一位等着的人会被接上', async t => {
  const { base, qiaoer } = await startLab(t)
  const model = { async complete() { return '{"messages":["诶 好巧"]}' } }
  const pool = new HumanAgentPool({
    qiaoer,
    baseUrl: base,
    waitMs: 20,
    tickMs: 5,
    timing: fastTiming({ openingMinMs: 20, openingMaxMs: 20 }),
    random: () => 0.5,
    createModel: () => model,
    log: () => {},
  })
  pool.start()
  t.after(() => pool.stop())

  const clients = [1, 2, 3, 4].map(n => new LabClient({ baseUrl: base, sid: `human-${n}`.padEnd(32, 'x') }))
  const rooms = []
  for (let i = 0; i < 3; i += 1) {
    await clients[i].submit(`词${i}`)
    const chat = await waitFor(async () => {
      const state = await clients[i].state()
      return state.phase === 'chat' ? state : null
    }, { timeoutMs: 3000, label: `第 ${i + 1} 位 AI 搭子` })
    rooms.push(chat.room.id)
  }
  assert.equal(pool.activeCount, 3)

  await clients[3].submit('第四个词')
  await sleep(120)
  assert.equal((await clients[3].state()).phase, 'waiting')
  assert.equal(pool.activeCount, 3)

  await clients[0].leave(rooms[0])
  const fourth = await waitFor(async () => {
    const state = await clients[3].state()
    return state.phase === 'chat' ? state : null
  }, { timeoutMs: 3000, label: '空出名额后的第四位' })
  rooms.push(fourth.room.id)
  assert.equal(pool.activeCount, 3)

  for (let i = 1; i < 4; i += 1) await clients[i].leave(rooms[i])
  await waitFor(() => pool.activeCount === 0, { label: '三位 AI 搭子都收场' })
})

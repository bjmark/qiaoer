/**
 * 异口同声：同一道题，两个人各自悄悄写，再一起翻开。
 *
 * 翻牌前，对方的答案只在服务端的 state 里，不会放进给这边的视图中。
 * 五道题不评对错，也没有分数；结束后把两组答案一起留在聊天里。
 */

import { ActivityError } from './registry.js'
import { cleanActivityText, countWord, sameAnswer, shuffled } from './text.js'

export const UNISON_PROMPTS = [
  '用一种天气，形容你现在的心情。',
  '如果今晚是一道菜，它会是什么？',
  '脑子里第一个冒出来的颜色。',
  '给此刻窗外的风景起个名字。',
  '如果城市里能多一个地方，你希望是什么？',
  '挑一个字，送给今天。',
  '如果现在能瞬移，你想去哪儿？',
  '第一反应想到的动物。',
  '用一种声音，形容此刻的安静。',
  '明天醒来，第一件想做的小事。',
  '现在最想喝的一口东西。',
  '给「周末」换一个新名字。',
  '此刻离你最近的一件东西。',
  '如果有一台只做一件小事的机器，你希望它做什么？',
  '一秒钟之内，你能想起的一首歌。',
  '用一种颜色，形容「刚刚好」。',
  '你最想收到怎样的早安？',
]

export const UNISON_DEFAULTS = {
  rounds: 5,
  answerMs: 90_000,
  revealMs: 15_000,
  maxAnswer: 24,
  maxMs: 15 * 60_000,
  inviteMs: 60_000,
}

function finishAnswering(state, now, timing) {
  const left = state.answers[0]
  const right = state.answers[1]
  state.history.push({
    prompt: state.prompts[state.round],
    answers: [left, right],
    same: sameAnswer(left, right),
  })
  state.phase = 'reveal'
  state.revealEndsAt = now + timing.revealMs
}

/** 翻开之后，走到下一题。返回 true 表示这一局写完了。 */
function nextRound(state, now, timing) {
  if (state.round + 1 >= state.prompts.length) {
    state.phase = 'finished'
    state.revealEndsAt = 0
    return true
  }
  state.round += 1
  state.answers = [null, null]
  state.phase = 'answering'
  state.answerEndsAt = now + timing.answerMs
  state.revealEndsAt = 0
  return false
}

function advanceState(state, now, timing) {
  let changed = false
  if (state.phase === 'answering' && now >= state.answerEndsAt) {
    finishAnswering(state, now, timing)
    changed = true
  }
  if (state.phase === 'reveal' && now >= state.revealEndsAt) {
    changed = true
    const finished = nextRound(state, now, timing)
    return { changed, finished }
  }
  return { changed, finished: state.phase === 'finished' }
}

export function createUnisonActivity(options = {}) {
  const timing = { ...UNISON_DEFAULTS, ...options }
  const random = typeof options.random === 'function' ? options.random : Math.random
  const promptPool = options.prompts ?? UNISON_PROMPTS

  return {
    id: 'unison',
    name: '异口同声',
    mark: '同',
    blurb: '同一道题，各自写一句，再一起翻开。',
    detail: '各自悄悄写一个词或一句话。翻开之前，谁也看不见谁的答案。',
    durationHint: '大约三分钟',
    stopLabel: '先不玩了',
    inviteMs: timing.inviteMs,
    maxMs: timing.maxMs,

    create({ now }) {
      if (!Array.isArray(promptPool) || promptPool.length < timing.rounds) {
        throw new ActivityError('activity_unavailable', '这次的问题还没准备好。', 503)
      }
      const prompts = shuffled(promptPool, random).slice(0, timing.rounds)
      return {
        phase: 'answering',
        round: 0,
        prompts,
        answers: [null, null],
        history: [],
        answerEndsAt: now + timing.answerMs,
        revealEndsAt: 0,
      }
    },

    advance(state, { now }) {
      return advanceState(state, now, timing)
    },

    act(state, { now, index, action, value }) {
      if (action === 'answer') {
        if (state.phase !== 'answering') {
          throw new ActivityError('already_revealed', '这一题已经翻开了，等下一题吧。', 409)
        }
        const answer = cleanActivityText(value, timing.maxAnswer)
        if (state.answers[index] !== null) {
          if (state.answers[index] === answer) return { changed: false }
          throw new ActivityError('already_answered', '这一题已经写过了，不能改。', 409)
        }
        state.answers[index] = answer
        if (state.answers[0] !== null && state.answers[1] !== null) {
          finishAnswering(state, now, timing)
        }
        return { changed: true }
      }

      if (action === 'next') {
        if (state.phase !== 'reveal') {
          throw new ActivityError('not_now', '还没翻开呢，先等一等。', 409)
        }
        const finished = nextRound(state, now, timing)
        return { changed: true, finished }
      }

      throw new ActivityError('unknown_action', '异口同声不认识这个动作。', 400)
    },

    view(state, { now, index }) {
      const reveal = state.phase === 'reveal'
      const mine = state.answers[index] || null
      const theirs = reveal ? state.answers[index === 0 ? 1 : 0] || null : null
      return {
        phase: reveal ? 'reveal' : 'answering',
        round: state.round + 1,
        total: state.prompts.length,
        prompt: state.prompts[state.round],
        maxAnswer: timing.maxAnswer,
        myAnswer: mine,
        theirAnswer: theirs,
        theirDone: Boolean(state.answers[index === 0 ? 1 : 0]),
        same: reveal && sameAnswer(state.answers[0], state.answers[1]),
        sharedCount: state.history.filter(entry => entry.same).length,
        answerInMs: state.phase === 'answering' ? Math.max(0, state.answerEndsAt - now) : 0,
        revealInMs: reveal ? Math.max(0, state.revealEndsAt - now) : 0,
      }
    },

    result(state, { index, reason, endedBy }) {
      if (reason === 'stopped') {
        return {
          tone: 'stopped',
          title: '异口同声先停在这里。',
          detail: index === endedBy
            ? '是你在中途按了停。你们还在同一间屋里，可以接着聊。'
            : '对方中途按了停。你们还在同一间屋里，可以接着聊。',
          items: [],
        }
      }
      if (reason === 'timeout') {
        return {
          tone: 'stopped',
          title: '异口同声先停在这里。',
          detail: '这次写得久了些，巧儿先把它合上。你们还在同一间屋里，可以接着聊。',
          items: [],
        }
      }

      const total = state.prompts.length
      const shared = state.history.filter(entry => entry.same).length
      const detail = shared > 0
        ? `有${countWord(shared)}道，你们写下了一模一样的答案。`
        : '一次也没撞上，不过两边的想法都翻开了。'

      return {
        tone: 'complete',
        title: `${countWord(total)}道题，都翻开了。`,
        detail,
        items: state.history.map(entry => ({
          kind: 'pair',
          prompt: entry.prompt,
          mine: entry.answers[index] ?? '',
          theirs: entry.answers[index === 0 ? 1 : 0] ?? '',
          same: entry.same,
        })),
      }
    },
  }
}

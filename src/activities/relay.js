/**
 * 一起接一句：巧儿起个开头，两个人轮流接，一人一句。
 *
 * 这是协作，不是比赛。写到第六句就收尾，留下完整的故事。
 * 轮到谁，由服务端管；客户端只能传句子，不能传「现在该我了」。
 */

import { ActivityError } from './registry.js'
import { cleanActivityText, countWord, shuffled } from './text.js'

export const RELAY_OPENINGS = [
  '凌晨两点，便利店门口有人留下了一把伞。',
  '我醒来时，发现窗外的月亮被搬到了客厅里。',
  '电梯在十三楼停下，门打开，里面是昨天的我。',
  '手机上多了一张照片，拍的是明天下午的公园。',
  '一只猫坐在门口，好像有话要说。',
  '我们同时收到了一封没有署名的信。',
  '最后一班公交车来了，但司机是一只熊。',
  '我在旧书里翻到一张车票，日期是下周三。',
  '雨停之后，楼下那家店突然改了个名字。',
  '钟表店的老板递给我一块表，说它比我早到了十分钟。',
  '我们在楼顶发现了一扇本来没有的门。',
  '你说今晚不困，可电话那头传来了潮水声。',
]

export const RELAY_DEFAULTS = {
  turns: 6,
  maxLine: 30,
  maxMs: 20 * 60_000,
  inviteMs: 60_000,
}

function storyFor(state, index) {
  return [
    { kind: 'line', by: 'opening', text: state.opening },
    ...state.lines.map(line => ({
      kind: 'line',
      by: line.by === index ? 'you' : 'other',
      text: line.text,
    })),
  ]
}

export function createRelayActivity(options = {}) {
  const timing = { ...RELAY_DEFAULTS, ...options }
  const random = typeof options.random === 'function' ? options.random : Math.random
  const openings = options.openings ?? RELAY_OPENINGS

  return {
    id: 'relay',
    name: '一起接一句',
    mark: '接',
    blurb: '给一个开头，两个人轮流接一句。',
    detail: '一人接一句，六句之后收尾。不用文采，写到哪儿算哪儿。',
    durationHint: '大约三分钟',
    stopLabel: '先不写了',
    inviteMs: timing.inviteMs,
    maxMs: timing.maxMs,

    create({ now, index }) {
      if (!Array.isArray(openings) || openings.length === 0) {
        throw new ActivityError('activity_unavailable', '故事的开头还没准备好。', 503)
      }
      const opening = shuffled(openings, random)[0]
      return {
        phase: 'writing',
        opening,
        lines: [],
        current: index === 0 ? 1 : 0,
        startedAt: now,
      }
    },

    advance() {
      return { changed: false }
    },

    act(state, { now, index, action, value }) {
      if (action !== 'write') {
        throw new ActivityError('unknown_action', '一起接一句不认识这个动作。', 400)
      }
      if (state.phase !== 'writing') {
        throw new ActivityError('not_now', '这个故事已经写完了。', 409)
      }
      if (state.current !== index) {
        throw new ActivityError('not_your_turn', '这一句等对方先接。', 409)
      }

      const text = cleanActivityText(value, timing.maxLine)
      state.lines.push({ text, by: index })
      if (state.lines.length >= timing.turns) {
        state.phase = 'finished'
        state.finishedAt = now
        return { changed: true, finished: true }
      }
      state.current = index === 0 ? 1 : 0
      return { changed: true }
    },

    view(state, { index }) {
      return {
        phase: 'writing',
        lines: storyFor(state, index),
        turn: state.lines.length,
        total: timing.turns,
        maxLine: timing.maxLine,
        yourTurn: state.current === index,
      }
    },

    result(state, { index, reason, endedBy }) {
      const items = storyFor(state, index)
      if (reason === 'stopped') {
        return {
          tone: 'stopped',
          title: '故事先停在这里。',
          detail: index === endedBy
            ? '是你在中途按了停。写下的这些，先留在这一页。'
            : '对方中途按了停。写下的这些，先留在这一页。',
          items,
        }
      }
      if (reason === 'timeout') {
        return {
          tone: 'stopped',
          title: '故事先停在这里。',
          detail: '这次写得久了些，巧儿先把它合上。写下的这些，先留在这一页。',
          items,
        }
      }
      return {
        tone: 'complete',
        title: `${countWord(timing.turns)}句，接成了一个故事。`,
        detail: '开头是巧儿给的，后面是你们一起写的。',
        items,
      }
    },
  }
}

/**
 * “像真人”的节奏：不是一发消息就秒回。
 *
 * 这里只做本地实验用的粗粒度模拟：读一会儿、想一会儿、按字数打一会儿字。
 * 所有数值都可以从外部覆盖，方便测试，也方便之后调参。
 */

export const DEFAULT_TIMING = Object.freeze({
  pollWaitingMs: 800,
  pollChatMs: 900,

  openingMinMs: 12000,
  openingMaxMs: 32000,

  debounceMinMs: 1000,
  debounceMaxMs: 2400,

  readMinMs: 1100,
  readPerCharMs: 60,
  readMaxMs: 6000,

  thinkMinMs: 1200,
  thinkMaxMs: 3500,

  typingBaseMs: 500,
  typingPerCharMinMs: 100,
  typingPerCharMaxMs: 180,
  typingMaxMs: 8000,

  bubbleGapMinMs: 800,
  bubbleGapMaxMs: 2500,

  // 人不是一直盯着屏幕：偶尔“走神”多等一会儿。
  distractionChance: 0.2,
  distractionMinMs: 5000,
  distractionMaxMs: 20000,

  inviteWaitMinMs: 5000,
  inviteWaitMaxMs: 12000,

  // 聊着聊着，也可能自己先走：每隔几轮有一点概率。
  leaveAfterMinTurns: 4,
  leaveChance: 0.08,
  leaveAfterMessageMinMs: 1600,
  leaveAfterMessageMaxMs: 3600,

  // 一起听：看歌看得多快、什么时候选喜欢/没感觉/不喜欢。
  duetPollMs: 500,
  duetAnswerMinMs: 800,
  duetAnswerMaxMs: 9000,

  // 第一轮复盘之后：默认只发一条；超过 15 字就算长，会退回去重写。
  maxBubbles: 1,
  maxBubbleChars: 30,
  softBubbleChars: 15,
})

export function withTiming(overrides = {}) {
  return { ...DEFAULT_TIMING, ...overrides }
}

export function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value))
}

export function randomBetween(min, max, random = Math.random) {
  if (max <= min) return min
  return min + random() * (max - min)
}

function charCount(text) {
  return [...String(text ?? '')].length
}

/** 发一条消息要“打字”多久。 */
export function typingDuration(text, timing = DEFAULT_TIMING, random = Math.random) {
  const chars = Math.min(charCount(text), 160)
  const perChar = randomBetween(timing.typingPerCharMinMs, timing.typingPerCharMaxMs, random)
  return Math.min(timing.typingMaxMs, timing.typingBaseMs + chars * perChar)
}

/** 刚配对成功，等多久先开口。 */
export function openingDelay(timing = DEFAULT_TIMING, random = Math.random) {
  return Math.round(randomBetween(timing.openingMinMs, timing.openingMaxMs, random))
}

/** 续上的消息之间的停顿：打字 + 一点空隙。 */
export function bubbleGaps(messages, timing = DEFAULT_TIMING, random = Math.random) {
  return messages.slice(1).map(text => Math.round(
    typingDuration(text, timing, random) + randomBetween(timing.bubbleGapMinMs, timing.bubbleGapMaxMs, random),
  ))
}

/**
 * 回一轮消息：从看到对方消息起，到第一条发出去要等多久，
 * 以及后面每条之间隔多久。
 */
export function replyDelays({ incomingChars = 0, outgoing = [], timing = DEFAULT_TIMING, random = Math.random }) {
  const readMs = Math.min(timing.readMaxMs, timing.readMinMs + incomingChars * timing.readPerCharMs)
  const thinkMs = randomBetween(timing.thinkMinMs, timing.thinkMaxMs, random)
  const distracted = random() < timing.distractionChance
  const distractionMs = distracted
    ? randomBetween(timing.distractionMinMs, timing.distractionMaxMs, random)
    : 0
  const firstTypingMs = typingDuration(outgoing[0] ?? '', timing, random)
  const firstDelayMs = Math.round(readMs + thinkMs + distractionMs + firstTypingMs)
  return {
    firstDelayMs,
    gapsMs: bubbleGaps(outgoing, timing, random),
    readMs,
    thinkMs,
    distractionMs,
    firstTypingMs,
  }
}

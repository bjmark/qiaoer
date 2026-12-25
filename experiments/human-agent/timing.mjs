/**
 * “像真人”的节奏：不是一发消息就秒回。
 *
 * 这里只做本地实验用的粗粒度模拟：读一会儿、想一会儿、按字数打一会儿字。
 * 所有数值都可以从外部覆盖，方便测试，也方便之后调参。
 */

export const DEFAULT_TIMING = Object.freeze({
  pollWaitingMs: 800,
  pollChatMs: 900,

  openingMinMs: 6500,
  openingMaxMs: 16000,

  debounceMinMs: 700,
  debounceMaxMs: 1600,

  readMinMs: 700,
  readPerCharMs: 45,
  readMaxMs: 4500,

  thinkMinMs: 500,
  thinkMaxMs: 1800,

  typingBaseMs: 260,
  typingPerCharMinMs: 70,
  typingPerCharMaxMs: 125,
  typingMaxMs: 7000,

  bubbleGapMinMs: 350,
  bubbleGapMaxMs: 1000,

  // 人不是一直盯着屏幕：小概率“走神”多等一会儿。
  distractionChance: 0.07,
  distractionMinMs: 3000,
  distractionMaxMs: 9000,

  inviteWaitMinMs: 3000,
  inviteWaitMaxMs: 8000,

  maxBubbles: 3,
  maxBubbleChars: 180,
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

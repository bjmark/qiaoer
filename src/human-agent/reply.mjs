/** 把模型吐出来的东西，擦干净成“要发出去的几条消息”。 */

export class ChatReplyError extends Error {
  constructor(message, options = {}) {
    super(message)
    this.name = 'ChatReplyError'
    this.code = options.code || 'bad_reply'
  }
}

function stripFence(text) {
  return String(text ?? '')
    .trim()
    .replace(/^```(?:json|JSON)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim()
}

function oneBubble(value) {
  if (typeof value === 'string') return value
  if (value && typeof value === 'object' && typeof value.text === 'string') return value.text
  return ''
}

/** 要发给用户之前，顺手去掉模型可能多写的“你：”“小满：”开头。 */
function cleanBubble(text) {
  return String(text ?? '')
    .replace(/^\s*(?:你|我|小满|对方)\s*[：:]\s*/u, '')
    .replace(/\r\n?/g, '\n')
    .trim()
}

export function parseChatReply(raw, { maxBubbles = 3, maxBubbleChars = 180 } = {}) {
  const text = stripFence(raw)
  let value = null
  try {
    value = JSON.parse(text)
  } catch {
    const first = text.indexOf('{')
    const last = text.lastIndexOf('}')
    if (first >= 0 && last > first) {
      try { value = JSON.parse(text.slice(first, last + 1)) } catch { /* 见下 */ }
    }
  }
  if (value === null) {
    // 模型偶尔不按 JSON 来。与其把整段说明文字发出去，不如让调用方重试或兜底。
    throw new ChatReplyError('模型没有返回可读的 JSON', { code: 'bad_json' })
  }

  let list = null
  if (Array.isArray(value)) list = value
  else if (value && Array.isArray(value.messages)) list = value.messages
  else if (value && typeof value.messages === 'string') list = [value.messages]
  else if (typeof value === 'string') list = [value]
  if (!Array.isArray(list)) throw new ChatReplyError('模型没有在 messages 里给消息', { code: 'bad_shape' })

  const messages = list
    .map(oneBubble)
    .map(cleanBubble)
    .filter(Boolean)
    .slice(0, maxBubbles)
    .map(item => {
      const chars = [...item]
      return chars.length > maxBubbleChars ? chars.slice(0, maxBubbleChars).join('').trim() : item
    })
    .filter(Boolean)

  if (messages.length === 0) throw new ChatReplyError('模型给了空消息', { code: 'empty' })
  return messages
}

const DUET_CHOICES = new Set(['like', 'meh', 'dislike'])

/** 一起听时的选择：只要 like / meh / dislike 这三个之一。 */
export function parseDuetChoice(raw) {
  const text = stripFence(raw)
  let value = null
  try {
    value = JSON.parse(text)
  } catch {
    const first = text.indexOf('{')
    const last = text.lastIndexOf('}')
    if (first >= 0 && last > first) {
      try { value = JSON.parse(text.slice(first, last + 1)) } catch { /* 见下 */ }
    }
  }
  let choice = ''
  if (typeof value === 'string') choice = value.trim().toLowerCase()
  else if (value && typeof value.choice === 'string') choice = value.choice.trim().toLowerCase()
  else if (DUET_CHOICES.has(text.trim().toLowerCase())) choice = text.trim().toLowerCase()
  if (!DUET_CHOICES.has(choice)) {
    throw new ChatReplyError('一起听的选择不是 like / meh / dislike', { code: 'bad_duet_choice' })
  }
  return choice
}

/** 文字类活动共用的小工具：洗净一句、比一比、数个数。 */

import { safetyIssue } from '../safety.js'
import { ActivityError } from './registry.js'

/**
 * 活动里的回答和故事句子都走这里。只留普通空白，不收控制字符。
 * 不是完整的审核，和聊天、等词共用同一个薄薄的安全门槛。
 */
export function cleanActivityText(raw, max, { multiline = false } = {}) {
  if (typeof raw !== 'string') {
    throw new ActivityError('bad_text', '写一个词，或一句话。', 400)
  }

  let text = raw
    .replace(/\r\n?/g, '\n')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')

  if (multiline) {
    text = text.replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n')
  } else {
    text = text.replace(/\s+/gu, ' ')
  }
  text = text.trim()

  const length = [...text].length
  if (length === 0) throw new ActivityError('empty_answer', '还没写呢。', 400)
  if (length > max) {
    throw new ActivityError('too_long', `最多 ${max} 个字，这一句有 ${length} 个。`, 400)
  }
  const issue = safetyIssue(text)
  if (issue) throw new ActivityError('blocked', issue, 422)
  return text
}

/** 「晴」和「晴。」算同一个答案；英文不分大小写。 */
export function answerKey(raw) {
  const original = String(raw ?? '').trim().toLowerCase()
  if (!original) return ''
  const key = original
    .normalize('NFKC')
    .replace(/^[\s\p{P}]+|[\s\p{P}]+$/gu, '')
    .replace(/\s+/gu, '')
  return key || original
}

export function sameAnswer(left, right) {
  if (typeof left !== 'string' || typeof right !== 'string') return false
  const a = answerKey(left)
  return a !== '' && a === answerKey(right)
}

const CN_NUMBERS = ['零', '一', '两', '三', '四', '五', '六', '七', '八', '九', '十']

export function countWord(value) {
  const number = Math.trunc(Number(value) || 0)
  return number >= 0 && number < CN_NUMBERS.length ? CN_NUMBERS[number] : String(number)
}

export function shuffled(list, random = Math.random) {
  const copy = [...list]
  for (let index = copy.length - 1; index > 0; index -= 1) {
    const other = Math.floor(random() * (index + 1))
    ;[copy[index], copy[other]] = [copy[other], copy[index]]
  }
  return copy
}

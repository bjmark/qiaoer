/**
 * The lightest possible front door.
 *
 * This is deliberately not a moderation system. It only catches the most
 * obvious spam and abuse so an anonymous room does not start at zero.
 * A real deployment should put a proper moderation service in front.
 */

const BLOCKED = [
  '傻逼', '傻b', '傻比', '操你妈', '肏你妈', '草泥马', '婊子', '贱人',
  '去死', '死全家', '滚你妈', '你妈死了', '鸡巴', '强奸', '轮奸',
  '约炮', '裸聊', '援交', '卖淫', '嫖娼',
]

const URL_RE = /(?:https?:\/\/|www\.|ftp:\/\/)/i
const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/
const PHONE_RE = /(?<!\d)1[3-9]\d{9}(?!\d)/
const REPEAT_RE = /(.)\1{29,}/u

export function safetyIssue(text) {
  if (URL_RE.test(text)) return '这里只收词和句子，不收链接。'
  if (EMAIL_RE.test(text)) return '别留邮箱啦，这里只收词和句子。'
  if (PHONE_RE.test(text)) return '别留电话啦，这里只收词和句子。'
  if (REPEAT_RE.test(text)) return '这一句太长啦，换个短一点的。'
  const lower = text.toLowerCase()
  for (const word of BLOCKED) {
    if (lower.includes(word)) return '换一种说法吧，巧儿不收这一句。'
  }
  return null
}

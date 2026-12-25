/**
 * 轮换人设和词：每轮都换一个没出现过的人、一个没写过的词。
 *
 * 用过的记在 .work/human-agent/used.json（不进 git）。
 * 上一轮聊过“小满”“晒被子”，下一轮就不会再撞上同一个。
 */

import fs from 'node:fs'
import path from 'node:path'
import { PERSONAS } from './persona.mjs'

export function emptyUsed() {
  return { usedPersonaIds: [], usedWords: [] }
}

export function readUsed(file) {
  try {
    const data = JSON.parse(fs.readFileSync(file, 'utf8'))
    return {
      usedPersonaIds: Array.isArray(data.usedPersonaIds) ? data.usedPersonaIds : [],
      usedWords: Array.isArray(data.usedWords) ? data.usedWords : [],
    }
  } catch {
    return emptyUsed()
  }
}

export function writeUsed(file, used) {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 })
  const temp = `${file}.tmp`
  fs.writeFileSync(temp, JSON.stringify(used, null, 2), { mode: 0o600 })
  fs.renameSync(temp, file)
}

/**
 * 从没用过的人里挑一个，再从 ta 的词里挑一个没用过、也不等于对方词的。
 * 返回 { persona, wordInfo }。
 */
export function chooseFreshCast(used, random = Math.random, avoidWords = []) {
  const fresh = PERSONAS
    .filter(persona => !used.usedPersonaIds.includes(persona.id))
    .map(persona => ({
      persona,
      words: persona.words.filter(word =>
        !used.usedWords.includes(word.text) && !avoidWords.includes(word.text)),
    }))
    .filter(item => item.words.length > 0)

  if (fresh.length === 0) {
    throw new Error('没有没用过的人设 / 词了。去 persona.mjs 里再加一个吧。')
  }

  const choice = fresh[Math.floor(random() * fresh.length) % fresh.length]
  const wordInfo = choice.words[Math.floor(random() * choice.words.length) % choice.words.length]
  return { persona: choice.persona, wordInfo }
}

export function markUsed(used, { persona, wordInfo }) {
  if (!used.usedPersonaIds.includes(persona.id)) used.usedPersonaIds.push(persona.id)
  if (!used.usedWords.includes(wordInfo.text)) used.usedWords.push(wordInfo.text)
  return used
}

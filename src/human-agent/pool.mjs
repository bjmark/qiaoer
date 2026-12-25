/**
 * 正式版的「AI 搭子」调度。
 *
 * 一个人写下词、单独等了一会儿之后，池子会替他/她请来一位现在没在忙的、
 * 没用过的人设，让 ta 按和浏览器一样的 HTTP 接口走完整场。
 *
 * 有人单独等够 waitMs，且还有空位时就请一位；默认最多 3 位同时在线。
 * 从不让两位 AI 搭子互相配对。
 * 不把聊天正文写到盘上；日志里也不打印内容。
 */

import { LabClient } from './client.mjs'
import { PersonaChatModel } from './chat-model.mjs'
import { SimulatedHuman } from './simulated-human.mjs'
import { PERSONAS } from './persona.mjs'

export class HumanAgentPool {
  constructor({
    qiaoer,
    baseUrl = `http://127.0.0.1:${process.env.PORT || 4317}`,
    waitMs = 20_000,
    maxActive = 3,
    tickMs = 1_000,
    log = () => {},
    random = Math.random,
    timing = {},
    createModel = () => new PersonaChatModel(),
    createClient = null,
  } = {}) {
    if (!qiaoer) throw new Error('HumanAgentPool 需要一个 qiaoer')
    this.qiaoer = qiaoer
    this.baseUrl = baseUrl
    this.waitMs = waitMs
    this.maxActive = Math.max(1, Math.floor(Number(maxActive) || 3))
    this.tickMs = tickMs
    this.log = log
    this.random = random
    this.timing = timing
    this.createModel = createModel
    this.createClient = createClient ?? (() => new LabClient({ baseUrl: this.baseUrl }))

    this.timer = null
    this.sessions = new Map() // client.sid → session
    this.agentSids = new Set()
    this.attemptedEntryIds = new Set()
    this.seenBySid = new Map()
    this.lastPersonaId = null
  }

  start() {
    if (this.timer) return
    this.timer = setInterval(() => {
      try { this.tick() } catch (error) { this.log(`AI 搭子调度出了点错：${error.message}`) }
    }, this.tickMs)
    this.timer.unref?.()
  }

  stop() {
    if (this.timer) clearInterval(this.timer)
    this.timer = null
    for (const session of this.sessions.values()) session.sim.stop?.()
  }

  get activeCount() {
    return this.sessions.size
  }

  /** 每一秒看一眼池子；有人单独待够了、又有空位，就让 AI 搭子去陪。 */
  tick(now = Date.now()) {
    for (const id of this.attemptedEntryIds) {
      if (!this.qiaoer.entries?.has?.(id)) this.attemptedEntryIds.delete(id)
    }

    for (const session of [...this.sessions.values()]) this.#watchSession(session, now)
    if (this.sessions.size >= this.maxActive) return

    const waiting = this.qiaoer.presentEntries(now).filter(entry => !this.agentSids.has(entry.sid))
    if (waiting.length !== 1) return
    const entry = waiting[0]
    if (now - entry.createdAt < this.waitMs) return
    if (this.attemptedEntryIds.has(entry.id)) return

    this.attemptedEntryIds.add(entry.id)
    const cast = this.#pickCast(entry)
    let client
    try {
      client = this.createClient()
      const sim = new SimulatedHuman({
        client,
        model: this.createModel(),
        persona: cast.persona,
        wordInfo: cast.wordInfo,
        timing: this.timing,
        random: this.random,
        log: () => {},
      })
      const session = {
        client,
        sim,
        entrySid: entry.sid,
        startedAt: now,
        cancelling: false,
      }
      this.agentSids.add(client.sid)
      this.sessions.set(client.sid, session)

      session.runPromise = sim.run()
      Promise.resolve(session.runPromise).then(
        () => this.log('AI 搭子这一轮结束了。'),
        () => this.log('AI 搭子这一轮没有走到最后。'),
      ).finally(() => {
        if (this.sessions.get(client.sid) === session) this.sessions.delete(client.sid)
        this.agentSids.delete(client.sid)
      })
      this.log(`有人单独等了 ${Math.max(0, Math.round((now - entry.createdAt) / 1000))} 秒；AI 搭子来陪 ta。`)
    } catch (error) {
      if (client) {
        this.sessions.delete(client.sid)
        this.agentSids.delete(client.sid)
      }
      this.log(`AI 搭子没能来：${error.message}`)
    }
  }

  /** 如果等的人先走了、又没配上，就让 AI 搭子收回自己的词，别占着池子。 */
  #watchSession(session, now) {
    if (!session || session.cancelling) return
    if (this.qiaoer.getRoom(session.client.sid)) return
    const stillWaiting = this.qiaoer.presentEntries(now).some(entry => entry.sid === session.entrySid)
    if (stillWaiting) return
    if (now - session.startedAt < 5000) return
    session.cancelling = true
    session.sim.stop?.()
    Promise.resolve().then(() => session.client.cancelEntry()).catch(() => {})
    this.log('等的人先走了；AI 搭子把自己的词收了回来。')
  }

  /** 同一个人不连着碰见同一个身份；同一个词也不立刻重复。 */
  #pickCast(entry) {
    const seen = this.seenBySid.get(entry.sid) ?? { personas: [], words: [] }
    let personas = PERSONAS.filter(persona => !seen.personas.includes(persona.id))
    if (personas.length === 0) {
      seen.personas = []
      personas = [...PERSONAS]
    }
    if (personas.length > 1) {
      const withoutLast = personas.filter(persona => persona.id !== this.lastPersonaId)
      if (withoutLast.length > 0) personas = withoutLast
    }
    const persona = personas[Math.floor(this.random() * personas.length) % personas.length]

    let words = persona.words.filter(word => word.text !== entry.text && !seen.words.includes(word.text))
    if (words.length === 0) words = persona.words.filter(word => word.text !== entry.text)
    if (words.length === 0) words = persona.words
    const wordInfo = words[Math.floor(this.random() * words.length) % words.length]

    if (!seen.personas.includes(persona.id)) seen.personas.push(persona.id)
    if (!seen.words.includes(wordInfo.text)) seen.words.push(wordInfo.text)
    this.seenBySid.set(entry.sid, seen)
    if (this.seenBySid.size > 400) {
      const oldest = this.seenBySid.keys().next().value
      this.seenBySid.delete(oldest)
    }
    this.lastPersonaId = persona.id
    return { persona, wordInfo }
  }
}

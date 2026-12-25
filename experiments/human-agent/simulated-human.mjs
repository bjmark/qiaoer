/**
 * 一个“仿真访客”的实验实现：它像真人一样等词、被配上、然后在同一个房间里聊天。
 *
 * 平时聊天；对方递来「一起听」会接受并听完；其它活动会婉拒。它自己不发邀请。
 * 所有外发动作都走和浏览器相同的接口。
 */

import { safetyIssue } from '../../src/safety.js'
import {
  DEFAULT_PERSONA,
  buildDuetChoicePrompt,
  buildDuetChoiceSystem,
  buildSystemPrompt,
  buildTurnPrompt,
  pickWord,
} from './persona.mjs'
import {
  DEFAULT_TIMING,
  openingDelay,
  randomBetween,
  replyDelays,
  withTiming,
} from './timing.mjs'
import { parseChatReply, parseDuetChoice } from './reply.mjs'

function nowIso(ms = Date.now()) {
  return new Date(ms).toISOString()
}

function messageChars(text) {
  return [...String(text ?? '')].length
}

export class SimulatedHuman {
  constructor({
    client,
    model,
    persona = DEFAULT_PERSONA,
    wordInfo = null,
    timing = {},
    random = Math.random,
    sleep = ms => new Promise(resolve => setTimeout(resolve, ms)),
    log = () => {},
    onUpdate = null,
    maxTurns = 40,
  }) {
    if (!client) throw new Error('SimulatedHuman 需要一个 client')
    if (!model || typeof model.complete !== 'function') throw new Error('SimulatedHuman 需要一个 model.complete')
    this.client = client
    this.model = model
    this.persona = persona
    this.wordInfo = wordInfo ?? pickWord(persona, random)
    this.timing = withTiming(timing)
    this.random = random
    this.sleep = sleep
    this.log = log
    this.onUpdate = onUpdate
    this.maxTurns = maxTurns
    this.systemPrompt = buildSystemPrompt(persona)

    this.stopped = false
    this._startedAt = Date.now()
    this.transcript = {
      experiment: 'human-agent',
      version: 1,
      startedAt: nowIso(this._startedAt),
      persona: { id: persona.id, name: persona.name },
      word: { text: this.wordInfo.text, note: this.wordInfo.note || '' },
      room: null,
      messages: [],
      turns: [],
      duets: [],
      ending: null,
    }
    this._seenMessageIds = new Set()
    this._recordedRoomId = null
  }

  stop() {
    this.stopped = true
  }

  #emit() {
    if (typeof this.onUpdate === 'function') this.onUpdate(this.transcript)
  }

  /** 把一次 snapshot 里没记过的东西补进 transcript。 */
  #applyState(state) {
    if (!state) return
    const now = Date.now()
    if (state.room) {
      const room = state.room
      if (this._recordedRoomId !== room.id || !this.transcript.room) {
        this._recordedRoomId = room.id
        this.transcript.room = {
          id: room.id,
          yourWord: room.yourWord,
          otherWord: room.otherWord,
          line: room.line,
          startedAt: nowIso(room.startedAt),
          startedAtMs: room.startedAt,
        }
      }
      for (const message of room.messages) {
        if (this._seenMessageIds.has(message.id)) continue
        this._seenMessageIds.add(message.id)
        this.transcript.messages.push({
          id: message.id,
          who: message.mine ? 'agent' : 'human',
          text: message.text,
          at: nowIso(message.at),
          atMs: message.at,
        })
      }
    }
    if (state.phase === 'ended' && state.ending) {
      const ending = state.ending
      this.transcript.ending = {
        at: nowIso(ending.at),
        atMs: ending.at,
        reason: ending.reason,
        messageCount: ending.messageCount,
        durationMs: ending.durationMs,
        line: ending.line,
      }
      this.transcript.endedAt = nowIso(ending.at)
    }
    this.#emit()
  }

  async #getState() {
    let lastError = null
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        const state = await this.client.state()
        this.#applyState(state)
        return state
      } catch (error) {
        lastError = error
        this.log(`拿状态失败（第 ${attempt + 1} 次）：${error.message}`)
        await this.sleep(400 * (attempt + 1))
      }
    }
    throw lastError ?? new Error('拿不到状态')
  }

  /** 把模型叫醒，让它按人设写一条短消息；太长就退回去重写一次。 */
  async #writeMessages({ prompt, triggerKind }) {
    let lastError = null
    for (let attempt = 1; attempt <= 2; attempt += 1) {
      try {
        const attemptPrompt = attempt === 1
          ? prompt
          : `${prompt}\n\n（上一次写得太长了。重写：只写 1 条，最多 ${this.timing.softBubbleChars} 个字，别解释。）`
        const raw = await this.model.complete({ system: this.systemPrompt, prompt: attemptPrompt })
        let messages = parseChatReply(raw, {
          maxBubbles: this.timing.maxBubbles,
          maxBubbleChars: this.timing.maxBubbleChars,
        })
        // 服务器那边的过滤比我们更严；先挡一次，免得整条消息被退回来。
        messages = messages.filter(text => !safetyIssue(text))
        if (messages.length > 0) {
          const longest = Math.max(...messages.map(text => [...text].length))
          if (attempt === 1 && longest > this.timing.softBubbleChars) {
            lastError = new Error(`太长了（${longest} 字）`)
            this.log(`这轮没写好（第 ${attempt} 次）：${lastError.message}`)
            continue
          }
          return { messages, raw, fallback: false }
        }
        lastError = new Error('模型的话被安全过滤全拦了')
      } catch (error) {
        lastError = error
        this.log(`这轮没写好（第 ${attempt} 次）：${error.message}`)
      }
    }
    const fallbackByKind = {
      opening: ['诶 好巧'],
      invite: ['先不啦'],
      leave: ['我先走啦 拜拜'],
      reply: ['嗯嗯'],
      nudge: ['？'],
    }
    const messages = fallbackByKind[triggerKind] ?? ['嗯嗯']
    this.log(`用了兜底话：${JSON.stringify(messages)}`)
    return { messages, raw: '', fallback: true, error: lastError?.message }
  }

  /** 等对方把这一串消息打完（安静一小会儿）再动手。 */
  async #waitForQuiet(state, roomId) {
    let latest = state
    const quietMs = Math.round(randomBetween(
      this.timing.debounceMinMs,
      this.timing.debounceMaxMs,
      this.random,
    ))
    for (let i = 0; i < 60; i += 1) {
      if (latest.phase !== 'chat' || !latest.room || latest.room.id !== roomId) {
        return { state: latest, ended: true }
      }
      const humanMessages = latest.room.messages.filter(message => !message.mine)
      const newest = humanMessages.at(-1)?.at ?? 0
      const age = (latest.serverNow ?? Date.now()) - newest
      if (age >= quietMs) return { state: latest, ended: false }
      await this.sleep(Math.max(40, Math.min(250, quietMs - age)))
      latest = await this.#getState()
    }
    return { state: latest, ended: latest.phase !== 'chat' }
  }

  async #postBubble(roomId, text) {
    try {
      const state = await this.client.message(roomId, text)
      this.#applyState(state)
      return state
    } catch (error) {
      if (error.status === 429) {
        this.log('发得太快了，等一下再发。')
        await this.sleep(2500)
        const state = await this.client.message(roomId, text)
        this.#applyState(state)
        return state
      }
      throw error
    }
  }

  /**
   * 做一轮：可能说第一句、回一句，或者婉拒邀请后接一句。
   * 返回最新的 state 和已处理到第几条“对方消息”。
   */
  async #takeTurn({ state, roomId, handledHumanCount, trigger }) {
    let latest = state
    if (trigger.kind !== 'opening') {
      const quieted = await this.#waitForQuiet(latest, roomId)
      latest = quieted.state
      if (quieted.ended) return { state: latest, handledHumanCount, ended: true }
    } else {
      latest = await this.#getState()
      if (latest.phase !== 'chat' || !latest.room || latest.room.id !== roomId) {
        return { state: latest, handledHumanCount, ended: true }
      }
    }

    const room = latest.room
    const humanMessages = room.messages.filter(message => !message.mine)
    // 对 opening：等的时候对方已经先开口了，就不抢着说第一句了。
    if (trigger.kind === 'opening' && humanMessages.length > handledHumanCount) {
      return { state: latest, handledHumanCount, ended: false, skipped: true }
    }
    if (trigger.kind !== 'opening' && trigger.kind !== 'invite' && trigger.kind !== 'leave'
      && humanMessages.length === handledHumanCount) {
      return { state: latest, handledHumanCount, ended: false, skipped: true }
    }

    const incoming = humanMessages.slice(handledHumanCount)
    const incomingChars = incoming.reduce((total, message) => total + messageChars(message.text), 0)
    const nextHandled = humanMessages.length
    const startedAtMs = Date.now()
    const prompt = buildTurnPrompt({ room, word: this.wordInfo, messages: room.messages, trigger })
    const written = await this.#writeMessages({ prompt, triggerKind: trigger.kind })
    const messages = written.messages

    // 写的时候对方可能已经走开了，或者又说了新话。
    if (trigger.kind === 'opening') {
      const check = await this.#getState()
      if (check.phase !== 'chat' || !check.room || check.room.id !== roomId) {
        return { state: check, handledHumanCount, ended: true }
      }
      if (check.room.messages.some(message => !message.mine)) {
        return { state: check, handledHumanCount, ended: false, skipped: true }
      }
      latest = check
    }

    const delays = replyDelays({
      incomingChars,
      outgoing: messages,
      timing: this.timing,
      random: this.random,
    })

    this.log(`准备回 ${messages.length} 条（等 ${delays.firstDelayMs}ms，后面 ${JSON.stringify(delays.gapsMs)}）`)
    await this.sleep(delays.firstDelayMs)

    // 等的时候对方又发来新话：刚才想好的这一版作废，重新听他说话。
    // 不然就会出现“上一轮没答完又冒出下一句”的排队感。
    const beforeSend = await this.#getState()
    if (beforeSend.phase !== 'chat' || !beforeSend.room || beforeSend.room.id !== roomId) {
      return { state: beforeSend, handledHumanCount, ended: true }
    }
    const latestHumanCount = beforeSend.room.messages.filter(message => !message.mine).length
    if (latestHumanCount > nextHandled) {
      this.log('刚要发，对方又说了新话，重新听一遍。')
      return { state: beforeSend, handledHumanCount, ended: false, skipped: true }
    }

    let after = latest
    let sentCount = 0
    let roomClosed = false
    for (let i = 0; i < messages.length; i += 1) {
      if (i > 0) await this.sleep(delays.gapsMs[i - 1] ?? 0)
      if (this.stopped) break
      try {
        after = await this.#postBubble(roomId, messages[i])
        sentCount += 1
        this.log(`说了：${messages[i]}`)
      } catch (error) {
        if (error.status === 409 || error.status === 404) {
          this.log('房间已经散了，不说了。')
          roomClosed = true
          break
        }
        this.log(`这句没发出去：${error.message}`)
        break
      }
      if (after.phase !== 'chat') break
    }

    // 房间刚好在说话的时候散了：再拿一次快照，好把“散场票根”也记下来。
    if (roomClosed) {
      try {
        after = await this.client.state()
        this.#applyState(after)
      } catch { /* 拿不到也照样结束这一轮 */ }
    }

    if (sentCount > 0) {
      this.transcript.turns.push({
        kind: trigger.kind,
        startedAt: nowIso(startedAtMs),
        sentAt: nowIso(Date.now()),
        incomingChars,
        messages: messages.slice(0, sentCount),
        plannedMessages: messages,
        firstDelayMs: delays.firstDelayMs,
        gapsMs: delays.gapsMs,
        readMs: delays.readMs,
        thinkMs: delays.thinkMs,
        distractionMs: delays.distractionMs,
        fallback: written.fallback,
        ...(written.error ? { error: written.error } : {}),
      })
      this.#emit()
    }

    return {
      state: after,
      handledHumanCount: nextHandled,
      ended: roomClosed || this.stopped || after.phase !== 'chat',
    }
  }

  /** 一起听时，按这个人设的口味选 like / meh / dislike。 */
  async #chooseDuetChoice(activity) {
    const prompt = buildDuetChoicePrompt({ activity })
    for (let attempt = 1; attempt <= 2; attempt += 1) {
      try {
        const raw = await this.model.complete({
          system: buildDuetChoiceSystem(this.persona),
          prompt,
        })
        return parseDuetChoice(raw)
      } catch (error) {
        this.log(`一起听选不出来（第 ${attempt} 次）：${error.message}`)
      }
    }
    const roll = this.random()
    return roll < 0.45 ? 'like' : roll < 0.8 ? 'meh' : 'dislike'
  }

  /**
   * 对方接受了「一起听」之后，一段一段听下去。
   * 到能表态的时候，过一会儿再选；等别人说话的时候只看不说。
   */
  async #playDuet(state) {
    const roomId = state.room.id
    const activityId = state.room.activity.id
    const record = { id: activityId, startedAt: nowIso(), answers: [], result: null }
    this.transcript.duets.push(record)
    this.log('接受了「一起听」，开始听。')
    this.#emit()

    let lastIndex = null
    let choice = null
    let dueAt = null

    while (!this.stopped) {
      if (state.phase !== 'chat' || !state.room) break
      const activity = state.room.activity
      if (!activity || activity.id !== activityId) break

      if (activity.index !== lastIndex) {
        lastIndex = activity.index
        choice = null
        dueAt = null
      }

      if (choice === null && activity.clip) {
        choice = await this.#chooseDuetChoice(activity)
        this.log(`第 ${activity.index + 1} 段「${activity.clip.title}」——想选 ${choice}`)
      }

      if (choice !== null && activity.myChoice === null && activity.choicesOpen) {
        if (dueAt === null) {
          const left = Math.max(0, Number(activity.clipLeftMs) || 0)
          const cap = Math.max(0, left - 50)
          const wait = Math.min(
            cap,
            Math.round(randomBetween(
              this.timing.duetAnswerMinMs,
              this.timing.duetAnswerMaxMs,
              this.random,
            )),
          )
          dueAt = Date.now() + wait
          this.log(`这一段等 ${wait}ms 再选。`)
        }
        if (Date.now() < dueAt) {
          await this.sleep(Math.min(this.timing.duetPollMs, dueAt - Date.now()))
          state = await this.#getState()
          continue
        }
        try {
          state = await this.client.answerDuet(roomId, choice)
          this.#applyState(state)
          this.log(`选了：${choice}`)
          record.answers.push({
            index: activity.index,
            title: activity.clip?.title || '',
            artist: activity.clip?.artist || '',
            choice,
            at: nowIso(),
          })
          dueAt = null
          continue
        } catch (error) {
          this.log(`这一选没送到：${error.message}`)
          await this.sleep(Math.max(200, this.timing.duetPollMs))
          state = await this.#getState()
          continue
        }
      }

      await this.sleep(this.timing.duetPollMs)
      state = await this.#getState()
    }

    record.finishedAt = nowIso()
    record.result = state.room?.activityResults?.at(-1) ?? null
    this.#emit()
    this.log(`一起听结束（选了 ${record.answers.length} 次）。`)
    return state
  }

  /** 提交自己的词，开始等；被配上了就聊到散场或超时。 */
  async run() {
    this._startedAt = Date.now()
    this.transcript.startedAt = nowIso(this._startedAt)
    const submitted = await this.client.submit(this.wordInfo.text)
    this.#applyState(submitted)
    this.log(`写下了词「${this.wordInfo.text}」，开始等。`)

    let state = submitted
    let currentRoomId = null
    let handledHumanCount = 0
    let openingDone = false
    let openingDueAt = 0
    const declinedInvites = new Set()
    const inviteDueAt = new Map()
    let pendingInviteNames = []
    let turns = 0

    try {
      while (!this.stopped) {
        if (state.phase === 'ended' || state.phase === 'idle') break
        if (state.phase === 'waiting') {
          await this.sleep(this.timing.pollWaitingMs)
          state = await this.#getState()
          continue
        }
        if (state.phase !== 'chat' || !state.room) break

        let room = state.room
        if (room.id !== currentRoomId) {
          currentRoomId = room.id
          handledHumanCount = 0
          openingDone = false
          openingDueAt = Date.now() + openingDelay(this.timing, this.random)
          pendingInviteNames = []
          this.#applyState(state)
          this.log(`配上了：${JSON.stringify(room.yourWord)} ↔ ${JSON.stringify(room.otherWord)}；理由：${room.line}`)
        }

        // 正在一起听：这一段由 #playDuet 接管（选歌、等拍子、回到聊天）。
        if (room.activity) {
          openingDone = true
          state = await this.#playDuet(state)
          continue
        }

        // “一起”的邀请：一起听就接；别的活动婉拒。
        const pendingFromOther = (room.invites || []).filter(invite =>
          !invite.mine && invite.status === 'pending' && !declinedInvites.has(invite.id))
        for (const invite of pendingFromOther) {
          if (!inviteDueAt.has(invite.id)) {
            inviteDueAt.set(invite.id, Date.now() + Math.round(randomBetween(
              this.timing.inviteWaitMinMs, this.timing.inviteWaitMaxMs, this.random)))
          }
        }
        const dueInvites = pendingFromOther.filter(invite => inviteDueAt.get(invite.id) <= Date.now())
        if (dueInvites.length > 0) {
          let acceptedDuet = false
          for (const invite of dueInvites) {
            if (invite.activityId === 'duet') {
              inviteDueAt.delete(invite.id)
              declinedInvites.add(invite.id)
              try {
                state = await this.client.acceptInvite(room.id, invite.id)
                this.#applyState(state)
                acceptedDuet = Boolean(state.room?.activity)
                if (acceptedDuet) {
                  pendingInviteNames = []
                  this.log('接受了「一起听」的邀请。')
                }
              } catch (error) {
                this.log(`接受一起听没成功（可能已经过期）：${error.message}`)
              }
              if (acceptedDuet) break
              continue
            }
            try {
              state = await this.client.declineInvite(room.id, invite.id)
              this.#applyState(state)
            } catch (error) {
              this.log(`婉拒邀请没成功（可能已经过期）：${error.message}`)
            }
            declinedInvites.add(invite.id)
            inviteDueAt.delete(invite.id)
            pendingInviteNames.push(invite.name || '一起')
          }
          if (state.phase !== 'chat' || !state.room) continue
          room = state.room
          if (acceptedDuet || room.activity) continue
        }

        const hasWaitingInvite = pendingFromOther.some(invite => inviteDueAt.has(invite.id))
        const humanMessages = room.messages.filter(message => !message.mine)
        const newCount = humanMessages.length - handledHumanCount

        if (newCount > 0 || pendingInviteNames.length > 0) {
          const trigger = pendingInviteNames.length > 0
            ? { kind: 'invite', name: pendingInviteNames.at(-1) }
            : { kind: 'reply' }
          const result = await this.#takeTurn({ state, roomId: room.id, handledHumanCount, trigger })
          state = result.state
          handledHumanCount = result.handledHumanCount
          openingDone = true
          pendingInviteNames = []
          if (result.ended) continue
          if (result.skipped) continue
          turns += 1
        } else if (!openingDone && !hasWaitingInvite && Date.now() >= openingDueAt) {
          const result = await this.#takeTurn({
            state,
            roomId: room.id,
            handledHumanCount,
            trigger: { kind: 'opening' },
          })
          state = result.state
          handledHumanCount = result.handledHumanCount
          openingDone = true
          if (result.ended) continue
          if (result.skipped) continue
          turns += 1
        } else {
          await this.sleep(this.timing.pollChatMs)
          state = await this.#getState()
          continue
        }

        if (turns >= this.maxTurns) {
          this.log(`到了这一轮的对话上限（${this.maxTurns}），先停下。`)
          break
        }

        if (turns >= this.timing.leaveAfterMinTurns && this.random() < this.timing.leaveChance) {
          this.log(`第 ${turns} 轮，这次随机决定自己先走。`)
          const leaving = await this.#takeTurn({
            state,
            roomId: room.id,
            handledHumanCount,
            trigger: { kind: 'leave' },
          })
          state = leaving.state
          handledHumanCount = leaving.handledHumanCount
          if (leaving.ended) continue
          if (leaving.skipped) continue
          turns += 1
          if (!leaving.ended && state.phase === 'chat') {
            const pause = Math.round(randomBetween(
              this.timing.leaveAfterMessageMinMs,
              this.timing.leaveAfterMessageMaxMs,
              this.random,
            ))
            await this.sleep(pause)
            try {
              state = await this.client.leave(room.id)
              this.#applyState(state)
              this.transcript.leftByAgent = true
            } catch (error) {
              this.log(`主动离开没成功：${error.message}`)
            }
          }
          break
        }
      }
    } catch (error) {
      this.transcript.error = error.message
      this.log(`仿真访客出错：${error.message}`)
      throw error
    } finally {
      this.transcript.endedAt = this.transcript.endedAt || nowIso()
      this.#emit()
    }

    this.log(`这一轮结束了：${this.transcript.ending?.reason || '没有走到配对的结束画面'}`)
    return this.transcript
  }
}

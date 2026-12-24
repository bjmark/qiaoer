/**
 * 巧儿的大脑：词池、匹配、房间、倒计时。
 *
 * 这里不碰 HTTP，也不碰磁盘；时间与选词器都能注入，方便测试。
 */

import { randomBytes } from 'node:crypto'
import { safetyIssue } from './safety.js'
import { fallbackChoose } from './ai.js'
import { ActivityError, defaultActivities } from './activities/index.js'

export class QiaoerError extends Error {
  constructor(status, code, message) {
    super(message)
    this.name = 'QiaoerError'
    this.status = status
    this.code = code
  }
}

const MIN = 60 * 1000

export const DEFAULTS = {
  waitMs: 10 * MIN,       // 一个词在池子里最多等 10 分钟
  idleMs: 10 * MIN,       // 聊天室连续 10 分钟没人说话就散场
  presenceMs: 45 * 1000,  // 只有最近 45 秒还在场的人才会被配到
  endingMs: 10 * MIN,     // “散场”画面保留 10 分钟
  inviteMs: 60 * 1000,    // 没有自己定时的活动，一张邀请等对方点头的默认时间
  activityMaxMs: 20 * MIN, // 兜底：再长的活动也不能把房间永远占着
  appointmentWindowMs: 24 * 60 * MIN, // 只约未来 24 小时里的时间
  appointmentSlotMs: 10 * MIN,         // 预约按十分钟一格
  appointmentLeadMs: 60 * 1000,        // 太近的时间来不及
  appointmentGraceMs: 5 * MIN,         // 到点后留五分钟，提醒“该写词了”
  maxWord: 80,
  maxMessage: 500,
  maxCandidates: 30,
}

function makeId(prefix, bytes = 6) {
  return `${prefix}_${randomBytes(bytes).toString('hex')}`
}

function cleanBase(raw) {
  if (typeof raw !== 'string') throw new QiaoerError(400, 'bad_text', '写一个词，或一句话。')
  // 去掉除换行、制表符之外的控制字符。
  return raw.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
}

export function normalizeWord(raw, max = DEFAULTS.maxWord) {
  const text = cleanBase(raw).replace(/\s+/gu, ' ').trim()
  const length = [...text].length
  if (length === 0) throw new QiaoerError(400, 'empty', '写一个词，或一句话。')
  if (length > max) throw new QiaoerError(400, 'too_long', `最多 ${max} 个字，这一句有 ${length} 个。`)
  return text
}

export function normalizeMessage(raw, max = DEFAULTS.maxMessage) {
  const text = cleanBase(raw)
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
  const length = [...text].length
  if (length === 0) throw new QiaoerError(400, 'empty', '说点什么吧。')
  if (length > max) throw new QiaoerError(400, 'too_long', `最多 ${max} 个字，这一句有 ${length} 个。`)
  return text
}

export function validSid(sid) {
  return typeof sid === 'string' && /^[A-Za-z0-9_-]{16,64}$/.test(sid)
}

export class Qiaoer {
  constructor(options = {}) {
    const settings = { ...DEFAULTS, ...options }
    this.waitMs = settings.waitMs
    this.idleMs = settings.idleMs
    this.presenceMs = settings.presenceMs
    this.endingMs = settings.endingMs
    this.inviteMs = settings.inviteMs
    this.activityMaxMs = settings.activityMaxMs
    this.appointmentWindowMs = settings.appointmentWindowMs
    this.appointmentSlotMs = settings.appointmentSlotMs
    this.appointmentLeadMs = settings.appointmentLeadMs
    this.appointmentGraceMs = settings.appointmentGraceMs
    this.maxWord = settings.maxWord
    this.maxMessage = settings.maxMessage
    this.maxCandidates = settings.maxCandidates
    this.activities = options.activities ?? defaultActivities()
    this.now = options.now ?? Date.now
    this.ai = options.ai ?? null
    this.log = options.log ?? (() => {})

    this.entries = new Map()
    this.rooms = new Map()
    this.endings = new Map()
    this.reports = []
    this.appointments = new Map() // sid → { at, createdAt }：一个人只留一个“我几点来”

    this.lastAiErrorAt = 0
    this.onChange = null

    this._queue = []
    this._queued = new Set()
    this._matching = false
  }

  // ───────────────────────── 持久化 ─────────────────────────

  serialize() {
    return {
      version: 1,
      savedAt: this.now(),
      entries: [...this.entries.values()],
      rooms: [...this.rooms.values()],
      endings: [...this.endings.entries()],
      reports: this.reports.slice(-200),
      appointments: [...this.appointments].map(([sid, item]) => ({ sid, ...item })),
    }
  }

  restore(data) {
    if (!data || data.version !== 1) return false
    try {
      this.entries = new Map()
      for (const entry of Array.isArray(data.entries) ? data.entries : []) {
        if (entry && typeof entry.id === 'string' && typeof entry.sid === 'string'
          && typeof entry.text === 'string' && Number.isFinite(entry.createdAt)) {
          this.entries.set(entry.id, entry)
        }
      }
      this.rooms = new Map()
      for (const room of Array.isArray(data.rooms) ? data.rooms : []) {
        if (room && typeof room.id === 'string' && room.a && room.b && Array.isArray(room.messages)) {
          room.invites = Array.isArray(room.invites) ? room.invites : []
          room.activityResults = Array.isArray(room.activityResults) ? room.activityResults : []
          if (!room.activity || typeof room.activity.type !== 'string' || !this.activities.get(room.activity.type)) {
            room.activity = null
          }
          this.rooms.set(room.id, room)
        }
      }
      this.endings = new Map(Array.isArray(data.endings) ? data.endings : [])
      this.reports = Array.isArray(data.reports) ? data.reports : []
      this.appointments = new Map()
      for (const item of Array.isArray(data.appointments) ? data.appointments : []) {
        if (item && validSid(item.sid) && Number.isFinite(item.at)) {
          this.appointments.set(item.sid, { at: item.at, createdAt: Number.isFinite(item.createdAt) ? item.createdAt : item.at })
        }
      }
      return true
    } catch {
      return false
    }
  }

  // ───────────────────────── 查询 ─────────────────────────

  getEntry(sid) {
    for (const entry of this.entries.values()) if (entry.sid === sid) return entry
    return null
  }

  getRoom(sid) {
    for (const room of this.rooms.values()) if (room.a.sid === sid || room.b.sid === sid) return room
    return null
  }

  isPresent(entry, now = this.now()) {
    return now - entry.lastSeenAt <= this.presenceMs && now - entry.createdAt < this.waitMs
  }

  presentEntries(now = this.now()) {
    return [...this.entries.values()].filter(entry => this.isPresent(entry, now))
  }

  /** 返回某位匿名来客此刻该看见的全部内容。 */
  snapshot(sid) {
    const now = this.now()
    const changed = this.cleanup(now)
    const entry = this.getEntry(sid)
    if (entry) entry.lastSeenAt = now
    const room = this.getRoom(sid)
    const ending = this.endings.get(sid) ?? null

    let phase = 'idle'
    if (room) phase = 'chat'
    else if (entry) phase = 'waiting'
    else if (ending) phase = 'ended'

    const waitingCount = this.presentEntries(now).filter(item => item.sid !== sid).length

    const result = {
      serverNow: now,
      phase,
      waitingCount,
      appointments: this.#appointmentView(sid, now),
      activities: this.activities.list(),
      aiTrouble: this.lastAiErrorAt > 0 && now - this.lastAiErrorAt < 2 * MIN,
      entry: entry ? {
        text: entry.text,
        createdAt: entry.createdAt,
        expiresInMs: Math.max(0, entry.createdAt + this.waitMs - now),
      } : null,
      room: room ? this.#roomView(room, sid, now) : null,
      ending: ending ? {
        at: ending.at,
        reason: ending.reason,
        yourWord: ending.yourWord,
        otherWord: ending.otherWord,
        line: ending.line,
        messageCount: ending.messageCount,
        durationMs: ending.durationMs,
      } : null,
    }
    if (changed) this._changed()
    return result
  }

  /** 预约板：只报时间和人数，不带别人的 sid。inMs 是相对服务端 now 的毫秒数。 */
  #appointmentView(sid, now) {
    const buckets = new Map()
    for (const [owner, item] of this.appointments) {
      const bucket = buckets.get(item.at) || { at: item.at, count: 0, mine: false }
      bucket.count += 1
      if (owner === sid) bucket.mine = true
      buckets.set(item.at, bucket)
    }
    return [...buckets.values()]
      .sort((left, right) => left.at - right.at)
      .map(bucket => ({ ...bucket, inMs: Math.max(0, bucket.at - now) }))
  }

  #roomView(room, sid, now) {
    const mineIsA = room.a.sid === sid
    const activity = room.activity
    let activityView = null
    if (activity) {
      const definition = this.activities.get(activity.type)
      if (definition) {
        const raw = definition.view(activity.state, this.#activityCtx(room, sid, now))
        activityView = {
          ...raw,
          id: activity.id,
          type: activity.type,
          name: definition.name,
          mark: definition.mark || '',
          stopLabel: definition.stopLabel || '',
          startedAt: activity.startedAt,
        }
      }
    }
    return {
      id: room.id,
      yourWord: mineIsA ? room.a.text : room.b.text,
      otherWord: mineIsA ? room.b.text : room.a.text,
      line: room.reason,
      startedAt: room.createdAt,
      idleTotalMs: this.idleMs,
      idlePaused: Boolean(activity),
      idleLeftMs: activity ? this.idleMs : Math.max(0, room.lastActivityAt + this.idleMs - now),
      messages: room.messages.map(message => ({
        id: message.id,
        mine: message.sid === sid,
        text: message.text,
        at: message.at,
      })),
      invites: (room.invites || []).map(invite => {
        const definition = this.activities.get(invite.activityId)
        return {
          id: invite.id,
          activityId: invite.activityId,
          name: definition?.name || '活动',
          mark: definition?.mark || '',
          blurb: definition?.blurb || '',
          durationHint: definition?.durationHint || '',
          mine: invite.fromSid === sid,
          status: invite.status,
          at: invite.at,
          expiresInMs: Math.max(0, invite.expiresAt - now),
        }
      }),
      activity: activityView,
      activityResults: (room.activityResults || []).map(result => {
        const view = Array.isArray(result.views) ? result.views[mineIsA ? 0 : 1] : null
        return {
          id: result.id,
          type: result.type,
          name: result.name,
          mark: this.activities.get(result.type)?.mark || '',
          at: result.at,
          ...(view || { tone: 'stopped', title: '这次活动结束了。', detail: '', items: [] }),
        }
      }),
    }
  }

  // ───────────────────────── 时钟 ─────────────────────────

  cleanup(now = this.now()) {
    let changed = false
    for (const [id, entry] of this.entries) {
      if (now - entry.createdAt >= this.waitMs) {
        this.entries.delete(id)
        changed = true
      }
    }
    for (const room of [...this.rooms.values()]) {
      if (this.#advanceRoom(room, now)) changed = true
      // 一起做事的时候，十分钟的安静倒计时先停住；活动结束后重新起算。
      if (!room.activity && now - room.lastActivityAt >= this.idleMs) {
        this.#finish(room, 'timeout', now)
        changed = true
      }
    }
    for (const [sid, ending] of this.endings) {
      if (now - ending.at > this.endingMs) {
        this.endings.delete(sid)
        changed = true
      }
    }
    for (const [sid, appointment] of this.appointments) {
      if (now >= appointment.at + this.appointmentGraceMs) {
        this.appointments.delete(sid)
        changed = true
      }
    }
    // 举报要是永远留着，就对不起“散场即删”这四个字了。
    const reportCutoff = now - 7 * 24 * 60 * 60 * 1000
    if (this.reports.some(report => report.at < reportCutoff)) {
      this.reports = this.reports.filter(report => report.at >= reportCutoff)
      changed = true
    }
    return changed
  }

  /** 服务器每秒调用一次：清理过期内容，并让被重启打断的等待重新排上队。 */
  tick() {
    const now = this.now()
    const changed = this.cleanup(now)
    if (changed) this._changed()
    if (!this._matching && this.presentEntries(now).length >= 2) {
      for (const entry of this.presentEntries(now)) this._kick(entry.id)
    }
    return changed
  }

  // ───────────────────────── 来客动作 ─────────────────────────

  submit(sid, raw) {
    const now = this.now()
    this.cleanup(now)
    if (this.getRoom(sid)) throw new QiaoerError(409, 'in_room', '你已经在屋子里了。')
    const existing = this.getEntry(sid)
    if (existing) throw new QiaoerError(409, 'already_waiting', '你的词还在等。')

    const text = normalizeWord(raw, this.maxWord)
    const issue = safetyIssue(text)
    if (issue) throw new QiaoerError(422, 'blocked', issue)

    this.endings.delete(sid)
    const entry = {
      id: makeId('e', 6),
      sid,
      text,
      createdAt: now,
      lastSeenAt: now,
    }
    this.entries.set(entry.id, entry)
    this._changed()
    this._kick(entry.id)
    return this.snapshot(sid)
  }

  cancel(sid) {
    const now = this.now()
    this.cleanup(now)
    if (this.getRoom(sid)) throw new QiaoerError(409, 'in_room', '已经连线了，不能收回了。')
    const entry = this.getEntry(sid)
    if (entry) {
      this.entries.delete(entry.id)
      this._changed()
    }
    return this.snapshot(sid)
  }

  // ───────────────────────── 约个时间 ─────────────────────────

  /**
   * 说一声“我几点来”。
   *
   * 一次只留一个时间（再约就是把票挪过去）；对不齐整十分钟的会往前对齐。
   * 只收未来 24 小时内、至少还差一分钟的时间。
   */
  appoint(sid, rawAt) {
    const now = this.now()
    this.cleanup(now)
    if (typeof rawAt !== 'number' || !Number.isFinite(rawAt)) {
      throw new QiaoerError(400, 'bad_time', '挑一个时间。')
    }
    const at = Math.ceil(rawAt / this.appointmentSlotMs) * this.appointmentSlotMs
    if (at - now < this.appointmentLeadMs) {
      throw new QiaoerError(400, 'too_soon', '这个时间太近了，挑一个再晚一点的。')
    }
    if (at - now > this.appointmentWindowMs) {
      throw new QiaoerError(400, 'too_far', '只约未来 24 小时里的时间。')
    }
    const existing = this.appointments.get(sid)
    if (existing && existing.at === at) return this.snapshot(sid)
    this.appointments.set(sid, { at, createdAt: existing?.createdAt ?? now })
    this._changed()
    return this.snapshot(sid)
  }

  cancelAppointment(sid) {
    const now = this.now()
    this.cleanup(now)
    if (this.appointments.delete(sid)) this._changed()
    return this.snapshot(sid)
  }

  postMessage(sid, roomId, raw) {
    const now = this.now()
    this.cleanup(now)
    const room = this.rooms.get(roomId)
    if (!room) throw new QiaoerError(409, 'room_closed', '这场巧遇已经散了。')
    if (room.a.sid !== sid && room.b.sid !== sid) throw new QiaoerError(404, 'not_found', '没有这间屋子。')

    const text = normalizeMessage(raw, this.maxMessage)
    const issue = safetyIssue(text)
    if (issue) throw new QiaoerError(422, 'blocked', issue)

    const message = { id: makeId('m', 6), sid, text, at: now }
    room.messages.push(message)
    room.lastActivityAt = now
    this._changed()
    return this.snapshot(sid)
  }

  // ───────────────────────── 邀请与房间活动 ─────────────────────────

  inviteActivity(sid, roomId, activityId) {
    const now = this.now()
    this.cleanup(now)
    const room = this.#memberRoom(sid, roomId)
    if (room.activity) {
      const name = this.activities.get(room.activity.type)?.name || '这件事'
      throw new QiaoerError(409, 'activity_busy', `你们正在一起「${name}」，等这一局结束再邀请。`)
    }
    const definition = this.activities.get(activityId)
    if (!definition) throw new QiaoerError(404, 'unknown_activity', '没有这个活动。')
    if (room.invites.some(invite => invite.status === 'pending'
      && invite.fromSid === sid && invite.activityId === activityId)) {
      throw new QiaoerError(409, 'already_invited', '已经递过这张邀请了，等对方回应。')
    }

    room.invites.push({
      id: makeId('i', 6),
      activityId: definition.id,
      fromSid: sid,
      at: now,
      expiresAt: now + (definition.inviteMs || this.inviteMs),
      status: 'pending',
    })
    this.#trimInvites(room)
    room.lastActivityAt = now
    this._changed()
    return this.snapshot(sid)
  }

  respondInvite(sid, roomId, inviteId, action) {
    const now = this.now()
    this.cleanup(now)
    const room = this.#memberRoom(sid, roomId)
    const invite = room.invites.find(item => item.id === inviteId)
    if (!invite) throw new QiaoerError(404, 'invite_gone', '这张邀请已经不见了。')
    if (invite.status !== 'pending') {
      throw new QiaoerError(409, 'invite_gone', '这张邀请已经过期了。')
    }
    const fromMe = invite.fromSid === sid

    if (action === 'cancel') {
      if (!fromMe) throw new QiaoerError(403, 'not_yours', '只有递出邀请的人才能收回。')
      invite.status = 'cancelled'
      room.lastActivityAt = now
      this._changed()
      return this.snapshot(sid)
    }
    if (action === 'decline') {
      if (fromMe) throw new QiaoerError(403, 'not_yours', '那是你递出的邀请，要让对方来回应。')
      invite.status = 'declined'
      room.lastActivityAt = now
      this._changed()
      return this.snapshot(sid)
    }
    if (action === 'accept') {
      if (fromMe) throw new QiaoerError(403, 'not_yours', '那是你递出的邀请，要让对方来点头。')
      if (room.activity) throw new QiaoerError(409, 'activity_busy', '你们已经在一起做一件事了。')
      const definition = this.activities.get(invite.activityId)
      if (!definition) {
        invite.status = 'failed'
        this._changed()
        throw new QiaoerError(404, 'unknown_activity', '这个活动现在不能开始。')
      }

      let state
      try {
        state = definition.create(this.#activityCtx(room, sid, now))
      } catch (error) {
        invite.status = 'failed'
        this._changed()
        if (error instanceof ActivityError) throw new QiaoerError(error.status, error.code, error.message)
        this.log(`活动「${definition.name}」没能开始：${error.message}`)
        throw new QiaoerError(500, 'activity_unavailable', '这次活动没准备好，先接着聊吧。')
      }

      invite.status = 'accepted'
      for (const other of room.invites) {
        if (other !== invite && other.status === 'pending') other.status = 'superseded'
      }
      room.activity = {
        id: makeId('a', 6),
        type: definition.id,
        inviteId: invite.id,
        startedAt: now,
        state,
      }
      room.lastActivityAt = now
      this._changed()
      return this.snapshot(sid)
    }
    throw new QiaoerError(400, 'bad_invite_action', '这张邀请不能这样回应。')
  }

  activityAction(sid, roomId, payload = {}) {
    const now = this.now()
    this.cleanup(now)
    const room = this.#memberRoom(sid, roomId)
    const activity = room.activity
    if (!activity) throw new QiaoerError(409, 'no_activity', '现在没有正在进行的事。')
    const definition = this.activities.get(activity.type)
    if (!definition) throw new QiaoerError(409, 'no_activity', '现在没有正在进行的事。')

    const action = payload && typeof payload.action === 'string' ? payload.action : ''
    const ctx = { ...this.#activityCtx(room, sid, now), action, value: payload?.value }
    let outcome
    try {
      outcome = definition.act(activity.state, ctx)
    } catch (error) {
      if (error instanceof ActivityError) throw new QiaoerError(error.status, error.code, error.message)
      this.log(`活动「${definition.name}」的动作出错：${error.message}`)
      throw new QiaoerError(500, 'activity_error', '这一步没接住，再试一次。')
    }

    if (outcome?.changed) {
      this._changed()
      if (outcome.finished) this.#finishActivity(room, now, 'completed')
    }
    return this.snapshot(sid)
  }

  stopActivity(sid, roomId) {
    const now = this.now()
    this.cleanup(now)
    const room = this.#memberRoom(sid, roomId)
    if (!room.activity) throw new QiaoerError(409, 'no_activity', '现在没有正在进行的事。')
    this.#finishActivity(room, now, 'stopped', room.a.sid === sid ? 0 : 1)
    this._changed()
    return this.snapshot(sid)
  }

  #memberRoom(sid, roomId) {
    const room = this.rooms.get(roomId)
    if (!room) throw new QiaoerError(409, 'room_closed', '这场巧遇已经散了。')
    if (room.a.sid !== sid && room.b.sid !== sid) throw new QiaoerError(404, 'not_found', '没有这间屋子。')
    return room
  }

  #activityCtx(room, sid, now) {
    return {
      now,
      participants: [room.a.sid, room.b.sid],
      index: sid ? (room.a.sid === sid ? 0 : 1) : 0,
    }
  }

  #trimInvites(room) {
    while (room.invites.length > 60) {
      const terminal = room.invites.findIndex(invite => invite.status !== 'pending')
      if (terminal < 0) break
      room.invites.splice(terminal, 1)
    }
  }

  #advanceRoom(room, now) {
    let changed = false
    for (const invite of room.invites) {
      if (invite.status === 'pending' && now >= invite.expiresAt) {
        invite.status = 'expired'
        changed = true
      }
    }
    if (!room.activity) return changed

    const definition = this.activities.get(room.activity.type)
    if (!definition) {
      this.#finishActivity(room, now, 'timeout')
      return true
    }

    let outcome
    try {
      outcome = definition.advance(room.activity.state, this.#activityCtx(room, null, now))
    } catch (error) {
      this.log(`活动「${definition.name}」走神了：${error.message}`)
      this.#finishActivity(room, now, 'timeout')
      return true
    }
    if (outcome?.changed) changed = true
    if (outcome?.finished) {
      this.#finishActivity(room, now, 'completed')
      changed = true
    } else if (room.activity && now - room.activity.startedAt >= (definition.maxMs || this.activityMaxMs)) {
      this.#finishActivity(room, now, 'timeout')
      changed = true
    }
    return changed
  }

  /** 活动结束（听完、按停或超时）：把它收成一张留在聊天里的结果卡，房间继续。 */
  #finishActivity(room, now, reason, endedBy = null) {
    const activity = room.activity
    if (!activity) return false
    const definition = this.activities.get(activity.type)
    const baseCtx = this.#activityCtx(room, null, now)
    const views = [0, 1].map(index => {
      let view = { tone: 'stopped', title: '这次活动结束了。', detail: '', items: [] }
      if (definition) {
        try {
          view = {
            ...view,
            ...definition.result(activity.state, { ...baseCtx, index, reason, endedBy }),
          }
        } catch (error) {
          this.log(`活动「${definition.name}」写结果时出错：${error.message}`)
        }
      }
      return {
        tone: view.tone === 'complete' ? 'complete' : 'stopped',
        title: typeof view.title === 'string' ? view.title : '',
        detail: typeof view.detail === 'string' ? view.detail : '',
        items: Array.isArray(view.items) ? view.items.slice(0, 20) : [],
      }
    })
    room.activityResults = Array.isArray(room.activityResults) ? room.activityResults : []
    room.activityResults.push({
      id: makeId('g', 6),
      type: activity.type,
      name: definition?.name || '一起',
      at: now,
      views,
    })
    if (room.activityResults.length > 20) room.activityResults = room.activityResults.slice(-20)
    room.activity = null
    room.lastActivityAt = now
    return true
  }

  leave(sid, roomId) {
    const now = this.now()
    this.cleanup(now)
    const room = this.rooms.get(roomId)
    if (!room) throw new QiaoerError(409, 'room_closed', '这场巧遇已经散了。')
    if (room.a.sid !== sid && room.b.sid !== sid) throw new QiaoerError(404, 'not_found', '没有这间屋子。')
    this.#finish(room, 'left', now, sid)
    this._changed()
    return this.snapshot(sid)
  }

  report(sid, roomId, messageId = null) {
    const now = this.now()
    this.cleanup(now)
    const room = this.rooms.get(roomId)
    if (!room) throw new QiaoerError(409, 'room_closed', '这场巧遇已经散了。')
    if (room.a.sid !== sid && room.b.sid !== sid) throw new QiaoerError(404, 'not_found', '没有这间屋子。')

    const reportedSid = room.a.sid === sid ? room.b.sid : room.a.sid
    const message = messageId
      ? room.messages.find(item => item.id === messageId) ?? null
      : room.messages.at(-1) ?? null
    this.reports.push({
      at: now,
      roomId: room.id,
      reporterSid: sid,
      reportedSid,
      message: message ? { text: message.text, at: message.at } : null,
    })
    if (this.reports.length > 200) this.reports.splice(0, this.reports.length - 200)
    this.#finish(room, 'reported', now, sid)
    this._changed()
    return this.snapshot(sid)
  }

  // ───────────────────────── 内部：散场 ─────────────────────────

  #finish(room, reason, now, actorSid = null) {
    const count = room.messages.length
    const durationMs = Math.max(0, now - room.createdAt)
    for (const participant of [room.a, room.b]) {
      let personalReason = reason
      if (reason === 'left') personalReason = participant.sid === actorSid ? 'left' : 'other-left'
      if (reason === 'reported') personalReason = participant.sid === actorSid ? 'reported' : 'closed'
      this.endings.set(participant.sid, {
        at: now,
        reason: personalReason,
        yourWord: participant.sid === room.a.sid ? room.a.text : room.b.text,
        otherWord: participant.sid === room.a.sid ? room.b.text : room.a.text,
        line: room.reason,
        messageCount: count,
        durationMs,
      })
    }
    // 散场即删：房间连同消息一起拿掉，只留下没有聊天内容的“票根”。
    this.rooms.delete(room.id)
  }

  // ───────────────────────── 内部：AI 配对 ─────────────────────────

  _kick(id) {
    if (this._queued.has(id)) return
    if (!this.entries.has(id)) return
    this._queued.add(id)
    this._queue.push(id)
    this._drain()
  }

  _drain() {
    if (this._matching) return
    this._matching = true
    ;(async () => {
      try {
        while (this._queue.length > 0) {
          const id = this._queue.shift()
          this._queued.delete(id)
          const entry = this.entries.get(id)
          if (!entry) continue
          const now = this.now()
          if (now - entry.createdAt >= this.waitMs) continue

          const candidates = [...this.entries.values()]
            .filter(other => other.id !== entry.id && other.sid !== entry.sid && this.isPresent(other, now))
            .sort((left, right) => right.lastSeenAt - left.lastSeenAt)
            .slice(0, this.maxCandidates)
            .map(other => ({ id: other.id, text: other.text }))
          if (candidates.length === 0) continue

          let result
          try {
            if (this.ai && typeof this.ai.choose === 'function') {
              result = await this.ai.choose(entry.text, candidates)
            } else {
              throw new Error('没有可用的选词器')
            }
            if (!result || typeof result.reason !== 'string' || !result.reason.trim()) {
              throw new Error('选词器没有给出理由')
            }
            this.lastAiErrorAt = 0
          } catch (error) {
            this.lastAiErrorAt = this.now()
            this.log(`AI 选词失败，改用兜底：${error.message}`)
            result = fallbackChoose(entry.text, candidates)
          }

          const chosen = this.entries.get(result.pick)
          if (!chosen || chosen.id === entry.id || chosen.sid === entry.sid) continue
          if (this.now() - chosen.createdAt >= this.waitMs || this.now() - entry.createdAt >= this.waitMs) continue

          const createdAt = this.now()
          const room = {
            id: makeId('r', 8),
            a: { sid: entry.sid, text: entry.text },
            b: { sid: chosen.sid, text: chosen.text },
            reason: result.reason.trim(),
            createdAt,
            lastActivityAt: createdAt,
            messages: [],
            invites: [],
            activity: null,
            activityResults: [],
          }
          this.entries.delete(entry.id)
          this.entries.delete(chosen.id)
          this.endings.delete(entry.sid)
          this.endings.delete(chosen.sid)
          this.rooms.set(room.id, room)
          this._changed()
        }
      } catch (error) {
        this.log(`配对循环出错：${error.message}`)
      } finally {
        this._matching = false
        if (this._queue.length > 0) this._drain()
      }
    })()
  }

  _changed() {
    if (typeof this.onChange === 'function') this.onChange()
  }
}

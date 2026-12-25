/**
 * 实验访客用的小客户端：和浏览器里的真人一样，走同一个 HTTP 接口。
 *
 * 它没有后门。对方看到的所有内容，都是通过 /api/state 拿到的；
 * 它发的每一条消息，也要经过服务器同样的校验和限频。
 */

import { randomBytes } from 'node:crypto'

export class LabApiError extends Error {
  constructor(message, { status = 0, code = 'unknown', payload = null } = {}) {
    super(message)
    this.name = 'LabApiError'
    this.status = status
    this.code = code
    this.payload = payload
  }
}

export function makeLabSid() {
  return randomBytes(18).toString('base64url')
}

export class LabClient {
  constructor({ baseUrl = 'http://127.0.0.1:4321', sid = makeLabSid(), fetchImpl = fetch, timeoutMs = 15000 } = {}) {
    this.baseUrl = String(baseUrl).replace(/\/+$/, '')
    this.sid = sid
    this.fetchImpl = fetchImpl
    this.timeoutMs = timeoutMs
  }

  async #request(pathname, { method = 'GET', body } = {}) {
    let response
    try {
      response = await this.fetchImpl(`${this.baseUrl}${pathname}`, {
        method,
        headers: {
          'x-qiao-id': this.sid,
          ...(body === undefined ? {} : { 'content-type': 'application/json' }),
        },
        signal: AbortSignal.timeout(this.timeoutMs),
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      })
    } catch (error) {
      throw new LabApiError(`连不上实验服务：${error.message}`, { code: 'network' })
    }
    let payload = null
    try { payload = await response.json() } catch { /* 下面按状态码处理 */ }
    if (!response.ok) {
      throw new LabApiError(
        payload?.message || `实验服务返回 ${response.status}`,
        { status: response.status, code: payload?.error || 'http', payload },
      )
    }
    return payload
  }

  state() {
    return this.#request('/api/state')
  }

  submit(text) {
    return this.#request('/api/entries', { method: 'POST', body: { text } })
  }

  cancelEntry() {
    return this.#request('/api/entries/cancel', { method: 'POST', body: {} })
  }

  message(roomId, text) {
    return this.#request(`/api/rooms/${encodeURIComponent(roomId)}/messages`, {
      method: 'POST',
      body: { text },
    })
  }

  inviteActivity(roomId, activityId) {
    return this.#request(`/api/rooms/${encodeURIComponent(roomId)}/invites`, {
      method: 'POST',
      body: { activityId },
    })
  }

  acceptInvite(roomId, inviteId) {
    return this.#request(
      `/api/rooms/${encodeURIComponent(roomId)}/invites/${encodeURIComponent(inviteId)}/accept`,
      { method: 'POST', body: {} },
    )
  }

  declineInvite(roomId, inviteId) {
    return this.#request(
      `/api/rooms/${encodeURIComponent(roomId)}/invites/${encodeURIComponent(inviteId)}/decline`,
      { method: 'POST', body: {} },
    )
  }

  answerDuet(roomId, value) {
    return this.#request(`/api/rooms/${encodeURIComponent(roomId)}/activity/actions`, {
      method: 'POST',
      body: { action: 'answer', value },
    })
  }

  leave(roomId) {
    return this.#request(`/api/rooms/${encodeURIComponent(roomId)}/leave`, {
      method: 'POST',
      body: {},
    })
  }
}

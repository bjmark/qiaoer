/** 巧儿的门房：一个没有第三方依赖的小型 HTTP 服务。 */

import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { QiaoerError, validSid } from './qiaoer.js'

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
}

const COMMON_HEADERS = {
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
  'permissions-policy': 'camera=(), microphone=(), geolocation=(), payment=()',
  'cross-origin-opener-policy': 'same-origin',
  'content-security-policy': [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data:",
    "font-src 'self'",
    "connect-src 'self'",
    "media-src 'self' blob: https://audio-ssl.itunes.apple.com https://*.mzstatic.com",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join('; '),
}

/**
 * 这一版前端资源的指纹。
 *
 * 部署后浏览器里可能还开着旧页面：页面里的 app.js 是旧版，却从服务端读到
 * 新增的活动类型。前端拿 index.html 上的 data-build 和 /api/state 里的 build
 * 比一下，对不上就自己刷新，免得旧脚本把新活动画成上一种。
 */
export function publicBuildId(publicDir) {
  const hash = crypto.createHash('sha256')
  for (const name of ['index.html', 'app.js', 'style.css']) {
    try {
      hash.update(fs.readFileSync(path.join(publicDir, name)))
    } catch {
      hash.update(name)
    }
  }
  return hash.digest('hex').slice(0, 12)
}

export class SlidingWindow {
  constructor(limit, windowMs) {
    this.limit = limit
    this.windowMs = windowMs
    this.hits = new Map()
  }

  take(key, now = Date.now()) {
    const cutoff = now - this.windowMs
    let list = this.hits.get(key)
    if (!list) {
      list = []
      this.hits.set(key, list)
    }
    while (list.length > 0 && list[0] <= cutoff) list.shift()
    if (list.length >= this.limit) {
      return { ok: false, retryAfterMs: Math.max(1000, list[0] + this.windowMs - now) }
    }
    list.push(now)
    return { ok: true }
  }

  prune(now = Date.now()) {
    const cutoff = now - this.windowMs
    for (const [key, list] of this.hits) {
      while (list.length > 0 && list[0] <= cutoff) list.shift()
      if (list.length === 0) this.hits.delete(key)
    }
  }
}

export function createHttpServer(options) {
  const { qiaoer, publicDir, trustProxy = false, log = console } = options
  const limits = {
    submitsPerSid: 12, submitsPerIp: 40, submitWindowMs: 5 * 60 * 1000,
    messagesPerSid: 30, messagesPerIp: 120, messageWindowMs: 60 * 1000,
    invitesPerSid: 20, invitesPerIp: 60, inviteWindowMs: 60 * 1000,
    activityPerSid: 120, activityPerIp: 300, activityWindowMs: 60 * 1000,
    appointmentsPerSid: 30, appointmentsPerIp: 60, appointmentWindowMs: 60 * 1000,
    ...(options.limits ?? {}),
  }
  const submitSid = new SlidingWindow(limits.submitsPerSid, limits.submitWindowMs)
  const submitIp = new SlidingWindow(limits.submitsPerIp, limits.submitWindowMs)
  const messageSid = new SlidingWindow(limits.messagesPerSid, limits.messageWindowMs)
  const messageIp = new SlidingWindow(limits.messagesPerIp, limits.messageWindowMs)
  const inviteSid = new SlidingWindow(limits.invitesPerSid, limits.inviteWindowMs)
  const inviteIp = new SlidingWindow(limits.invitesPerIp, limits.inviteWindowMs)
  const activitySid = new SlidingWindow(limits.activityPerSid, limits.activityWindowMs)
  const activityIp = new SlidingWindow(limits.activityPerIp, limits.activityWindowMs)
  const appointmentSid = new SlidingWindow(limits.appointmentsPerSid, limits.appointmentWindowMs)
  const appointmentIp = new SlidingWindow(limits.appointmentsPerIp, limits.appointmentWindowMs)
  const root = path.resolve(publicDir)
  const build = publicBuildId(root)

  const limiterSweeper = setInterval(() => {
    const now = Date.now()
    submitSid.prune(now)
    submitIp.prune(now)
    messageSid.prune(now)
    messageIp.prune(now)
    inviteSid.prune(now)
    inviteIp.prune(now)
    activitySid.prune(now)
    activityIp.prune(now)
    appointmentSid.prune(now)
    appointmentIp.prune(now)
  }, 60 * 1000)
  limiterSweeper.unref?.()

  function clientIp(req) {
    if (trustProxy) {
      // nginx 用 $remote_addr 覆盖这个头，比 X-Forwarded-For 更难伪造。
      const realIp = req.headers['x-real-ip']
      if (typeof realIp === 'string' && realIp.trim()) return realIp.trim()
      const header = req.headers['x-forwarded-for']
      if (typeof header === 'string' && header.trim()) {
        // 追加式的 XFF 最右边才是我们的反代看到的那一跳。
        return header.split(',').at(-1).trim()
      }
    }
    return req.socket.remoteAddress || 'unknown'
  }

  function json(res, status, payload, extraHeaders = {}) {
    const body = Buffer.from(JSON.stringify(payload))
    res.writeHead(status, {
      ...COMMON_HEADERS,
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      'content-length': body.length,
      ...extraHeaders,
    })
    res.end(body)
  }

  function fail(res, error) {
    if (error instanceof QiaoerError) {
      json(res, error.status, { error: error.code, message: error.message })
      return
    }
    log.error('[巧儿] 请求出错：', error?.stack || error)
    json(res, 500, { error: 'server_error', message: '巧儿绊了一下，再试一次。' })
  }

  function stateJson(res, snapshot) {
    json(res, 200, { ...snapshot, build })
  }

  function requireSid(req) {
    const sid = req.headers['x-qiao-id']
    if (!validSid(sid)) throw new QiaoerError(400, 'bad_session', '匿名身份走丢了，刷新一下页面。')
    return sid
  }

  async function readJson(req, limit = 24 * 1024) {
    return await new Promise((resolve, reject) => {
      const chunks = []
      let size = 0
      let failed = false
      req.on('data', chunk => {
        if (failed) return
        size += chunk.length
        if (size > limit) {
          failed = true
          reject(new QiaoerError(413, 'too_large', '这段话太长了。'))
          req.resume()
          return
        }
        chunks.push(chunk)
      })
      req.on('end', () => {
        if (failed) return
        if (size === 0) return resolve({})
        try {
          const value = JSON.parse(Buffer.concat(chunks).toString('utf8'))
          if (!value || typeof value !== 'object' || Array.isArray(value)) {
            throw new Error('not an object')
          }
          resolve(value)
        } catch {
          reject(new QiaoerError(400, 'bad_json', '请求的格式不对。'))
        }
      })
      req.on('error', error => {
        if (!failed) reject(error)
      })
    })
  }

  function rateLimit(result) {
    if (!result.ok) {
      const seconds = Math.ceil(result.retryAfterMs / 1000)
      throw new QiaoerError(429, 'rate_limited', `慢一点，先让这个词想一想。${seconds} 秒后再来。`)
    }
  }

  async function serveStatic(req, res, pathname) {
    let relative
    try {
      relative = decodeURIComponent(pathname)
    } catch {
      res.writeHead(400, { ...COMMON_HEADERS, 'content-type': 'text/plain; charset=utf-8' })
      res.end('Bad request')
      return
    }
    if (relative === '/') relative = '/index.html'
    let file = path.resolve(root, `.${relative}`)
    if (file !== root && !file.startsWith(root + path.sep)) {
      res.writeHead(404, { ...COMMON_HEADERS, 'content-type': 'text/plain; charset=utf-8' })
      res.end('Not found')
      return
    }
    let stat
    try {
      stat = await fs.promises.stat(file)
    } catch {
      res.writeHead(404, { ...COMMON_HEADERS, 'content-type': 'text/plain; charset=utf-8' })
      res.end('Not found')
      return
    }
    if (stat.isDirectory()) file = path.join(file, 'index.html')
    try {
      stat = await fs.promises.stat(file)
    } catch {
      res.writeHead(404, { ...COMMON_HEADERS, 'content-type': 'text/plain; charset=utf-8' })
      res.end('Not found')
      return
    }
    const type = MIME[path.extname(file).toLowerCase()] || 'application/octet-stream'
    const headers = { ...COMMON_HEADERS, 'content-type': type, 'cache-control': 'no-cache' }
    if (path.basename(file) === 'index.html') headers['cache-control'] = 'no-store'
    if (path.basename(file) === 'index.html') {
      // index.html 里写着 __QIAOER_BUILD__：每次开门都换上这一版前端的指纹。
      try {
        const html = (await fs.promises.readFile(file, 'utf8')).replaceAll('__QIAOER_BUILD__', build)
        const body = Buffer.from(html)
        res.writeHead(200, { ...headers, 'content-length': body.length })
        if (req.method === 'HEAD') res.end()
        else res.end(body)
        return
      } catch {
        res.writeHead(404, { ...COMMON_HEADERS, 'content-type': 'text/plain; charset=utf-8' })
        res.end('Not found')
        return
      }
    }
    res.writeHead(200, { ...headers, 'content-length': stat.size })
    if (req.method === 'HEAD') {
      res.end()
      return
    }
    fs.createReadStream(file).on('error', () => res.destroy()).pipe(res)
  }

  async function route(req, res) {
    const url = new URL(req.url, 'http://localhost')
    const pathname = url.pathname

    if (pathname === '/api/health' && req.method === 'GET') {
      json(res, 200, {
        ok: true,
        build,
        aiConfigured: typeof qiaoer.ai?.isConfigured === 'function' ? qiaoer.ai.isConfigured() : false,
        waiting: qiaoer.presentEntries().length,
        rooms: qiaoer.rooms.size,
        activities: qiaoer.activities.list().map(activity => activity.id),
      })
      return
    }

    if (pathname === '/api/state' && req.method === 'GET') {
      const sid = requireSid(req)
      stateJson(res, qiaoer.snapshot(sid))
      return
    }

    if (pathname === '/api/entries' && req.method === 'POST') {
      const sid = requireSid(req)
      const body = await readJson(req)
      const now = Date.now()
      const ip = clientIp(req)
      rateLimit(submitSid.take(sid, now))
      rateLimit(submitIp.take(ip, now))
      stateJson(res, qiaoer.submit(sid, body.text))
      return
    }

    if (pathname === '/api/entries/cancel' && req.method === 'POST') {
      const sid = requireSid(req)
      stateJson(res, qiaoer.cancel(sid))
      return
    }

    if (pathname === '/api/appointments' && req.method === 'POST') {
      const sid = requireSid(req)
      const body = await readJson(req)
      const now = Date.now()
      rateLimit(appointmentSid.take(sid, now))
      rateLimit(appointmentIp.take(clientIp(req), now))
      stateJson(res, qiaoer.appoint(sid, body.at))
      return
    }

    if (pathname === '/api/appointments/cancel' && req.method === 'POST') {
      const sid = requireSid(req)
      stateJson(res, qiaoer.cancelAppointment(sid))
      return
    }

    const match = pathname.match(/^\/api\/rooms\/([A-Za-z0-9_]+)\/(messages|leave|report)$/)
    if (match && req.method === 'POST') {
      const sid = requireSid(req)
      const roomId = match[1]
      const action = match[2]
      if (action === 'messages') {
        const body = await readJson(req, 48 * 1024)
        const now = Date.now()
        rateLimit(messageSid.take(sid, now))
        rateLimit(messageIp.take(clientIp(req), now))
        stateJson(res, qiaoer.postMessage(sid, roomId, body.text))
        return
      }
      if (action === 'leave') {
        stateJson(res, qiaoer.leave(sid, roomId))
        return
      }
      if (action === 'report') {
        const body = await readJson(req)
        stateJson(res, qiaoer.report(sid, roomId, body.messageId ?? null))
        return
      }
    }

    const inviteMatch = pathname.match(/^\/api\/rooms\/([A-Za-z0-9_]+)\/invites$/)
    if (inviteMatch && req.method === 'POST') {
      const sid = requireSid(req)
      const body = await readJson(req)
      const now = Date.now()
      rateLimit(inviteSid.take(sid, now))
      rateLimit(inviteIp.take(clientIp(req), now))
      stateJson(res, qiaoer.inviteActivity(sid, inviteMatch[1], body.activityId))
      return
    }

    const inviteActionMatch = pathname.match(
      /^\/api\/rooms\/([A-Za-z0-9_]+)\/invites\/([A-Za-z0-9_]+)\/(accept|decline|cancel)$/,
    )
    if (inviteActionMatch && req.method === 'POST') {
      const sid = requireSid(req)
      const now = Date.now()
      rateLimit(inviteSid.take(sid, now))
      rateLimit(inviteIp.take(clientIp(req), now))
      stateJson(res, qiaoer.respondInvite(sid, inviteActionMatch[1], inviteActionMatch[2], inviteActionMatch[3]))
      return
    }

    const activityActionMatch = pathname.match(/^\/api\/rooms\/([A-Za-z0-9_]+)\/activity\/actions$/)
    if (activityActionMatch && req.method === 'POST') {
      const sid = requireSid(req)
      const body = await readJson(req)
      const now = Date.now()
      rateLimit(activitySid.take(sid, now))
      rateLimit(activityIp.take(clientIp(req), now))
      stateJson(res, qiaoer.activityAction(sid, activityActionMatch[1], body))
      return
    }

    const activityStopMatch = pathname.match(/^\/api\/rooms\/([A-Za-z0-9_]+)\/activity\/stop$/)
    if (activityStopMatch && req.method === 'POST') {
      const sid = requireSid(req)
      stateJson(res, qiaoer.stopActivity(sid, activityStopMatch[1]))
      return
    }

    if (pathname.startsWith('/api/')) {
      json(res, 404, { error: 'not_found', message: '没有这个接口。' })
      return
    }

    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405, { ...COMMON_HEADERS, 'content-type': 'text/plain; charset=utf-8' })
      res.end('Method not allowed')
      return
    }
    await serveStatic(req, res, pathname)
  }

  return http.createServer((req, res) => {
    route(req, res).catch(error => {
      if (res.headersSent) {
        res.destroy()
        return
      }
      fail(res, error)
    })
  })
}

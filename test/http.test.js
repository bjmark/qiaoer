import test from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { Qiaoer } from '../src/qiaoer.js'
import { createHttpServer, SlidingWindow } from '../src/app.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const PUBLIC = path.resolve(__dirname, '..', 'public')
const A = 'a'.repeat(32)
const B = 'b'.repeat(32)

async function start(t, qiaoerOptions = {}) {
  const qiaoer = new Qiaoer({
    ai: {
      async choose(text, candidates) {
        return { pick: candidates[0].id, reason: '这是一句测试用的连心理由。' }
      },
    },
    ...qiaoerOptions,
  })
  const quietLog = { error() {} }
  const server = createHttpServer({ qiaoer, publicDir: PUBLIC, log: quietLog })
  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolve)
  })
  const port = server.address().port
  t.after(async () => {
    server.closeAllConnections?.()
    await new Promise(resolve => server.close(resolve))
  })
  return { qiaoer, server, port, base: `http://127.0.0.1:${port}` }
}

async function call(base, pathname, options = {}) {
  const { sid, method = 'GET', body, rawBody, headers: extra = {} } = options
  const headers = { ...extra }
  if (sid) headers['x-qiao-id'] = sid
  let bodyValue
  if (rawBody !== undefined) {
    bodyValue = rawBody
    headers['content-type'] ||= 'application/json'
  } else if (body !== undefined) {
    bodyValue = JSON.stringify(body)
    headers['content-type'] = 'application/json'
  }
  const response = await fetch(base + pathname, { method, headers, body: bodyValue })
  const text = await response.text()
  let json = null
  try { json = JSON.parse(text) } catch { /* html 或文字响应 */ }
  return { status: response.status, headers: response.headers, text, json }
}

async function waitFor(check, timeoutMs = 2000) {
  const start = Date.now()
  while (Date.now() - start < timeoutMs) {
    const value = await check()
    if (value) return value
    await new Promise(resolve => setTimeout(resolve, 15))
  }
  throw new Error('waitFor 超时')
}

test('静态页面、安全响应头和 404', async t => {
  const { base } = await start(t)

  const home = await call(base, '/')
  assert.equal(home.status, 200)
  assert.match(home.headers.get('content-type'), /text\/html/)
  assert.match(home.text, /巧儿 · 碰巧了/)
  assert.match(home.headers.get('content-security-policy'), /default-src 'self'/)
  assert.equal(home.headers.get('x-content-type-options'), 'nosniff')

  const css = await call(base, '/style.css')
  assert.equal(css.status, 200)
  assert.match(css.headers.get('content-type'), /text\/css/)

  const manifest = await call(base, '/manifest.webmanifest')
  assert.equal(manifest.status, 200)
  assert.equal(manifest.json.short_name, '巧儿')

  const missing = await call(base, '/api/nope')
  assert.equal(missing.status, 404)
  assert.equal(missing.json.error, 'not_found')
})

test('没有匿名身份不能读状态，错误的中文也可读', async t => {
  const { base } = await start(t)
  const state = await call(base, '/api/state')
  assert.equal(state.status, 400)
  assert.equal(state.json.error, 'bad_session')
  assert.match(state.json.message, /刷新/)

  const body = await call(base, '/api/entries', {
    sid: A, method: 'POST', rawBody: '{not json',
  })
  assert.equal(body.status, 400)
  assert.equal(body.json.error, 'bad_json')
})

test('页面带版本指纹：旧页面能从 /api/state 看出自己过期了', async t => {
  const { base } = await start(t)
  const health = await call(base, '/api/health')
  assert.match(health.json.build, /^[0-9a-f]{12}$/)

  const home = await call(base, '/')
  assert.ok(home.text.includes(`data-build="${health.json.build}"`))
  assert.ok(home.text.includes(`./app.js?v=${health.json.build}`))
  assert.equal(home.text.includes('__QIAOER_BUILD__'), false)

  const state = await call(base, '/api/state', { sid: A })
  assert.equal(state.json.build, health.json.build)
})

test('两个人通过 HTTP 相遇、说话、离开，再各自回来', async t => {
  const { base, qiaoer } = await start(t)

  const first = await call(base, '/api/entries', { sid: A, method: 'POST', body: { text: '烧鸡' } })
  assert.equal(first.status, 200)
  assert.equal(first.json.phase, 'waiting')
  assert.equal(first.json.entry.text, '烧鸡')

  // 页面轮询本身也是“还在场”的报到。
  await call(base, '/api/state', { sid: A })

  const second = await call(base, '/api/entries', { sid: B, method: 'POST', body: { text: '曹操' } })
  assert.equal(second.status, 200)

  const aState = await waitFor(async () => {
    const state = await call(base, '/api/state', { sid: A })
    return state.json.phase === 'chat' ? state.json : null
  })
  const bState = await waitFor(async () => {
    const state = await call(base, '/api/state', { sid: B })
    return state.json.phase === 'chat' ? state.json : null
  })

  assert.equal(aState.room.id, bState.room.id)
  assert.equal(aState.room.yourWord, '烧鸡')
  assert.equal(aState.room.otherWord, '曹操')
  assert.equal(bState.room.yourWord, '曹操')
  assert.equal(bState.room.otherWord, '烧鸡')
  assert.equal(aState.room.line, '这是一句测试用的连心理由。')

  const roomId = aState.room.id
  const sent = await call(base, `/api/rooms/${roomId}/messages`, {
    sid: A, method: 'POST', body: { text: '你好，陌生人。' },
  })
  assert.equal(sent.status, 200)
  assert.equal(sent.json.room.messages.length, 1)
  assert.equal(sent.json.room.messages[0].mine, true)
  assert.ok(sent.json.room.idleLeftMs > 590000)

  const bAfter = await call(base, '/api/state', { sid: B })
  assert.equal(bAfter.json.room.messages.length, 1)
  assert.equal(bAfter.json.room.messages[0].mine, false)
  assert.equal(bAfter.json.room.messages[0].text, '你好，陌生人。')

  const outsider = await call(base, `/api/rooms/${roomId}/messages`, {
    sid: 'c'.repeat(32), method: 'POST', body: { text: '让我进去' },
  })
  assert.equal(outsider.status, 404)

  const left = await call(base, `/api/rooms/${roomId}/leave`, { sid: A, method: 'POST' })
  assert.equal(left.status, 200)
  assert.equal(left.json.phase, 'ended')
  assert.equal(left.json.ending.reason, 'left')

  const bEnded = await call(base, '/api/state', { sid: B })
  assert.equal(bEnded.json.phase, 'ended')
  assert.equal(bEnded.json.ending.reason, 'other-left')
  assert.equal(bEnded.json.ending.messageCount, 1)
  assert.equal(JSON.stringify(bEnded.json).includes('你好，陌生人。'), false, '散场的快照里不该还有消息正文')

  const again = await call(base, '/api/entries', { sid: A, method: 'POST', body: { text: '再来一个词' } })
  assert.equal(again.status, 200)
  assert.equal(again.json.phase, 'waiting')
  assert.equal(again.json.ending, null)
  assert.equal(qiaoer.getRoom(A), null)
})

test('举报会结束房间并留下报告', async t => {
  const { base, qiaoer } = await start(t)
  await call(base, '/api/entries', { sid: A, method: 'POST', body: { text: '星巴克' } })
  await call(base, '/api/state', { sid: A })
  await call(base, '/api/entries', { sid: B, method: 'POST', body: { text: '咖啡' } })
  const state = await waitFor(async () => {
    const response = await call(base, '/api/state', { sid: A })
    return response.json.phase === 'chat' ? response.json : null
  })
  const roomId = state.room.id
  await call(base, `/api/rooms/${roomId}/messages`, { sid: B, method: 'POST', body: { text: '不舒服的话' } })
  const reported = await call(base, `/api/rooms/${roomId}/report`, { sid: A, method: 'POST', body: {} })
  assert.equal(reported.status, 200)
  assert.equal(reported.json.ending.reason, 'reported')
  assert.equal(qiaoer.reports.length, 1)
  assert.equal(qiaoer.reports[0].message.text, '不舒服的话')
  const b = await call(base, '/api/state', { sid: B })
  assert.equal(b.json.ending.reason, 'closed')
})

test('限频滑窗：窗口过了就能再来', () => {
  const window = new SlidingWindow(2, 1000)
  assert.equal(window.take('x', 1000).ok, true)
  assert.equal(window.take('x', 1100).ok, true)
  const denied = window.take('x', 1200)
  assert.equal(denied.ok, false)
  assert.ok(denied.retryAfterMs > 0)
  assert.equal(window.take('x', 2100).ok, true)
})

test('API 的限频响应是 429，带一句人话', async t => {
  const qiaoer = new Qiaoer({
    ai: { async choose(text, candidates) { return { pick: candidates[0].id, reason: '测试' } } },
  })
  const server = createHttpServer({
    qiaoer,
    publicDir: PUBLIC,
    log: { error() {} },
    limits: {
      submitsPerSid: 1, submitsPerIp: 100, submitWindowMs: 60000,
      messagesPerSid: 100, messagesPerIp: 100, messageWindowMs: 60000,
    },
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  t.after(async () => { server.closeAllConnections?.(); await new Promise(resolve => server.close(resolve)) })
  const port = server.address().port
  const base = `http://127.0.0.1:${port}`

  const first = await call(base, '/api/entries', { sid: A, method: 'POST', body: { text: '第一句' } })
  assert.equal(first.status, 200)
  const second = await call(base, '/api/entries', { sid: A, method: 'POST', body: { text: '第二句' } })
  assert.equal(second.status, 429)
  assert.equal(second.json.error, 'rate_limited')
  assert.match(second.json.message, /慢一点/)
})

test('预约接口：约一个时间、别人 +1、取消，状态里只有时间和人数', async t => {
  const { base } = await start(t)
  const slot = 10 * 60 * 1000
  const at = Math.ceil((Date.now() + 5 * 60 * 1000) / slot) * slot

  const first = await call(base, '/api/appointments', { sid: A, method: 'POST', body: { at } })
  assert.equal(first.status, 200)
  assert.equal(first.json.appointments.length, 1)
  assert.equal(first.json.appointments[0].at, at)
  assert.equal(first.json.appointments[0].count, 1)
  assert.equal(first.json.appointments[0].mine, true)

  const second = await call(base, '/api/appointments', { sid: B, method: 'POST', body: { at } })
  assert.equal(second.json.appointments[0].count, 2)
  assert.equal(second.json.appointments[0].mine, true)
  assert.equal(second.text.includes(A), false)

  const empty = await call(base, '/api/appointments/cancel', { sid: A, method: 'POST' })
  assert.equal(empty.status, 200)
  assert.equal(empty.json.appointments[0].count, 1)

  const bad = await call(base, '/api/appointments', { sid: A, method: 'POST', body: { at: 0 } })
  assert.equal(bad.status, 400)
  assert.equal(bad.json.error, 'too_soon')
})

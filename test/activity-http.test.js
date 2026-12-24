import test from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { Qiaoer } from '../src/qiaoer.js'
import { createHttpServer } from '../src/app.js'
import { defaultActivities } from '../src/activities/index.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const PUBLIC = path.resolve(__dirname, '..', 'public')
const A = 'a'.repeat(32)
const B = 'b'.repeat(32)
const C = 'c'.repeat(32)

async function start(t, options = {}) {
  const qiaoer = new Qiaoer({
    ai: {
      async choose(text, candidates) {
        return { pick: candidates[0].id, reason: '这是一句测试用的连心理由。' }
      },
    },
    // 端到端接口测试用快进版一起听，不真的等三十秒。
    activities: defaultActivities({
      duet: {
        countdownMs: 120,
        clipMs: 600,
        choicesMs: 60,
        leadMs: 0,
        skipMs: 20,
        advanceMs: 20,
        maxMs: 30_000,
        inviteMs: 2_000,
      },
    }),
    ...options,
  })
  const server = createHttpServer({ qiaoer, publicDir: PUBLIC, log: { error() {} } })
  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolve)
  })
  t.after(async () => {
    server.closeAllConnections?.()
    await new Promise(resolve => server.close(resolve))
  })
  return { qiaoer, server, base: `http://127.0.0.1:${server.address().port}` }
}

async function call(base, pathname, options = {}) {
  const { sid, method = 'GET', body } = options
  const headers = {}
  if (sid) headers['x-qiao-id'] = sid
  if (body !== undefined) headers['content-type'] = 'application/json'
  const response = await fetch(base + pathname, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const text = await response.text()
  let json = null
  try { json = JSON.parse(text) } catch { /* 静态文件 */ }
  return { status: response.status, headers: response.headers, text, json }
}

async function waitFor(check, timeoutMs = 3000) {
  const start = Date.now()
  while (Date.now() - start < timeoutMs) {
    const value = await check()
    if (value) return value
    await new Promise(resolve => setTimeout(resolve, 15))
  }
  throw new Error('waitFor 超时')
}

async function linkedRoom(base) {
  await call(base, '/api/entries', { sid: A, method: 'POST', body: { text: '烧鸡' } })
  await call(base, '/api/state', { sid: A })
  await call(base, '/api/entries', { sid: B, method: 'POST', body: { text: '曹操' } })
  const state = await waitFor(async () => {
    const response = await call(base, '/api/state', { sid: A })
    return response.json.phase === 'chat' ? response.json : null
  })
  return state.room.id
}

test('活动目录和音乐 CSP 都在', async t => {
  const { base } = await start(t)
  const home = await call(base, '/')
  assert.match(home.headers.get('content-security-policy'), /media-src[^;]*audio-ssl\.itunes\.apple\.com/)
  const health = await call(base, '/api/health')
  assert.deepEqual(health.json.activities, ['duet', 'unison', 'relay'])
  const state = await call(base, '/api/state', { sid: A })
  assert.equal(state.json.activities[0].id, 'duet')
  assert.equal(state.json.activities[0].name, '一起听')
  assert.equal('create' in state.json.activities[0], false, '目录里不能带内部方法')
})

test('HTTP：发邀请、对方接受、回答、按停，回到房间', async t => {
  const { base } = await start(t)
  const roomId = await linkedRoom(base)

  const outsider = await call(base, `/api/rooms/${roomId}/invites`, {
    sid: C, method: 'POST', body: { activityId: 'duet' },
  })
  assert.equal(outsider.status, 404)

  const invited = await call(base, `/api/rooms/${roomId}/invites`, {
    sid: A, method: 'POST', body: { activityId: 'duet' },
  })
  assert.equal(invited.status, 200)
  const invite = invited.json.room.invites[0]
  assert.equal(invite.status, 'pending')
  assert.equal(invite.mine, true)
  assert.equal(invited.json.room.activity, null)

  const seenByB = await call(base, '/api/state', { sid: B })
  assert.equal(seenByB.json.room.invites[0].mine, false)

  const wrongAccept = await call(base, `/api/rooms/${roomId}/invites/${invite.id}/accept`, {
    sid: A, method: 'POST',
  })
  assert.equal(wrongAccept.status, 403)
  assert.equal(wrongAccept.json.error, 'not_yours')

  const accepted = await call(base, `/api/rooms/${roomId}/invites/${invite.id}/accept`, {
    sid: B, method: 'POST',
  })
  assert.equal(accepted.status, 200)
  assert.equal(accepted.json.room.activity.type, 'duet')
  assert.equal(accepted.json.room.activity.phase, 'countdown')
  assert.equal(accepted.json.room.invites[0].status, 'accepted')

  const view = await waitFor(async () => {
    const response = await call(base, '/api/state', { sid: A })
    return response.json.room.activity?.choicesOpen ? response.json.room.activity : null
  })
  assert.equal(view.index, 0)
  assert.equal(view.clips.length, 10)
  assert.equal('url' in view.clip, true)

  const answer = await call(base, `/api/rooms/${roomId}/activity/actions`, {
    sid: A, method: 'POST', body: { action: 'answer', value: 'like' },
  })
  assert.equal(answer.status, 200)
  assert.equal(answer.json.room.activity.myChoice, 'like')
  assert.equal(answer.json.room.activity.theirChoice, null)

  const answerB = await call(base, `/api/rooms/${roomId}/activity/actions`, {
    sid: B, method: 'POST', body: { action: 'answer', value: 'like' },
  })
  assert.equal(answerB.json.room.activity.theirChoice, 'like')
  assert.equal(answerB.json.room.activity.myChoice, 'like')

  const stopped = await call(base, `/api/rooms/${roomId}/activity/stop`, {
    sid: B, method: 'POST',
  })
  assert.equal(stopped.status, 200)
  assert.equal(stopped.json.room.activity, null)
  assert.equal(stopped.json.room.activityResults[0].tone, 'stopped')
  assert.match(stopped.json.room.activityResults[0].detail, /是你/)

  const aAfter = await call(base, '/api/state', { sid: A })
  assert.match(aAfter.json.room.activityResults[0].detail, /对方/)
  assert.equal(aAfter.json.room.messages.length, 0)
  assert.equal(aAfter.json.phase, 'chat')

  const again = await call(base, `/api/rooms/${roomId}/activity/actions`, {
    sid: A, method: 'POST', body: { action: 'answer', value: 'like' },
  })
  assert.equal(again.status, 409)
  assert.equal(again.json.error, 'no_activity')
})

#!/usr/bin/env node
/**
 * 巧儿 —— 启动入口。
 *
 *   node server.js            （或 npm start）
 *   PORT=4317 HOST=0.0.0.0 node server.js
 */

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { Qiaoer } from './src/qiaoer.js'
import { createHttpServer } from './src/app.js'
import { DeepSeekMatcher } from './src/ai.js'
import { defaultActivities } from './src/activities/index.js'
import { installRoomObserver } from './experiments/human-agent/observe.mjs'
import { HumanAgentPool } from './src/human-agent/pool.mjs'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)

const PORT = Number(process.env.PORT) || 4317
const HOST = process.env.HOST || '0.0.0.0'
const DATA_FILE = process.env.QIAOER_DATA || path.join(__dirname, '.data', 'state.json')
const PUBLIC_DIR = path.join(__dirname, 'public')

function log(message) {
  console.log(message)
}

function lanAddresses() {
  const addresses = []
  for (const group of Object.values(os.networkInterfaces())) {
    for (const info of group ?? []) {
      if (info.family === 'IPv4' && !info.internal) addresses.push(info.address)
    }
  }
  return [...new Set(addresses)]
}

// ── 数据文件：只在这台机器上，权限 600 ───────────────────────────

fs.mkdirSync(path.dirname(DATA_FILE), { recursive: true, mode: 0o700 })
try { fs.chmodSync(path.dirname(DATA_FILE), 0o700) } catch { /* 不致命 */ }

let restoredData = null
let startupWarning = ''
try {
  restoredData = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'))
} catch (error) {
  if (error?.code !== 'ENOENT') startupWarning = `旧数据读不出来（${error.message}），以空状态开始。`
}

const matcher = new DeepSeekMatcher()
const aiConfigured = matcher.isConfigured()

// 给验收/演示留的小旋钮：把十分钟缩短，看看门是怎么关上的。
function timingFromEnv(name) {
  if (process.env[name] === undefined) return undefined
  const value = Number(process.env[name])
  if (!Number.isFinite(value) || value < 1000) {
    console.warn(`[巧儿] 忽略 ${name}=${process.env[name]}（至少 1000 毫秒）`)
    return undefined
  }
  return value
}
const timing = {}
const waitMs = timingFromEnv('QIAOER_WAIT_MS')
const idleMs = timingFromEnv('QIAOER_IDLE_MS')
const presenceMs = timingFromEnv('QIAOER_PRESENCE_MS')
const inviteMs = timingFromEnv('QIAOER_INVITE_MS')
if (waitMs !== undefined) timing.waitMs = waitMs
if (idleMs !== undefined) timing.idleMs = idleMs
if (presenceMs !== undefined) timing.presenceMs = presenceMs
if (inviteMs !== undefined) timing.inviteMs = inviteMs

// 一起听也有自己的快进旋钮，给端到端验收用的。线上不设，就是默认的三十秒一段。
const duetTiming = {}
for (const [key, envName, minimum] of [
  ['countdownMs', 'QIAOER_DUET_COUNTDOWN_MS', 50],
  ['clipMs', 'QIAOER_DUET_CLIP_MS', 100],
  ['choicesMs', 'QIAOER_DUET_CHOICES_MS', 50],
  ['leadMs', 'QIAOER_DUET_LEAD_MS', 0],
  ['skipMs', 'QIAOER_DUET_SKIP_MS', 10],
  ['advanceMs', 'QIAOER_DUET_ADVANCE_MS', 10],
  ['maxMs', 'QIAOER_DUET_MAX_MS', 1000],
]) {
  if (process.env[envName] === undefined) continue
  const value = Number(process.env[envName])
  if (Number.isFinite(value) && value >= minimum) duetTiming[key] = value
  else console.warn(`[巧儿] 忽略 ${envName}=${process.env[envName]}（至少 ${minimum} 毫秒）`)
}
const unisonTiming = {}
for (const [key, envName, minimum] of [
  ['answerMs', 'QIAOER_UNISON_ANSWER_MS', 50],
  ['revealMs', 'QIAOER_UNISON_REVEAL_MS', 50],
  ['maxMs', 'QIAOER_UNISON_MAX_MS', 1000],
]) {
  if (process.env[envName] === undefined) continue
  const value = Number(process.env[envName])
  if (Number.isFinite(value) && value >= minimum) unisonTiming[key] = value
  else console.warn(`[巧儿] 忽略 ${envName}=${process.env[envName]}（至少 ${minimum} 毫秒）`)
}

const relayTiming = {}
if (process.env.QIAOER_RELAY_MAX_MS !== undefined) {
  const value = Number(process.env.QIAOER_RELAY_MAX_MS)
  if (Number.isFinite(value) && value >= 1000) relayTiming.maxMs = value
  else console.warn(`[巧儿] 忽略 QIAOER_RELAY_MAX_MS=${process.env.QIAOER_RELAY_MAX_MS}（至少 1000 毫秒）`)
}

if (inviteMs !== undefined) {
  duetTiming.inviteMs = inviteMs
  unisonTiming.inviteMs = inviteMs
  relayTiming.inviteMs = inviteMs
}

// 预约（几点来）的粒度、窗口也可以在验收时缩短。
const appointmentTiming = {}
for (const [key, envName, minimum] of [
  ['appointmentSlotMs', 'QIAOER_APPOINTMENT_SLOT_MS', 50],
  ['appointmentLeadMs', 'QIAOER_APPOINTMENT_LEAD_MS', 0],
  ['appointmentWindowMs', 'QIAOER_APPOINTMENT_WINDOW_MS', 1000],
  ['appointmentGraceMs', 'QIAOER_APPOINTMENT_GRACE_MS', 0],
]) {
  if (process.env[envName] === undefined) continue
  const value = Number(process.env[envName])
  if (Number.isFinite(value) && value >= minimum) appointmentTiming[key] = value
  else console.warn(`[巧儿] 忽略 ${envName}=${process.env[envName]}（至少 ${minimum} 毫秒）`)
}

const qiaoer = new Qiaoer({
  ai: aiConfigured ? matcher : null,
  ...timing,
  ...appointmentTiming,
  activities: defaultActivities({ duet: duetTiming, unison: unisonTiming, relay: relayTiming }),
  log: message => log(`[巧儿] ${message}`),
})
if (restoredData) qiaoer.restore(restoredData)

// 只给本地真人仿真实验用：设了 QIAOER_LAB_EVENTS 才把每一条消息另记一份，
// 免得对方发完最后一句就点结束、房间被删掉后聊天记录里漏掉那一句。
if (process.env.QIAOER_LAB_EVENTS) {
  installRoomObserver(qiaoer, process.env.QIAOER_LAB_EVENTS)
}

// 正式版的 AI 搭子：有人单独等够一会儿就有一位来陪。
// QIAOER_AGENT=0 可以完全关掉；QIAOER_AGENT_WAIT_MS 改“等多久”。
const agentEnabled = process.env.QIAOER_AGENT !== '0' && process.env.QIAOER_AGENT !== 'false'
const agentWaitMs = timingFromEnv('QIAOER_AGENT_WAIT_MS') ?? 20_000
const agentMaxActive = Math.max(1, Math.floor(Number(process.env.QIAOER_AGENT_MAX) || 3))
const agentPool = agentEnabled && aiConfigured
  ? new HumanAgentPool({
      qiaoer,
      baseUrl: `http://127.0.0.1:${PORT}`,
      waitMs: agentWaitMs,
      maxActive: agentMaxActive,
      log: message => log(`[AI 搭子] ${message}`),
    })
  : null

// ── 写入：防抖、原子替换、权限 600 ──────────────────────────────

let saveTimer = null

function saveNow() {
  const temp = `${DATA_FILE}.${process.pid}.tmp`
  try {
    fs.writeFileSync(temp, JSON.stringify(qiaoer.serialize()), { mode: 0o600 })
    fs.renameSync(temp, DATA_FILE)
    try { fs.chmodSync(DATA_FILE, 0o600) } catch { /* 不致命 */ }
  } catch (error) {
    console.error(`[巧儿] 保存状态失败：${error.message}`)
  }
}

function scheduleSave() {
  if (saveTimer) return
  saveTimer = setTimeout(() => {
    saveTimer = null
    saveNow()
  }, 60)
  saveTimer.unref?.()
}

qiaoer.onChange = scheduleSave

// 重启后：等大家重新来报到（snapshot 会更新 lastSeenAt），tick 再继续配对。
qiaoer.cleanup()
setInterval(() => {
  try { qiaoer.tick() } catch (error) { log(`[巧儿] tick 出错：${error.message}`) }
}, 1000).unref?.()

const httpServer = createHttpServer({
  qiaoer,
  publicDir: PUBLIC_DIR,
  trustProxy: process.env.TRUST_PROXY === '1',
  log: console,
})

httpServer.on('error', error => {
  if (error.code === 'EADDRINUSE') {
    console.error(`[巧儿] 端口 ${PORT} 被占用了。换一个：PORT=4318 node server.js`)
  } else {
    console.error(`[巧儿] 起不来：${error.message}`)
  }
  process.exit(1)
})

httpServer.listen(PORT, HOST, () => {
  agentPool?.start()
  if (startupWarning) log(`[巧儿] ${startupWarning}`)
  log('')
  log('  巧儿已经开门。')
  log(`  本机：    http://127.0.0.1:${PORT}`)
  for (const address of lanAddresses()) log(`  同一 Wi-Fi：http://${address}:${PORT}`)
  log('')
  log(`  AI：${aiConfigured ? '已就绪（DeepSeek）' : '没有找到凭据，只能使用兜底连线'}`)
  log(agentPool
    ? `  AI 搭子：开启（有人单独等满 ${Math.round(agentWaitMs / 1000)} 秒会来；最多同时 ${agentMaxActive} 位）`
    : `  AI 搭子：${agentEnabled ? '没找到模型凭据，未开启' : '已关闭（QIAOER_AGENT）'}`)
  log(`  数据：${DATA_FILE}`)
  log('  按 Ctrl+C 关门。')
  log('')
})

let closing = false
function shutdown() {
  if (closing) return
  closing = true
  if (saveTimer) {
    clearTimeout(saveTimer)
    saveTimer = null
  }
  agentPool?.stop()
  saveNow()
  httpServer.close(() => process.exit(0))
  setTimeout(() => process.exit(0), 800).unref()
}

process.on('SIGINT', shutdown)
process.on('SIGTERM', shutdown)

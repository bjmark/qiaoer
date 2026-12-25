#!/usr/bin/env node
/**
 * 盲测监听器。
 *
 * 用法（先起本地实验服务，另开一个终端）：
 *   QIAOER_LAB_URL=http://127.0.0.1:4321 \
 *   QIAOER_LAB_DATA=.work/human-agent/live/state.json \
 *   node experiments/human-agent/blind-run.mjs
 *
 * 它什么都不做，直到你在本地页面写下一个词。
 * 看到等待中的词后，过几秒，它用一个“仿真访客”的身份写词、等匹配、聊天。
 * 聊天记录写到 .work/human-agent/transcripts/ 里（已在 .gitignore / .work 下）。
 */

import fs from 'node:fs'
import path from 'node:path'
import process from 'node:process'

import { LabClient } from '../../src/human-agent/client.mjs'
import { PersonaChatModel } from '../../src/human-agent/chat-model.mjs'
import { chooseFreshCast, markUsed, readUsed, writeUsed } from '../../src/human-agent/cast.mjs'
import { SimulatedHuman } from '../../src/human-agent/simulated-human.mjs'
import { randomBetween } from '../../src/human-agent/timing.mjs'

const root = path.resolve(import.meta.dirname, '..', '..')
const baseUrl = process.env.QIAOER_LAB_URL || 'http://127.0.0.1:4321'
const dataFile = path.resolve(process.env.QIAOER_LAB_DATA || path.join(root, '.work', 'human-agent', 'live', 'state.json'))
const outDir = path.resolve(process.env.QIAOER_LAB_OUT || path.join(root, '.work', 'human-agent', 'transcripts'))
const joinMinMs = Number(process.env.QIAOER_LAB_JOIN_MIN_MS || 2500)
const joinMaxMs = Number(process.env.QIAOER_LAB_JOIN_MAX_MS || 9000)
const pollMs = Number(process.env.QIAOER_LAB_WATCH_MS || 300)
const eventsFile = process.env.QIAOER_LAB_EVENTS
  ? path.resolve(process.env.QIAOER_LAB_EVENTS)
  : null
const usedFile = path.resolve(process.env.QIAOER_LAB_USED
  || path.join(root, '.work', 'human-agent', 'used.json'))

const log = message => console.log(`[blind] ${message}`)

function readData() {
  try { return JSON.parse(fs.readFileSync(dataFile, 'utf8')) } catch { return null }
}

function stamp(date = new Date()) {
  const pad = n => String(n).padStart(2, '0')
  return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`
}

async function waitForNewEntry(ignoreIds) {
  for (;;) {
    const data = readData()
    const entries = Array.isArray(data?.entries) ? data.entries : []
    const fresh = entries.filter(entry => entry && !ignoreIds.has(entry.id) && typeof entry.text === 'string')
    // 有人刷新页面后会换一个 sid、留下旧的等待词；挑最新的那个。
    if (fresh.length > 0) return fresh.sort((a, b) => b.createdAt - a.createdAt)[0]
    await new Promise(resolve => setTimeout(resolve, pollMs))
  }
}

async function main() {
  const model = new PersonaChatModel()
  if (!model.isConfigured()) {
    console.error('[blind] 没有可用的 DeepSeek 凭据，先别开始。')
    process.exit(1)
  }

  fs.mkdirSync(outDir, { recursive: true, mode: 0o700 })
  log(`打开 ${baseUrl} 写下你的词，像平常一样聊就好。`)
  log('（监听中，不需要你操作终端。）')

  const ignoreIds = new Set((readData()?.entries ?? []).map(entry => entry.id))
  for (;;) {
    const entry = await waitForNewEntry(ignoreIds)
    ignoreIds.add(entry.id)
    log('看到有人在等了。')

    const wait = Math.round(randomBetween(joinMinMs, joinMaxMs))
    await new Promise(resolve => setTimeout(resolve, wait))

    // 等的时候对方可能收回了词，或者已经被别人配走了。
    const now = readData()
    if (!Array.isArray(now?.entries) || !now.entries.some(item => item.id === entry.id)) {
      log('那个词已经不在等了，继续听。')
      continue
    }

    // 每轮换一个没用过的人设和词，别再让上一轮聊过的人“碰巧”出现。
    const used = readUsed(usedFile)
    const cast = chooseFreshCast(used, Math.random, [entry.text])
    markUsed(used, cast)
    writeUsed(usedFile, used)
    const { persona, wordInfo } = cast
    const client = new LabClient({ baseUrl })
    const transcriptFile = path.join(outDir, `blind-${stamp()}.json`)
    let lastWrite = 0
    const save = transcript => {
      // 不每次轮询都写盘；最多一秒一次，加结束时强写。
      const nowMs = Date.now()
      if (nowMs - lastWrite < 900) return
      lastWrite = nowMs
      writeTranscript(transcriptFile, transcript)
    }

    const human = new SimulatedHuman({
      client,
      model,
      persona,
      wordInfo,
      timing: {},
      log: message => console.log(`[agent] ${message}`),
      onUpdate: save,
    })
    human.transcript.mode = 'blind'
    human.transcript.partnerEntry = { text: entry.text, createdAt: entry.createdAt }
    save(human.transcript)

    // 旁观者：每 150ms 看一眼状态文件里的房间。
    // 万一对方发完最后一句就点了“结束”，仿真访客可能来不及收进 transcript；
    // 这里从落盘的状态里把漏掉的消息捡回来。
    const ledger = new Map()
    const recorder = setInterval(() => {
      const data = readData()
      for (const room of data?.rooms ?? []) {
        if (room?.a?.sid !== client.sid && room?.b?.sid !== client.sid) continue
        for (const message of room.messages ?? []) {
          if (!ledger.has(message.id)) {
            ledger.set(message.id, {
              id: message.id,
              who: message.sid === client.sid ? 'agent' : 'human',
              text: message.text,
              at: new Date(message.at).toISOString(),
              atMs: message.at,
              recovered: true,
            })
          }
        }
      }
    }, 150)
    recorder.unref?.()

    log(`换了一个身份，写下一个词。（记录：${path.relative(root, transcriptFile)}）`)
    try {
      const transcript = await human.run()
      clearInterval(recorder)
      let recovered = mergeRecoveredMessages(transcript, ledger)
      if (eventsFile) recovered += mergeEventMessages(transcript, eventsFile, client.sid)
      if (recovered > 0) transcript.recoveredMessages = recovered
      writeTranscript(transcriptFile, transcript)
      log(`这一轮结束。记录写到了 ${path.relative(root, transcriptFile)}。`)
      log(`消息 ${transcript.messages.length} 条；散场：${transcript.ending?.reason || '未见结束画面'}${transcript.ending ? `；用时 ${Math.round(transcript.ending.durationMs / 1000)} 秒` : ''}`)
      process.exit(0)
    } catch (error) {
      clearInterval(recorder)
      mergeRecoveredMessages(human.transcript, ledger)
      if (eventsFile) mergeEventMessages(human.transcript, eventsFile, client.sid)
      writeTranscript(transcriptFile, human.transcript)
      console.error(`[blind] 这一轮中途出错：${error.stack || error.message}`)
      process.exit(1)
    }
  }
}

/** 用状态文件里捡到的消息，补上 transcript 可能漏掉的那几条。 */
function mergeRecoveredMessages(transcript, ledger) {
  const known = new Set((transcript.messages ?? []).map(message => message.id))
  let added = 0
  for (const message of ledger.values()) {
    if (known.has(message.id)) continue
    transcript.messages.push(message)
    added += 1
  }
  if (added > 0) transcript.messages.sort((a, b) => a.atMs - b.atMs)
  return added
}

/** 用服务端实验观察日志（QIAOER_LAB_EVENTS）里记下的消息，补上漏掉的。 */
function mergeEventMessages(transcript, file, agentSid) {
  if (!transcript.room) return 0
  let lines = []
  try { lines = fs.readFileSync(file, 'utf8').split('\n') } catch { return 0 }
  const known = new Set((transcript.messages ?? []).map(message => message.id))
  let added = 0
  for (const line of lines) {
    if (!line.trim()) continue
    let event
    try { event = JSON.parse(line) } catch { continue }
    if (event?.type !== 'message' || !event.message || event.roomId !== transcript.room.id) continue
    if (known.has(event.message.id)) continue
    known.add(event.message.id)
    transcript.messages.push({
      id: event.message.id,
      who: event.sid === agentSid ? 'agent' : 'human',
      text: event.message.text,
      at: new Date(event.message.at).toISOString(),
      atMs: event.message.at,
      recovered: true,
    })
    added += 1
  }
  if (added > 0) transcript.messages.sort((a, b) => a.atMs - b.atMs)
  return added
}

function writeTranscript(file, transcript) {
  const temp = `${file}.tmp`
  fs.writeFileSync(temp, JSON.stringify(transcript, null, 2), { mode: 0o600 })
  fs.renameSync(temp, file)
}

main().catch(error => {
  console.error(`[blind] 监听器出错：${error.stack || error.message}`)
  process.exit(1)
})

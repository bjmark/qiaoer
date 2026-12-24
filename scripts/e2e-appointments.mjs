/**
 * 真浏览器验收：首页顶上的「几点来」预约条。
 *
 * 需要本地服务（从空房间开始），以及 Chrome 开着 9222 调试端口：
 *     QIAOER_URL=http://127.0.0.1:4328 QIAOER_URL_ALT=http://localhost:4328 node scripts/e2e-appointments.mjs
 */

import assert from 'node:assert/strict'
import { connectNewPage, sleep } from './cdp.mjs'

const BASE = process.env.QIAOER_URL || 'http://127.0.0.1:4328'
const ALT = process.env.QIAOER_URL_ALT || 'http://localhost:4328'
const CDP = Number(process.env.QIAOER_CDP_PORT || 9222)

const health = await (await fetch(`${BASE}/api/health`)).json()
assert.equal(health.waiting, 0)
assert.equal(health.rooms, 0)

const a = await connectNewPage(CDP)
const b = await connectNewPage(CDP)

async function fresh(page, url) {
  await page.goto(url)
  await page.evaluate('localStorage.clear()')
  await page.send('Page.reload')
  await page.waitFor('document.readyState === "complete"', 10000)
  await page.waitFor('document.body.dataset.stage === "idle"', 15000)
  await sleep(300)
}

async function chips(page) {
  return page.evaluate(`JSON.stringify([...document.querySelectorAll('.appointment-chip')].map(chip => ({
    text: chip.innerText.replace(/\\n/g, ' ').replace(/\\s+/g, ' ').trim(),
    mine: chip.classList.contains('is-mine'),
  })))`)
}

try {
  await fresh(a, BASE)
  await fresh(b, ALT)

  assert.equal(await a.evaluate('document.querySelector("#appointmentEmpty").hidden'), false)
  assert.deepEqual(JSON.parse(await chips(a)), [])

  // 没人约的时候，板是空的：只有「＋ 约个时间」。
  await a.click('#appointmentAdd')
  await a.waitFor('document.querySelector("#appointmentDialog").open === true')
  const preview = await a.text('#appointmentPreview')
  assert.match(preview, /约在 (今天|明天) \d{2}:\d{2}/)
  assert.equal(await a.evaluate('document.querySelectorAll(".appointment-day").length >= 1'), true)
  assert.equal(await a.evaluate('document.querySelectorAll("#appointmentMinutes button").length <= 6'), true)
  await a.click('#appointmentConfirm')
  await a.waitFor('document.querySelector("#appointmentDialog").open === false', 5000)

  await a.waitFor('document.querySelectorAll(".appointment-chip").length === 1', 5000)
  const mine = JSON.parse(await chips(a))
  assert.equal(mine.length, 1)
  assert.equal(mine[0].mine, true)
  assert.match(mine[0].text, /1 人/)
  assert.equal(await a.evaluate('document.querySelector("#appointmentEmpty").hidden'), true)

  // 另一个浏览器看到这一条：1 人 · 我也来。
  await b.waitFor('document.querySelectorAll(".appointment-chip").length === 1', 8000)
  const seenByB = JSON.parse(await chips(b))
  assert.equal(seenByB[0].mine, false)
  assert.match(seenByB[0].text, /1 人/)

  await b.click('.appointment-chip')
  await b.waitFor('document.querySelector(".appointment-chip.is-mine") !== null', 5000)
  await b.waitFor('document.querySelector(".appointment-chip").innerText.includes("2 人")', 5000)
  await a.waitFor('document.querySelector(".appointment-chip") && document.querySelector(".appointment-chip").innerText.includes("2 人")', 8000)
  assert.equal(JSON.parse(await chips(a))[0].mine, true)

  // 再点自己那一格 = 取消。取消完只剩对方那一票。
  await a.click('.appointment-chip')
  await a.waitFor('document.querySelector(".appointment-chip") && document.querySelector(".appointment-chip").innerText.includes("1 人") && !document.querySelector(".appointment-chip.is-mine")', 5000)
  await b.waitFor('document.querySelector(".appointment-chip") && document.querySelector(".appointment-chip").innerText.includes("1 人")', 8000)

  await b.click('.appointment-chip')
  await b.waitFor('document.querySelectorAll(".appointment-chip").length === 0', 5000)
  assert.equal(await b.evaluate('document.querySelector("#appointmentEmpty").hidden'), false)

  // 刷新之后预约还在。
  await a.click('#appointmentAdd')
  await a.waitFor('document.querySelector("#appointmentDialog").open === true')
  await a.click('#appointmentConfirm')
  await a.waitFor('document.querySelectorAll(".appointment-chip").length === 1', 5000)
  await a.send('Page.reload')
  await a.waitFor('document.body.dataset.stage === "idle"', 15000)
  await a.waitFor('document.querySelectorAll(".appointment-chip").length === 1', 5000)
  assert.equal(JSON.parse(await chips(a))[0].mine, true)

  const errors = [...a.errors, ...a.consoleErrors, ...b.errors, ...b.consoleErrors]
  if (errors.length) {
    console.error('BROWSER ERRORS:\n' + errors.join('\n'))
    process.exitCode = 1
  } else {
    console.log('BROWSER ERRORS: 0')
  }
  console.log('APPOINTMENTS E2E OK')
} finally {
  await a.close()
  await b.close()
}

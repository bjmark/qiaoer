import assert from 'node:assert/strict'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { connectNewPage, sleep } from './cdp.mjs'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const BASE = process.env.QIAOER_URL || 'http://127.0.0.1:4318'
const ALT = process.env.QIAOER_URL_ALT || 'http://localhost:4318'
const CDP = Number(process.env.QIAOER_CDP_PORT || 9222)
const OUT = path.resolve(__dirname, '..', 'screenshots', 'activity')

const initialHealth = await (await fetch(`${BASE}/api/health`)).json()
assert.equal(initialHealth.waiting, 0)
assert.equal(initialHealth.rooms, 0)

const a = await connectNewPage(CDP)
const b = await connectNewPage(CDP)

async function fresh(page, url) {
  await page.goto(url)
  await page.evaluate('localStorage.clear()')
  await page.send('Page.reload')
  await page.waitFor('document.readyState === "complete"', 10000)
  await page.waitFor('document.body.dataset.stage === "idle"', 10000)
}

async function enterRoom() {
  await fresh(a, BASE)
  await fresh(b, ALT)
  await a.fill('#wordInput', '咖啡')
  await a.click('#wordSubmit')
  await a.waitForStage('waiting')
  await b.fill('#wordInput', '清醒')
  await b.click('#wordSubmit')
  await a.waitForStage('chat', 30000)
  await b.waitForStage('chat', 30000)
}

async function invite() {
  await a.click('#inviteBtn')
  await a.waitFor('document.querySelector("#activityDialog").open === true')
  await a.click('#activityList [data-invite-activity="duet"]')
  await b.waitFor('!!document.querySelector(".invite-action.accept")', 5000)
}

try {
  await enterRoom()
  await invite()
  await b.click('[data-invite-action="decline"]')
  await a.waitFor('document.querySelector(".invite-card.is-done")?.textContent.includes("对方婉拒")', 5000)
  await b.waitFor('document.querySelector(".invite-card.is-done")?.textContent.includes("你婉拒")', 5000)
  await sleep(200)
  await a.screenshot(path.join(OUT, '11-invite-declined-a.png'))

  await invite()
  await b.click('.invite-action.accept')
  await a.waitForStage('activity', 5000)
  await b.waitForStage('activity', 5000)
  await a.waitFor('document.querySelector("#duetChoices").dataset.open === "true"', 5000)
  const beforeReload = await a.text('#duetTrack')
  assert.ok(beforeReload.length > 0)

  // 中途刷新：应当直接从当前这一段接上，不是重新开一局，也不丢房。
  await a.send('Page.reload')
  await sleep(300)
  await a.waitFor('document.readyState === "complete"', 10000)
  await a.waitFor('document.body.dataset.stage === "activity"', 8000)
  await sleep(500)
  assert.equal(await a.text('#duetTrack'), beforeReload)
  assert.equal(await a.evaluate('document.querySelector("#duetListen").hidden'), false)
  await a.screenshot(path.join(OUT, '12-resumed-after-reload-a.png'))

  await a.click('#activityStopBtn')
  await a.waitFor('document.querySelector("#confirmDialog").open === true')
  await sleep(200)
  await a.screenshot(path.join(OUT, '13-stop-confirm-a.png'))
  await a.click('#confirmOk')
  await a.waitForStage('chat', 5000)
  await b.waitForStage('chat', 5000)
  await sleep(500)
  await a.screenshot(path.join(OUT, '14-stopped-result-a.png'))
  await b.screenshot(path.join(OUT, '15-stopped-result-b.png'))

  assert.equal(await a.evaluate('document.querySelector(".activity-result").classList.contains("tone-stopped")'), true)
  assert.match(await a.text('.activity-result h3'), /先停在这里/)
  assert.match(await a.text('.activity-result-detail'), /是你/)
  assert.match(await b.text('.activity-result-detail'), /对方/)
  assert.equal(await a.evaluate('document.querySelectorAll(".activity-result-items li").length'), 0)

  // 收尾：从房间菜单离开，不在服务器上留一间验收房。
  await a.click('#roomMenuBtn')
  await a.waitFor('document.querySelector("#roomMenuDialog").open === true')
  await a.click('#leaveBtn')
  await a.waitFor('document.querySelector("#confirmDialog").open === true')
  await a.click('#confirmOk')
  await a.waitForStage('ended', 5000)
  await b.waitForStage('ended', 5000)

  const errors = [...a.errors, ...a.consoleErrors, ...b.errors, ...b.consoleErrors]
  if (errors.length) {
    console.error('BROWSER ERRORS:\n' + errors.join('\n'))
    process.exitCode = 1
  } else {
    console.log('BROWSER ERRORS: 0')
  }
  console.log('CONTROLS E2E OK')
} finally {
  await a.close()
  await b.close()
}

const health = await (await fetch(`${BASE}/api/health`)).json()
console.log('HEALTH:', JSON.stringify(health))
assert.equal(health.rooms, 0)

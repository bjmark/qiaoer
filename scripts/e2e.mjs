/**
 * 真浏览器、真 AI 的移动端验收。
 * 先启动 node server.js，再跑：
 *     node scripts/e2e.mjs
 * 会用两个全新的 Chrome profile 扮演两位陌生人，截图放到 screenshots/。
 */

import assert from 'node:assert/strict'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { connectNewPage, sleep } from './cdp.mjs'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const OUT = path.resolve(__dirname, '..', 'screenshots')
const BASE = process.env.QIAOER_URL || 'http://127.0.0.1:4317'
// 两个“陌生人”用两个不同的源，所以 localStorage 里的匿名身份互不相干。
const ALT_BASE = process.env.QIAOER_URL_ALT || 'http://localhost:4317'
const CDP_PORT = Number(process.env.QIAOER_CDP_PORT || 9222)

function shot(name) {
  return path.join(OUT, name)
}

async function snap(page, name) {
  // 后台标签页的 CSS 动画会暂停、画面也可能停在上一次合成结果；
  // 截图前把它带到前台，等过渡结束再拍。
  await page.send('Page.bringToFront')
  await sleep(550)
  await page.screenshot(shot(name))
}

async function main() {
  const health = await (await fetch(`${BASE}/api/health`)).json()
  assert.equal(health.ok, true, 'server must be running')
  assert.equal(health.aiConfigured, true, 'real AI must be configured for this run')
  assert.equal(health.waiting, 0, 'start with an empty pool')
  assert.equal(health.rooms, 0, 'start with no open rooms')

  const a = await connectNewPage(CDP_PORT)
  const b = await connectNewPage(CDP_PORT)

  async function fresh(page, url) {
    await page.goto(url)
    await page.evaluate('localStorage.clear()')
    await page.send('Page.reload')
    await page.waitFor('document.readyState === "complete"', 10000, 'reload readyState')
    await page.waitFor('document.body.dataset.stage && document.body.dataset.stage !== "loading"', 15000, 'app ready after reload')
    await page.waitForStage('idle')
  }

  try {
    // 1. 落地页
    await fresh(a, BASE)
    await snap(a, '01-idle-mobile.png')
    assert.equal(await a.evaluate('document.documentElement.scrollWidth <= window.innerWidth'), true, 'landing: no horizontal overflow')
    assert.match(await a.text('#poolText'), /^此刻有 \d+ 个词，也在等一个回音$/)

    // 2. 怎么玩
    await a.click('#howBtn')
    await a.waitFor('document.querySelector("#howDialog").open === true')
    await sleep(300)
    await snap(a, '02-how-mobile.png')
    await a.click('#howDialog [data-close]')
    await a.waitFor('document.querySelector("#howDialog").open === false')

    // 3. A 写下一个词 → 等待
    await a.fill('#wordInput', '烧鸡')
    await a.click('#wordSubmit')
    await a.waitForStage('waiting')
    await snap(a, '03-waiting-mobile.png')
    assert.equal(await a.text('#waitWord'), '烧鸡')
    assert.equal(await a.evaluate('document.documentElement.scrollWidth <= window.innerWidth'), true, 'waiting: no horizontal overflow')

    // 4. B 也写下一个词 → AI 连线 → 两边同时进屋
    await fresh(b, ALT_BASE)
    await b.fill('#wordInput', '曹操')
    await b.click('#wordSubmit')
    await a.waitForStage('chat', 30000)
    await b.waitForStage('chat', 30000)
    await sleep(700)

    const reasonA = await a.text('#roomReason')
    const reasonB = await b.text('#roomReason')
    assert.ok(reasonA.length > 5)
    assert.equal(reasonA, reasonB, 'both see the same connection line')
    assert.equal(await a.text('#pairMine'), '烧鸡')
    assert.equal(await a.text('#pairTheirs'), '曹操')
    assert.equal(await b.text('#pairMine'), '曹操')
    assert.equal(await b.text('#pairTheirs'), '烧鸡')
    assert.equal(await a.evaluate('document.documentElement.scrollWidth <= window.innerWidth'), true, 'room: no horizontal overflow')
    assert.equal(await a.evaluate('document.querySelector("#roomScroll").scrollWidth <= document.querySelector("#roomScroll").clientWidth + 1'), true, 'room scroll: no horizontal overflow')
    assert.equal(await a.evaluate('document.querySelector("#roomScroll").scrollTop < 5'), true, 'room opens showing the reason at the top')

    await snap(a, '04-room-a-matched.png')
    await snap(b, '05-room-b-matched.png')

    // 5. A 说话（按钮发送）
    await a.fill('#messageInput', '你好呀，真巧。')
    await a.click('#sendBtn')
    await a.waitFor('document.querySelector("#chatMessages").textContent.includes("你好呀，真巧。")', 5000)
    await b.waitFor('document.querySelector("#chatMessages").textContent.includes("你好呀，真巧。")', 5000)
    await sleep(400)
    await snap(a, '06-room-a-sent.png')
    await snap(b, '07-room-b-received.png')
    assert.equal(await b.evaluate('document.querySelectorAll("#chatMessages .msg.mine").length'), 0)
    assert.equal(await b.evaluate('document.querySelectorAll("#chatMessages .msg.theirs").length'), 1)
    assert.equal(await a.evaluate('document.querySelectorAll("#chatMessages .msg.mine").length'), 1)

    // 6. B 用回车回复
    await b.fill('#messageInput', '是呀，曹操鸡真香。')
    await b.pressEnter('#messageInput')
    await a.waitFor('document.querySelector("#chatMessages").textContent.includes("是呀，曹操鸡真香。")', 5000)
    await sleep(400)
    await snap(a, '08-room-a-two-messages.png')

    // 7. 房间菜单和确认弹层
    await a.click('#roomMenuBtn')
    await a.waitFor('document.querySelector("#roomMenuDialog").open === true')
    await sleep(250)
    await snap(a, '09-room-menu-mobile.png')
    await a.click('#roomMenuDialog [data-close]')
    await a.waitFor('document.querySelector("#roomMenuDialog").open === false')

    await a.click('#roomMenuBtn')
    await a.click('#leaveBtn')
    await a.waitFor('document.querySelector("#confirmDialog").open === true')
    await sleep(250)
    await snap(a, '10-confirm-mobile.png')
    await a.click('#confirmOk')
    await a.waitForStage('ended', 5000)
    await sleep(500)
    await snap(a, '11-ended-a-mobile.png')
    await b.waitForStage('ended', 5000)
    await sleep(300)
    await snap(b, '12-ended-b-mobile.png')

    assert.equal(await a.text('#endedTitle'), '你先离开了。')
    assert.equal(await b.text('#endedTitle'), '对方先离开了。')
    assert.equal((await a.text('#endedReason')).length > 5, true)
    assert.equal(await a.evaluate('document.documentElement.scrollWidth <= window.innerWidth'), true, 'ended: no horizontal overflow')
    assert.equal(JSON.stringify(await a.evaluate('document.body.innerText')).includes('你好呀，真巧。'), false, 'ended screen must not keep the chat text')

    // 8. 再写一个词：回到入口
    await a.click('#againBtn')
    await a.waitForStage('idle')
    await sleep(200)
    assert.equal(await a.text('#wordInput'), '')
    await snap(a, '13-idle-again-mobile.png')

    // 9. 桌面视口也看一眼
    await a.setDesktop()
    await sleep(500)
    await snap(a, '14-idle-desktop.png')

    const errors = [...a.errors, ...a.consoleErrors, ...b.errors, ...b.consoleErrors]
    if (errors.length) {
      console.error('BROWSER ERRORS:\n' + errors.join('\n'))
      process.exitCode = 1
    }

    console.log('REASON:', reasonA)
    console.log('STAGES:', await a.evaluate('document.body.dataset.stage'), await b.evaluate('document.body.dataset.stage'))
    console.log('SCREENSHOTS:', OUT)
    console.log('BROWSER ERRORS:', errors.length)
  } finally {
    await a.close()
    await b.close()
  }

  const end = await (await fetch(`${BASE}/api/health`)).json()
  console.log('HEALTH AT END:', JSON.stringify(end))
  assert.equal(end.waiting, 0)
  assert.equal(end.rooms, 0)
}

main().catch(error => {
  console.error(error)
  process.exitCode = 1
})

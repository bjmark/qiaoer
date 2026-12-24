import assert from 'node:assert/strict'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { connectNewPage, sleep } from './cdp.mjs'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const BASE = process.env.QIAOER_URL || 'http://127.0.0.1:4318'
const ALT = process.env.QIAOER_URL_ALT || 'http://localhost:4318'
const CDP = Number(process.env.QIAOER_CDP_PORT || 9222)
const OUT = path.resolve(__dirname, '..', 'screenshots', 'activity')

const health = await (await fetch(`${BASE}/api/health`)).json()
assert.equal(health.waiting, 0)
assert.equal(health.rooms, 0)

const a = await connectNewPage(CDP)
const b = await connectNewPage(CDP)

async function fresh(page, url) {
  await page.goto(url)
  await page.evaluate('localStorage.clear()')
  await page.send('Page.reload')
  await page.waitFor('document.readyState === "complete"', 10000, 'reload readyState')
  await page.waitFor('document.body.dataset.stage && document.body.dataset.stage !== "loading"', 15000, 'app ready')
  await page.waitForStage('idle')
}

async function shot(page, name) {
  await page.send('Page.bringToFront')
  await sleep(200)
  return await page.screenshot(path.join(OUT, name))
}

function choiceWord(choice) {
  return { like: '喜欢', dislike: '不喜欢', meh: '没感觉' }[choice]
}

const PLAN = [
  ['like', 'like'],
  ['like', 'like'],
  ['dislike', 'dislike'],
  ['like', 'meh'],
  ['meh', 'like'],
  ['like', 'like'],
  ['dislike', 'dislike'],
  ['like', 'like'],
  ['like', 'like'],
  ['like', 'like'],
]

try {
  await fresh(a, BASE)
  await fresh(b, ALT)

  await a.fill('#wordInput', '烧鸡')
  await a.click('#wordSubmit')
  await a.waitForStage('waiting')
  await b.fill('#wordInput', '曹操')
  await b.click('#wordSubmit')
  await a.waitForStage('chat', 30000)
  await b.waitForStage('chat', 30000)
  await sleep(500)

  await a.click('#inviteBtn')
  await a.waitFor('document.querySelector("#activityDialog").open === true')
  await sleep(200)
  await shot(a, '01-activity-picker.png')
  assert.equal(await a.evaluate('document.querySelector(".activity-pick-copy strong").textContent'), '一起听')
  assert.match(await a.evaluate('document.querySelector("#activityList").textContent'), /各听十段/)
  assert.equal(await a.evaluate('document.documentElement.scrollWidth <= window.innerWidth'), true)

  await a.click('#activityList [data-invite-activity="duet"]')
  await a.waitFor('document.querySelector("#activityDialog").open === false')
  await b.waitFor('!!document.querySelector(".invite-action.accept")', 5000)
  await sleep(300)
  await shot(a, '02-invite-sent-a.png')
  await shot(b, '03-invite-received-b.png')
  assert.match(await a.evaluate('document.querySelector(".invite-card").textContent'), /等对方回应/)
  assert.match(await b.evaluate('document.querySelector(".invite-card").textContent'), /对方发来一张「一起听」的邀请/)
  assert.equal(await b.evaluate('document.querySelectorAll(".invite-action.accept").length'), 1)

  await b.click('.invite-action.accept')
  await a.waitFor('document.body.dataset.stage === "activity"', 5000)
  await b.waitFor('document.body.dataset.stage === "activity"', 5000)
  await shot(a, '04-countdown-a.png')
  assert.match(await a.evaluate('document.querySelector("#activityName").textContent'), /一起听/)
  assert.equal(await b.evaluate('document.documentElement.scrollWidth <= window.innerWidth'), true)

  let needHeaderShot = true
  for (let clip = 0; clip < 10; clip += 1) {
    await a.waitFor(`document.body.dataset.stage === 'chat' || document.querySelector('#duetChoices')?.dataset.open === 'true'`, 9000, `clip ${clip} choices`)
    if (await a.evaluate(`document.body.dataset.stage === 'chat'`)) throw new Error(`第 ${clip + 1} 段前就回到了聊天`)
    if (needHeaderShot) {
      await shot(a, '05-listening-a.png')
      await shot(b, '06-listening-b.png')
      needHeaderShot = false
    }
    const pos = await a.text('#duetPos')
    assert.match(pos, new RegExp(`第 ${clip + 1} 段`))

    const [choiceA, choiceB] = PLAN[clip]
    if (await a.evaluate('document.querySelector("#duetAudioUnblock").hidden === false')) {
      await a.click('#duetAudioUnblock')
      await sleep(250)
    }
    await a.click(`[data-duet-choice="${choiceA}"]`)
    await b.waitFor(`document.querySelector('#duetTheirChoice').textContent === '${choiceWord(choiceA)}'`, 4000, 'opponent answer visible')
    if (clip === 0) await shot(b, '07-opponent-choice-visible-b.png')
    await b.click(`[data-duet-choice="${choiceB}"]`)

    await a.waitFor(`(() => {
      if (document.body.dataset.stage === 'chat') return true;
      const pos = document.querySelector('#duetPos')?.textContent || '';
      const m = pos.match(/第 (\\d+) 段/);
      return m && Number(m[1]) - 1 !== ${clip};
    })()`, 9000, `clip ${clip} to finish`)
  }

  await a.waitForStage('chat', 8000)
  await b.waitForStage('chat', 8000)
  await sleep(700)
  await shot(a, '08-result-a.png')
  await shot(b, '09-result-b.png')

  assert.equal(await a.evaluate('document.querySelectorAll(".activity-result").length'), 1)
  assert.match(await a.text('.activity-result h3'), /十段听完了/)
  assert.equal(await a.evaluate('document.querySelectorAll(".activity-result-items li").length'), 6)
  assert.match(await a.evaluate('document.querySelector(".activity-result").textContent'), /下面这些，你们都说喜欢/)
  assert.equal(await a.evaluate('document.body.dataset.stage'), 'chat')
  assert.ok(await a.evaluate('document.querySelector(".activity-result").getBoundingClientRect().width > 200'))
  assert.equal(await a.evaluate('document.documentElement.scrollWidth <= window.innerWidth'), true)
  assert.equal(await a.evaluate('document.querySelector("#roomScroll").scrollWidth <= document.querySelector("#roomScroll").clientWidth + 1'), true)

  // 听完之后，原来的聊天还在，继续说话。
  await a.fill('#messageInput', '刚才第五段，我们都挺喜欢的。')
  await a.click('#sendBtn')
  await b.waitFor('document.querySelector("#chatMessages").textContent.includes("刚才第五段，我们都挺喜欢的。")', 5000)
  await sleep(300)
  await shot(a, '10-chat-after-listening-a.png')
  assert.match(await b.evaluate('document.querySelector("#chatMessages").textContent'), /刚才第五段/)

  // 收尾：从房间菜单离开，让下一轮验收从空房间开始。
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
  console.log('ACTIVITY E2E OK')
} finally {
  await a.close()
  await b.close()
}

// 到此页面还开着房间；用界面里的离开菜单收尾，方便这个脚本重复运行。
const roomNote = await (await fetch(`${BASE}/api/health`)).json()
console.log('HEALTH:', JSON.stringify(roomNote))

/**
 * 真浏览器验收：异口同声 → 一起接一句。
 *
 * 需要本地服务（建议短一点的邀请时效），以及 Chrome 开着 9222 调试端口。
 *     QIAOER_URL=http://127.0.0.1:4318 QIAOER_URL_ALT=http://localhost:4318 node scripts/e2e-text-activities.mjs
 */

import assert from 'node:assert/strict'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { connectNewPage, sleep } from './cdp.mjs'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const BASE = process.env.QIAOER_URL || 'http://127.0.0.1:4318'
const ALT = process.env.QIAOER_URL_ALT || 'http://localhost:4318'
const CDP = Number(process.env.QIAOER_CDP_PORT || 9222)
const OUT = path.resolve(__dirname, '..', 'screenshots', 'activity-text')

const health = await (await fetch(`${BASE}/api/health`)).json()
assert.equal(health.waiting, 0)
assert.equal(health.rooms, 0)
assert.deepEqual(health.activities, ['duet', 'unison', 'relay'])

const a = await connectNewPage(CDP)
const b = await connectNewPage(CDP)

async function fresh(page, url) {
  await page.goto(url)
  await page.evaluate('localStorage.clear()')
  await page.send('Page.reload')
  await page.waitFor('document.readyState === "complete"', 10000)
  await page.waitFor('document.body.dataset.stage && document.body.dataset.stage !== "loading"', 15000)
  await page.waitForStage('idle')
}

async function shot(page, name) {
  await page.send('Page.bringToFront')
  await sleep(220)
  return page.screenshot(path.join(OUT, name))
}

async function invite(activityId) {
  await a.click('#inviteBtn')
  await a.waitFor('document.querySelector("#activityDialog").open === true')
  await a.click(`#activityList [data-invite-activity="${activityId}"]`)
  await b.waitFor('!!document.querySelector(".invite-action.accept")', 5000)
  await b.click('.invite-action.accept')
  await a.waitForStage('activity', 5000)
  await b.waitForStage('activity', 5000)
}

async function answerUnison(page, value) {
  await page.fill('#unisonInput', value)
  try {
    await page.waitFor('document.querySelector("#unisonSubmit").disabled === false', 2000)
  } catch (error) {
    const diag = await page.evaluate(`(() => {
      const input = document.querySelector('#unisonInput');
      const submit = document.querySelector('#unisonSubmit');
      return {
        value: input.value, readOnly: input.readOnly, disabled: input.disabled,
        submitDisabled: submit.disabled, status: document.querySelector('#unisonStatus').textContent,
        pos: document.querySelector('#unisonPos').textContent,
        stage: document.body.dataset.stage, active: document.activeElement?.id,
      };
    })()`)
    console.error('ANSWER DEBUG', JSON.stringify(diag))
    console.error('BROWSER ERRORS', JSON.stringify([...page.errors, ...page.consoleErrors]))
    throw error
  }
  await page.click('#unisonSubmit')
}

try {
  await fresh(a, BASE)
  await fresh(b, ALT)
  await a.fill('#wordInput', '晚风')
  await a.click('#wordSubmit')
  await a.waitForStage('waiting')
  await b.fill('#wordInput', '月亮')
  await b.click('#wordSubmit')
  await a.waitForStage('chat', 30000)
  await b.waitForStage('chat', 30000)
  await sleep(400)

  await a.click('#inviteBtn')
  await a.waitFor('document.querySelector("#activityDialog").open === true')
  await sleep(250)
  const pickerNames = await a.evaluate('[...document.querySelectorAll(".activity-pick-copy strong")].map(el => el.textContent)')
  assert.deepEqual(pickerNames, ['一起听', '异口同声', '一起接一句'])
  await shot(a, '01-picker-three.png')
  await a.click('#activityDialog [data-close]')
  await a.waitFor('document.querySelector("#activityDialog").open === false')

  await invite('unison')
  assert.equal(await a.evaluate('document.querySelector("#unisonView").hidden'), false)
  assert.equal(await b.evaluate('document.querySelector("#unisonView").hidden'), false)
  await a.waitFor('document.querySelector("#unisonAnswering").hidden === false', 5000)

  const prompts = []
  const answers = [
    ['晴', '晴。'],
    ['一碗热汤', '一碗面'],
    ['刚好', '正好'],
    ['蓝色', '青色'],
    ['慢慢来', '慢慢走'],
  ]
  for (let round = 0; round < 5; round += 1) {
    await b.waitFor(`document.querySelector("#unisonPos").textContent.includes("第 ${round + 1} / 5 题") && document.querySelector("#unisonAnswering").hidden === false`, 5000)
    const prompt = await a.text('#unisonPrompt')
    prompts.push(prompt)
    assert.match(await a.text('#unisonPos'), new RegExp(`第 ${round + 1} / 5 题`))

    await answerUnison(a, answers[round][0])
    await b.waitFor('document.querySelector("#unisonStatus").textContent.includes("对方已经写好了")', 5000)
    assert.equal(await b.evaluate(`document.body.innerText.includes(${JSON.stringify(answers[round][0])})`), false, '翻开前对方的答案不能出现在页面里')
    if (round === 0) {
      await shot(a, '02-unison-waiting-a.png')
      await shot(b, '03-unison-other-answered-b.png')
    }

    await answerUnison(b, answers[round][1])
    await a.waitFor('document.querySelector("#unisonReveal").hidden === false', 5000)
    await b.waitFor('document.querySelector("#unisonReveal").hidden === false', 5000)
    assert.equal(await a.text('#unisonMineAnswer'), answers[round][0])
    assert.equal(await a.text('#unisonTheirAnswer'), answers[round][1])
    assert.equal(await b.text('#unisonMineAnswer'), answers[round][1])
    assert.equal(await b.text('#unisonTheirAnswer'), answers[round][0])
    if (round === 0) await shot(a, '04-unison-reveal-a.png')
    if (round === 1) await shot(b, '05-unison-reveal-b.png')

    await a.click('#unisonNext')
    if (round < 4) {
      await a.waitFor(`document.querySelector("#unisonPos").textContent.includes("第 ${round + 2} / 5 题")`, 5000)
      await a.waitFor('document.querySelector("#unisonAnswering").hidden === false', 5000)
    }
  }

  await a.waitForStage('chat', 5000)
  await b.waitForStage('chat', 5000)
  await sleep(500)
  await shot(a, '06-unison-result-a.png')
  const unisonResult = await a.evaluate(`(() => {
    const card = document.querySelector('.activity-result.result-unison')
    return {
      title: card?.querySelector('h3')?.textContent || '',
      detail: card?.querySelector('.activity-result-detail')?.textContent || '',
      count: card?.querySelectorAll('.unison-result-item').length || 0,
      same: card?.querySelectorAll('.unison-result-same').length || 0,
      text: card?.textContent || '',
    }
  })()`)
  assert.equal(unisonResult.title, '五道题，都翻开了。')
  assert.equal(unisonResult.count, 5)
  assert.equal(unisonResult.same, 1)
  assert.match(unisonResult.detail, /有一道/)
  for (const prompt of prompts) assert.ok(unisonResult.text.includes(prompt))
  assert.ok(unisonResult.text.includes('晴。'))
  assert.equal(JSON.stringify(unisonResult).includes('二重听'), false)
  assert.equal(await a.evaluate('document.body.innerText.includes("路灯把影子拉得很长。")'), false, '新一局的页面不能残留上一局的故事')

  // 下一件：一起接一句。
  await invite('relay')
  await a.waitFor('document.querySelector("#relayView").hidden === false', 5000)
  await b.waitFor('document.querySelector("#relayView").hidden === false', 5000)

  const story = [
    '路灯把影子拉得很长。',
    '他把伞递给了路边那只猫。',
    '猫看了看天，决定先不回家。',
    '于是他们一起等一场雨。',
    '雨没来，来了一辆旧巴士。',
    '车窗上写着：下一站，明天。',
  ]
  for (let turn = 0; turn < story.length; turn += 1) {
    const aTurn = await a.evaluate('!document.querySelector("#relayForm").hidden')
    const writer = aTurn ? a : b
    const reader = aTurn ? b : a
    await writer.waitFor('!document.querySelector("#relayForm").hidden', 5000)
    assert.match(await writer.text('#relayTurn'), /轮到你/)
    await writer.fill('#relayInput', story[turn])
    await writer.waitFor('document.querySelector("#relaySubmit").disabled === false', 2000)
    await writer.click('#relaySubmit')
    await reader.waitFor(`document.body.innerText.includes(${JSON.stringify(story[turn])})`, 5000)
    if (turn === 1) await shot(reader, '07-relay-story-b.png')
  }

  await a.waitForStage('chat', 5000)
  await b.waitForStage('chat', 5000)
  await sleep(500)
  await shot(a, '08-relay-result-a.png')
  const relayResult = await a.evaluate(`(() => {
    const card = document.querySelector('.activity-result.result-relay')
    return {
      title: card?.querySelector('h3')?.textContent || '',
      count: card?.querySelectorAll('.relay-result-line').length || 0,
      text: card?.textContent || '',
    }
  })()`)
  assert.equal(relayResult.count, 7)
  assert.equal(relayResult.title, '六句，接成了一个故事。')
  for (const line of story) assert.ok(relayResult.text.includes(line))
  assert.ok(relayResult.text.includes('开头'))

  // 收尾：离开房间，下一轮验收仍从空房间开始。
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
  console.log('TEXT ACTIVITIES E2E OK')
} finally {
  await a.close()
  await b.close()
}

const after = await (await fetch(`${BASE}/api/health`)).json()
console.log('HEALTH:', JSON.stringify(after))
assert.equal(after.rooms, 0)

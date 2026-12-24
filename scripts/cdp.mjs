/** 一个只够做验收用的 Chrome DevTools Protocol 小客户端 — 无第三方依赖。 */

import fs from 'node:fs'
import path from 'node:path'
import { spawn } from 'node:child_process'

const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms))
}

function messageText(data) {
  if (typeof data === 'string') return data
  if (data instanceof ArrayBuffer) return Buffer.from(data).toString('utf8')
  if (ArrayBuffer.isView(data)) return Buffer.from(data.buffer, data.byteOffset, data.byteLength).toString('utf8')
  return String(data)
}

export class CdpPage {
  constructor(ws, child) {
    this.ws = ws
    this.child = child
    this.nextId = 1
    this.pending = new Map()
    this.errors = []
    this.consoleErrors = []
    this.closeListeners = []
    this.port = null
    this.targetId = null

    ws.addEventListener('message', event => {
      let message
      try { message = JSON.parse(messageText(event.data)) } catch { return }
      if (message.id) {
        const pending = this.pending.get(message.id)
        if (!pending) return
        this.pending.delete(message.id)
        if (message.error) pending.reject(new Error(`${pending.method}: ${message.error.message}`))
        else pending.resolve(message.result)
        return
      }
      if (message.method === 'Runtime.exceptionThrown') {
        const details = message.params.exceptionDetails
        this.errors.push(details.exception?.description || details.text || 'Runtime exception')
      }
      if (message.method === 'Runtime.consoleAPICalled' && message.params.type === 'error') {
        const line = message.params.args
          .map(arg => arg.value ?? arg.description ?? '')
          .join(' ')
        this.consoleErrors.push(line)
      }
      if (message.method === 'Log.entryAdded' && message.params.entry.level === 'error') {
        this.consoleErrors.push(message.params.entry.text)
      }
    })
  }

  send(method, params = {}) {
    const id = this.nextId++
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject, method })
      try {
        this.ws.send(JSON.stringify({ id, method, params }))
      } catch (error) {
        this.pending.delete(id)
        reject(error)
      }
    })
  }

  async init() {
    await this.send('Page.enable')
    await this.send('Runtime.enable')
    await this.send('Log.enable')
    await this.send('Emulation.setDeviceMetricsOverride', {
      width: 390, height: 844, deviceScaleFactor: 2, mobile: true,
      screenWidth: 390, screenHeight: 844,
    })
    await this.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 })
  }

  async setDesktop() {
    await this.send('Emulation.setDeviceMetricsOverride', {
      width: 1280, height: 900, deviceScaleFactor: 1, mobile: false,
      screenWidth: 1280, screenHeight: 900,
    })
  }

  async setMobile() {
    await this.send('Emulation.setDeviceMetricsOverride', {
      width: 390, height: 844, deviceScaleFactor: 2, mobile: true,
      screenWidth: 390, screenHeight: 844,
    })
  }

  async evaluate(expression) {
    const result = await this.send('Runtime.evaluate', {
      expression, awaitPromise: true, returnByValue: true, userGesture: true,
    })
    if (result.exceptionDetails) {
      throw new Error(`evaluate 出错：${result.exceptionDetails.exception?.description || result.exceptionDetails.text}\n${expression}`)
    }
    return result.result.value
  }

  async waitFor(expression, timeoutMs = 8000, label = expression) {
    const started = Date.now()
    let lastError
    while (Date.now() - started < timeoutMs) {
      try {
        if (await this.evaluate(expression)) return
      } catch (error) {
        lastError = error
      }
      await sleep(100)
    }
    throw new Error(`等待超时（${label}）${lastError ? `：${lastError.message}` : ''}`)
  }

  async waitForStage(stage, timeoutMs = 15000) {
    await this.waitFor(`document.body.dataset.stage === ${JSON.stringify(stage)}`, timeoutMs, `stage=${stage}`)
    await sleep(600)
  }

  async goto(url) {
    await this.send('Page.navigate', { url })
    await this.waitFor('document.readyState === "complete"', 10000, 'readyState')
    await this.waitFor('document.body.dataset.stage && document.body.dataset.stage !== "loading"', 15000, 'app ready')
    await sleep(400)
  }

  async click(selector) {
    const ok = await this.evaluate(`(() => {
      const el = document.querySelector(${JSON.stringify(selector)});
      if (!el) return false;
      el.click();
      return true;
    })()`)
    if (!ok) throw new Error(`找不到可点的元素：${selector}`)
    await sleep(150)
  }

  async fill(selector, text) {
    const ok = await this.evaluate(`(() => {
      const el = document.querySelector(${JSON.stringify(selector)});
      if (!el) return false;
      el.focus();
      el.value = '';
      el.dispatchEvent(new Event('input', { bubbles: true }));
      return true;
    })()`)
    if (!ok) throw new Error(`找不到输入框：${selector}`)
    await this.send('Input.insertText', { text })
    await sleep(100)
  }

  async text(selector) {
    return await this.evaluate(`document.querySelector(${JSON.stringify(selector)})?.textContent ?? ''`)
  }

  async screenshot(file) {
    const shot = await this.send('Page.captureScreenshot', { format: 'png', fromSurface: true })
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, Buffer.from(shot.data, 'base64'))
    return file
  }

  async pressEnter(selector) {
    await this.evaluate(`document.querySelector(${JSON.stringify(selector)}).focus()`)
    await this.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 })
    await this.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 })
    await sleep(150)
  }

  async close() {
    try { this.ws.close() } catch { /* 忽略 */ }
    try { this.child?.kill('SIGTERM') } catch { /* 忽略 */ }
    if (this.port && this.targetId) {
      try { await fetch(`http://127.0.0.1:${this.port}/json/close/${this.targetId}`) } catch { /* 忽略 */ }
    }
    await sleep(150)
  }
}

/**
 * 复用已经开着远程调试端口的 Chrome（在受限沙箱里，headless Chrome 自己的
 * GPU / network sandbox 起不来，所以验收脚本使用用户会话里的这个 Chrome）。
 */
export async function connectNewPage(port) {
  const target = await (await fetch(`http://127.0.0.1:${port}/json/new?about:blank`, { method: 'PUT' })).json()
  const ws = new WebSocket(target.webSocketDebuggerUrl)
  await new Promise((resolve, reject) => {
    ws.addEventListener('open', resolve, { once: true })
    ws.addEventListener('error', reject, { once: true })
  })
  const page = new CdpPage(ws, null)
  page.port = port
  page.targetId = target.id
  await page.init()
  return page
}

export async function launchChrome({ port, profileDir, width = 390, height = 844 }) {
  fs.rmSync(profileDir, { recursive: true, force: true })
  fs.mkdirSync(profileDir, { recursive: true })
  const child = spawn(CHROME, [
    '--headless=new',
    `--remote-debugging-port=${port}`,
    '--remote-allow-origins=*',
    `--user-data-dir=${profileDir}`,
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-gpu',
    '--hide-scrollbars',
    `--window-size=${width},${height}`,
    'about:blank',
  ], { stdio: 'ignore' })

  let version
  const started = Date.now()
  while (Date.now() - started < 15000) {
    try {
      const response = await fetch(`http://127.0.0.1:${port}/json/version`)
      if (response.ok) { version = await response.json(); break }
    } catch { /* Chrome 还没起来 */ }
    await sleep(120)
  }
  if (!version) {
    child.kill('SIGTERM')
    throw new Error(`Chrome 没有在端口 ${port} 起来`)
  }

  let targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()
  let target = targets.find(item => item.type === 'page')
  if (!target) {
    target = await (await fetch(`http://127.0.0.1:${port}/json/new?about:blank`, { method: 'PUT' })).json()
  }
  const ws = new WebSocket(target.webSocketDebuggerUrl)
  await new Promise((resolve, reject) => {
    ws.addEventListener('open', resolve, { once: true })
    ws.addEventListener('error', reject, { once: true })
  })
  const page = new CdpPage(ws, child)
  page.port = port
  page.targetId = target.id
  await page.init()
  return page
}

export { sleep }

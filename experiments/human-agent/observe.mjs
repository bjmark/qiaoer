/**
 * 实验专用：把每一条 postMessage 顺手记到一份 JSONL 里。
 *
 * 平时不会调用。只有 server.js 看到 QIAOER_LAB_EVENTS 时才装上这个钩子。
 * 原因：如果一个人发完最后一句就立刻点了“结束”，房间会在 60ms 的落盘防抖
 * 之前就被删掉，仿真访客的 transcript 可能漏掉那句。这里留一份现场记录。
 */

import fs from 'node:fs'
import path from 'node:path'

export function installRoomObserver(qiaoer, file) {
  const target = path.resolve(file)
  fs.mkdirSync(path.dirname(target), { recursive: true, mode: 0o700 })
  fs.writeFileSync(target, '', { mode: 0o600 })

  const original = qiaoer.postMessage.bind(qiaoer)
  qiaoer.postMessage = function observedPostMessage(sid, roomId, raw) {
    const snapshot = original(sid, roomId, raw)
    try {
      const message = snapshot?.room?.messages?.at(-1)
      if (message) {
        fs.appendFileSync(target, `${JSON.stringify({
          type: 'message',
          at: Date.now(),
          roomId,
          sid,
          message: { id: message.id, text: message.text, at: message.at },
        })}\n`)
      }
    } catch (error) {
      qiaoer.log?.(`实验观察日志写不进去：${error.message}`)
    }
    return snapshot
  }

  return () => { qiaoer.postMessage = original }
}

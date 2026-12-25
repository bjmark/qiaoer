/**
 * 实验访客的“嘴”：借巧儿同一套 DeepSeek 凭据，走同一个兼容接口。
 *
 * 这层只负责把 system + prompt 送进去，把文字拿出来；人设和节奏不在这里。
 * 凭据只在内存里用，不打印、不写盘。
 */

import { DeepSeekMatcher, AiError, extractModelText } from '../../src/ai.js'

const DEFAULT_MAX_TOKENS = 700

export class PersonaChatModel {
  constructor({ matcher = new DeepSeekMatcher(), timeoutMs = 60000, maxAttempts = 2 } = {}) {
    this.matcher = matcher
    this.timeoutMs = timeoutMs
    this.maxAttempts = maxAttempts
  }

  isConfigured() {
    return this.matcher.isConfigured()
  }

  async complete({ system, prompt }) {
    const credential = this.matcher.credential()
    if (!credential) throw new AiError('没有可用的 DeepSeek 凭据', { code: 'no_credentials' })

    let lastError
    for (let attempt = 1; attempt <= this.maxAttempts; attempt += 1) {
      try {
        let response
        try {
          response = await fetch(this.matcher.endpoint, {
            method: 'POST',
            redirect: 'error',
            signal: AbortSignal.timeout(this.timeoutMs),
            headers: {
              'content-type': 'application/json',
              accept: 'application/json',
              'anthropic-version': '2023-06-01',
              ...credential.headers,
            },
            body: JSON.stringify({
              model: this.matcher.model,
              max_tokens: DEFAULT_MAX_TOKENS,
              temperature: 0.95,
              thinking: { type: 'disabled' },
              system,
              messages: [{ role: 'user', content: prompt }],
            }),
          })
        } catch (error) {
          throw new AiError(`连不上模型：${error.message}`, { code: 'network' })
        }

        if (!response.ok) {
          let snippet = ''
          try { snippet = (await response.text()).replace(/\s+/g, ' ').slice(0, 160) } catch { /* 忽略 */ }
          throw new AiError(`模型返回 ${response.status}${snippet ? `：${snippet}` : ''}`, {
            code: 'http',
            status: response.status,
          })
        }
        let data
        try { data = await response.json() } catch { throw new AiError('模型返回读不懂', { code: 'bad_response' }) }
        const text = extractModelText(data)
        if (!text.trim()) throw new AiError('模型没有说话', { code: 'empty' })
        return text
      } catch (error) {
        lastError = error
        if (error instanceof AiError && error.code === 'no_credentials') throw error
        if (attempt < this.maxAttempts) await new Promise(resolve => setTimeout(resolve, 500 * attempt))
      }
    }
    throw lastError ?? new AiError('模型没有回应', { code: 'unknown' })
  }
}

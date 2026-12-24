/**
 * 一起听：各听十段，每段最长三十秒。
 *
 * 音乐从 iTunes 的三十秒试听里抽。这里只保存这一局的状态；
 * 什么时候问什么时候答、两边看见什么，都由上面的活动约定管。
 */

import fs from 'node:fs'
import { ActivityError } from './registry.js'

const POOL_FILE = new URL('./duet-pool.json', import.meta.url)
const CHOICES = new Set(['like', 'dislike', 'meh'])

export const DUET_DEFAULTS = {
  countdownMs: 5_000,
  clipMs: 30_000,
  choicesMs: 10_000,
  leadMs: 800,
  skipMs: 1_500,
  advanceMs: 900,
  maxMs: 15 * 60_000,
  inviteMs: 60_000,
}

function shuffle(list, random) {
  for (let i = list.length - 1; i > 0; i -= 1) {
    const j = Math.floor(random() * (i + 1))
    ;[list[i], list[j]] = [list[j], list[i]]
  }
  return list
}

function loadPool() {
  try {
    const parsed = JSON.parse(fs.readFileSync(POOL_FILE, 'utf8'))
    if (Array.isArray(parsed) && parsed.length >= 4) return parsed
  } catch {
    // 下面统一用同一句人话报出去
  }
  throw new ActivityError('activity_unavailable', '一起听的曲库还没铺好，等一会儿再邀。', 503)
}

function cleanClip(track) {
  return {
    id: String(track.id || ''),
    title: String(track.title || 'Untitled'),
    artist: String(track.artist || ''),
    url: String(track.url || ''),
    kind: String(track.kind || ''),
  }
}

/** 避开最近放过的；同一艺人、同一来源各最多两首。曲库不够时逐步放宽。 */
function sampleClips(pool, count, recent, random) {
  const recentSet = new Set(recent)
  const fresh = pool.filter(track => !recentSet.has(track.id))
  const source = fresh.length >= count ? fresh : pool
  const list = shuffle([...source], random)
  const picked = []
  const byArtist = new Map()
  const bySource = new Map()

  const take = (track, strict) => {
    if (picked.length >= count || picked.includes(track)) return false
    const artist = String(track.artist || '').toLowerCase()
    const src = String(track.src || '')
    if (strict) {
      if ((byArtist.get(artist) || 0) >= 2) return false
      if ((bySource.get(src) || 0) >= 2) return false
    }
    picked.push(track)
    byArtist.set(artist, (byArtist.get(artist) || 0) + 1)
    bySource.set(src, (bySource.get(src) || 0) + 1)
    return true
  }

  // 每局尽量带上两首手工挑的，保住“一听就想表态”的底色。
  for (const track of list) {
    if (picked.filter(item => item.kind === 'curated').length >= 2) break
    if (track.kind === 'curated') take(track, true)
  }
  for (const track of list) {
    if (picked.length >= count) break
    take(track, true)
  }
  for (const track of list) {
    if (picked.length >= count) break
    take(track, false)
  }

  for (const track of picked) {
    const at = recent.indexOf(track.id)
    if (at >= 0) recent.splice(at, 1)
    recent.push(track.id)
  }
  while (recent.length > 60) recent.shift()
  return shuffle(picked, random)
}

function bothAnswered(state) {
  return state.answers[0] !== null && state.answers[1] !== null
}

function bothDisliked(state) {
  return state.answers[0] === 'dislike' && state.answers[1] === 'dislike'
}

function startClip(state, index, now, timing) {
  state.phase = 'playing'
  state.index = index
  state.answers = [null, null]
  state.clipStartAt = now + timing.leadMs
  state.choicesAt = state.clipStartAt + timing.choicesMs
  state.clipEndsAt = state.clipStartAt + timing.clipMs
  state.skipEndsAt = 0
  state.advanceEndsAt = 0
}

function finishClipAndNext(state, now, timing) {
  state.history.push({ a: state.answers[0], b: state.answers[1] })
  if (state.history.length >= state.clips.length) {
    state.phase = 'finished'
    state.finishedAt = now
    return true
  }
  startClip(state, state.index + 1, now, timing)
  return false
}

/**
 * 时间是一根轴：进入一个阶段时写下它的截止时间，
 * advance() 只看现在跨过了哪道线。这样可以少一堆 setTimeout，重连与重启也更容易。
 */
function advance(state, now, timing) {
  let changed = false

  // 一次跨过几道线（例如服务端刚醒）时，也要把该走的路都走完。
  for (let guard = 0; guard < 300; guard += 1) {
    if (state.phase === 'countdown') {
      if (now < state.countdownEndsAt) break
      changed = true
      startClip(state, 0, now, timing)
      continue
    }

    if (state.phase === 'playing') {
      if (now < state.clipEndsAt) break
      changed = true
      if (bothDisliked(state)) {
        state.phase = 'skipping'
        state.skipEndsAt = now + timing.skipMs
        continue
      }
      if (bothAnswered(state)) {
        state.phase = 'advance'
        state.advanceEndsAt = now + timing.advanceMs
        continue
      }
      state.phase = 'waiting'
      continue
    }

    if (state.phase === 'waiting') break

    if (state.phase === 'skipping') {
      if (now < state.skipEndsAt) break
      changed = true
      if (finishClipAndNext(state, now, timing)) return { changed, finished: true }
      continue
    }

    if (state.phase === 'advance') {
      if (now < state.advanceEndsAt) break
      changed = true
      if (finishClipAndNext(state, now, timing)) return { changed, finished: true }
      continue
    }

    break
  }

  return { changed, finished: state.phase === 'finished' }
}

function clipLeft(state, now) {
  if (state.phase === 'playing') return Math.max(0, state.clipEndsAt - now)
  if (state.phase === 'waiting') return 0
  return null
}

export function createDuetActivity(options = {}) {
  const timing = { ...DUET_DEFAULTS, ...options }
  const random = typeof options.random === 'function' ? options.random : Math.random
  const pool = options.pool ?? loadPool()
  const recent = []

  const definition = {
    id: 'duet',
    name: '一起听',
    mark: '听',
    blurb: '各听十段，每段最长三十秒。',
    detail: '听到第十秒，可以告诉对方喜欢、不喜欢，或没感觉。对方马上看见。',
    durationHint: '大约五分钟',
    stopLabel: '先不听了',
    inviteMs: timing.inviteMs,
    maxMs: timing.maxMs,
    timing,

    create({ now }) {
      const clips = sampleClips(pool, 10, recent, random).map(cleanClip)
      if (clips.length < 4) {
        throw new ActivityError('activity_unavailable', '一起听暂时没有足够的歌，等一会儿再邀。', 503)
      }
      return {
        phase: 'countdown',
        index: 0,
        clips,
        answers: [null, null],
        history: [],
        countdownEndsAt: now + timing.countdownMs,
        clipStartAt: 0,
        choicesAt: 0,
        clipEndsAt: 0,
        skipEndsAt: 0,
        advanceEndsAt: 0,
      }
    },

    advance(state, { now }) {
      return advance(state, now, timing)
    },

    act(state, { now, index, action, value }) {
      if (action !== 'answer') {
        throw new ActivityError('unknown_action', '一起听不认识这个动作。', 400)
      }
      if (!CHOICES.has(value)) {
        throw new ActivityError('bad_choice', '在喜欢、不喜欢、没感觉里选一个。', 400)
      }
      if (state.phase !== 'playing' && state.phase !== 'waiting') {
        throw new ActivityError('not_now', '这一刻还不能选。', 409)
      }
      if (state.phase === 'playing' && now < state.choicesAt) {
        throw new ActivityError('choices_not_open', '先听完这十秒，到时候就能选了。', 409)
      }
      if (state.answers[index] !== null) {
        if (state.answers[index] === value) return { changed: false }
        throw new ActivityError('already_answered', '这一段已经选过了，不能改。', 409)
      }

      state.answers[index] = value

      if (bothDisliked(state)) {
        state.phase = 'skipping'
        state.skipEndsAt = now + timing.skipMs
        return { changed: true }
      }

      if (bothAnswered(state) && (state.phase === 'waiting' || now >= state.clipEndsAt)) {
        state.phase = 'advance'
        state.advanceEndsAt = now + timing.advanceMs
      }
      return { changed: true }
    },

    view(state, { now, index, participants }) {
      const clip = state.phase === 'countdown' ? null : state.clips[state.index]
      const waiting = state.phase === 'waiting'
      const playing = state.phase === 'playing'
      const clipElapsedMs = playing
        ? Math.max(0, Math.min(timing.clipMs, now - state.clipStartAt))
        : waiting ? timing.clipMs : 0

      return {
        phase: state.phase,
        index: state.index,
        total: state.clips.length,
        clips: state.clips.map(track => ({ title: track.title, artist: track.artist, url: track.url })),
        clip: clip ? { title: clip.title, artist: clip.artist, url: clip.url } : null,
        myChoice: state.answers[index],
        theirChoice: state.answers[index === 0 ? 1 : 0],
        choicesOpen: (playing && now >= state.choicesAt) || waiting,
        countdownInMs: state.phase === 'countdown' ? Math.max(0, state.countdownEndsAt - now) : 0,
        startsInMs: playing ? Math.max(0, state.clipStartAt - now) : 0,
        clipElapsedMs,
        choicesInMs: playing ? Math.max(0, state.choicesAt - now) : 0,
        clipLeftMs: clipLeft(state, now) ?? 0,
        skipInMs: state.phase === 'skipping' ? Math.max(0, state.skipEndsAt - now) : 0,
        advanceInMs: state.phase === 'advance' ? Math.max(0, state.advanceEndsAt - now) : 0,
      }
    },

    result(state, { index, reason, endedBy }) {
      if (reason === 'stopped') {
        return {
          tone: 'stopped',
          title: '一起听先停在这里。',
          detail: index === endedBy
            ? '是你在中途按了停。你们还在同一间屋里，可以接着聊。'
            : '对方中途按了停。你们还在同一间屋里，可以接着聊。',
          items: [],
        }
      }
      if (reason === 'timeout') {
        return {
          tone: 'stopped',
          title: '一起听先停在这里。',
          detail: '这次听得久了些，巧儿先把它合上。你们还在同一间屋里，可以接着聊。',
          items: [],
        }
      }

      const shared = []
      state.history.forEach((entry, at) => {
        if (entry && entry.a === 'like' && entry.b === 'like') {
          const track = state.clips[at]
          if (track) shared.push({ title: track.title, artist: track.artist })
        }
      })
      return {
        tone: 'complete',
        title: '十段听完了。',
        detail: shared.length
          ? '下面这些，你们都说喜欢。'
          : '没有哪一段是你们都说喜欢的，也一起听完了。',
        items: shared,
      }
    },
  }

  return definition
}

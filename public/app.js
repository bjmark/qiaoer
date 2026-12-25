/* 巧儿的浏览器这边：没有框架，只有一个小状态机。 */

const $ = id => document.getElementById(id)
// index.html 上由服务端写的这一版前端指纹；/api/state 里的 build 和它不一致，
// 说明浏览器里开着的还是旧页面（部署前载入的），得刷新一趟。
const BOOT_BUILD = document.documentElement.dataset.build || ''

const MAX_WORD = 80
const MAX_MESSAGE = 500

const els = {
  stageLoading: $('stage-loading'),
  stageIdle: $('stage-idle'),
  stageWaiting: $('stage-waiting'),
  stageRoom: $('stage-room'),
  stageActivity: $('stage-activity'),
  stageEnded: $('stage-ended'),
  loadingMsg: $('loadingMsg'),
  offline: $('offline'),

  howBtn: $('howBtn'),
  howDialog: $('howDialog'),

  poolText: $('poolText'),
  wordForm: $('wordForm'),
  wordInput: $('wordInput'),
  wordCount: $('wordCount'),
  wordSubmit: $('wordSubmit'),
  wordError: $('wordError'),

  waitWord: $('waitWord'),
  waitCount: $('waitCount'),
  waitTime: $('waitTime'),
  waitHint: $('waitHint'),
  aiNote: $('aiNote'),
  shareBtn: $('shareBtn'),
  cancelBtn: $('cancelBtn'),

  appointmentAdd: $('appointmentAdd'),
  appointmentScroll: $('appointmentScroll'),
  appointmentEmpty: $('appointmentEmpty'),
  appointmentList: $('appointmentList'),
  appointmentDialog: $('appointmentDialog'),
  appointmentDays: $('appointmentDays'),
  appointmentHours: $('appointmentHours'),
  appointmentMinutes: $('appointmentMinutes'),
  appointmentPreview: $('appointmentPreview'),
  appointmentConfirm: $('appointmentConfirm'),

  roomScroll: $('roomScroll'),
  roomYourWord: $('roomYourWord'),
  roomTheirWord: $('roomTheirWord'),
  roomTimer: $('roomTimer'),
  roomTime: $('roomTime'),
  roomMenuBtn: $('roomMenuBtn'),
  timerBar: $('timerBar'),
  pairMine: $('pairMine'),
  pairTheirs: $('pairTheirs'),
  roomReason: $('roomReason'),
  verdicts: $('verdicts'),
  chatMessages: $('chatMessages'),
  chatEmpty: $('chatEmpty'),
  newMsgBtnWrap: $('newMsgBtnWrap'),
  newMsgBtn: $('newMsgBtn'),
  messageForm: $('messageForm'),
  messageInput: $('messageInput'),
  inviteBtn: $('inviteBtn'),
  sendBtn: $('sendBtn'),

  activityScroll: $('activityScroll'),
  activityMark: $('activityMark'),
  activityName: $('activityName'),
  activityWords: $('activityWords'),
  activityMenuBtn: $('activityMenuBtn'),
  duetView: $('duetView'),
  duetCountdown: $('duetCountdown'),
  duetCount: $('duetCount'),
  duetListen: $('duetListen'),
  duetDots: $('duetDots'),
  duetDisc: $('duetDisc'),
  duetPos: $('duetPos'),
  duetTrack: $('duetTrack'),
  duetArtist: $('duetArtist'),
  duetHint: $('duetHint'),
  duetMineChoice: $('duetMineChoice'),
  duetTheirChoice: $('duetTheirChoice'),
  duetChoices: $('duetChoices'),
  duetAudioUnblock: $('duetAudioUnblock'),
  duetCredit: $('duetCredit'),
  activityStopBtn: $('activityStopBtn'),

  unisonView: $('unisonView'),
  unisonPos: $('unisonPos'),
  unisonClock: $('unisonClock'),
  unisonDots: $('unisonDots'),
  unisonPrompt: $('unisonPrompt'),
  unisonAnswering: $('unisonAnswering'),
  unisonForm: $('unisonForm'),
  unisonInput: $('unisonInput'),
  unisonCount: $('unisonCount'),
  unisonSubmit: $('unisonSubmit'),
  unisonStatus: $('unisonStatus'),
  unisonReveal: $('unisonReveal'),
  unisonMineAnswer: $('unisonMineAnswer'),
  unisonTheirAnswer: $('unisonTheirAnswer'),
  unisonVerdict: $('unisonVerdict'),
  unisonNext: $('unisonNext'),

  relayView: $('relayView'),
  relayProgress: $('relayProgress'),
  relayStory: $('relayStory'),
  relayTurn: $('relayTurn'),
  relayForm: $('relayForm'),
  relayInput: $('relayInput'),
  relayCount: $('relayCount'),
  relaySubmit: $('relaySubmit'),
  relayHint: $('relayHint'),

  activityUnknown: $('activityUnknown'),
  activityReloadBtn: $('activityReloadBtn'),

  endedTitle: $('endedTitle'),
  endedLede: $('endedLede'),
  endedMine: $('endedMine'),
  endedTheirs: $('endedTheirs'),
  endedReason: $('endedReason'),
  endedMeta: $('endedMeta'),
  againBtn: $('againBtn'),

  roomMenuDialog: $('roomMenuDialog'),
  leaveBtn: $('leaveBtn'),
  reportBtn: $('reportBtn'),

  activityDialog: $('activityDialog'),
  activityList: $('activityList'),

  confirmDialog: $('confirmDialog'),
  confirmTitle: $('confirmTitle'),
  confirmBody: $('confirmBody'),
  confirmOk: $('confirmOk'),
  confirmCancel: $('confirmCancel'),

  toast: $('toast'),
}

const stages = {
  loading: els.stageLoading,
  idle: els.stageIdle,
  waiting: els.stageWaiting,
  chat: els.stageRoom,
  activity: els.stageActivity,
  ended: els.stageEnded,
}

// ───────────────────────── 身份 & 请求 ─────────────────────────

const SID_KEY = 'qiaoer.sid.v1'

function readStoredSid() {
  try { return localStorage.getItem(SID_KEY) } catch { return null }
}

function writeStoredSid(value) {
  try { localStorage.setItem(SID_KEY, value) } catch { /* 隐身模式也可能只是每页有效 */ }
}

function makeSid() {
  const bytes = new Uint8Array(16)
  crypto.getRandomValues(bytes)
  return Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('')
}

let sid = readStoredSid()
if (!/^[A-Za-z0-9_-]{16,64}$/.test(sid || '')) {
  sid = makeSid()
  writeStoredSid(sid)
}

class ApiError extends Error {
  constructor(status, code, message) {
    super(message)
    this.status = status
    this.code = code
  }
}

async function api(path, options = {}) {
  const { method = 'GET', body } = options
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 20000)
  const headers = { accept: 'application/json', 'x-qiao-id': sid }
  if (body !== undefined) headers['content-type'] = 'application/json'
  let response
  try {
    response = await fetch(path, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: controller.signal,
      cache: 'no-store',
    })
  } catch {
    throw new ApiError(0, 'network', '一时连不上巧儿，再试一次。')
  } finally {
    clearTimeout(timer)
  }
  let data = null
  try { data = await response.json() } catch { /* 非 JSON 的错误页面 */ }
  if (!response.ok) {
    throw new ApiError(response.status, data?.error || 'server_error', data?.message || '巧儿没接住这句话，再试一次。')
  }
  return data
}

// ───────────────────────── 小工具 ─────────────────────────

function lengthOf(text) {
  return [...String(text)].length
}

function wordSize(text) {
  const n = lengthOf(text)
  if (n <= 8) return 'xl'
  if (n <= 18) return 'lg'
  if (n <= 40) return 'md'
  return 'sm'
}

function setWord(el, text) {
  el.textContent = text
  el.dataset.size = wordSize(text)
}

function clockOf(ms) {
  const total = Math.max(0, Math.ceil(ms / 1000))
  const minutes = Math.floor(total / 60)
  const seconds = total % 60
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`
}

function messageClock(at) {
  const date = new Date(at)
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`
}

function durationOf(ms) {
  const seconds = Math.max(0, Math.round(ms / 1000))
  if (seconds < 60) return `${seconds} 秒`
  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) return `${minutes} 分钟`
  return `${Math.floor(minutes / 60)} 小时 ${minutes % 60} 分钟`
}

function autoGrow(el, maxHeight) {
  el.style.height = 'auto'
  const next = Math.min(el.scrollHeight, maxHeight)
  el.style.height = `${Math.max(next, 1)}px`
  el.style.overflowY = el.scrollHeight > maxHeight ? 'auto' : 'hidden'
}

function growWord() { autoGrow(els.wordInput, 176) }
function growMessage() { autoGrow(els.messageInput, 132) }

let toastTimer = null
function showToast(text) {
  els.toast.textContent = text
  els.toast.classList.add('show')
  clearTimeout(toastTimer)
  toastTimer = setTimeout(() => els.toast.classList.remove('show'), 2600)
}

function hideToast() {
  clearTimeout(toastTimer)
  els.toast.classList.remove('show')
}

function closeDialog(dialog) {
  if (dialog?.open) dialog.close()
}

function makeEl(tag, className = '', text = null) {
  const element = document.createElement(tag)
  if (className) element.className = className
  if (text !== null) element.textContent = text
  return element
}

// ───────────────────────── 一起听的声音 ─────────────────────────

let duetAudio = null
let duetWarmAudio = null
let duetSilentUrl = ''
let duetAudioUnlocked = false
let duetClipKey = ''
let duetPlayTimer = 0
let duetAudioBlocked = false
let duetLastErrorUrl = ''

function ensureDuetAudio() {
  if (!duetAudio) {
    duetAudio = new Audio()
    duetAudio.preload = 'auto'
    duetAudio.addEventListener('error', () => {
      const src = duetAudio.getAttribute('src')
      if (!src || duetLastErrorUrl === src) return
      duetLastErrorUrl = src
      if (screen === 'activity' && state?.room?.activity) showToast('这一段的声音没取到，等一等下一段。')
    })
  }
  return duetAudio
}

function duetSilent() {
  if (duetSilentUrl) return duetSilentUrl
  const rate = 8000
  const length = 80
  const buffer = new ArrayBuffer(44 + length)
  const view = new DataView(buffer)
  const write = (offset, text) => {
    for (let i = 0; i < text.length; i += 1) view.setUint8(offset + i, text.charCodeAt(i))
  }
  write(0, 'RIFF')
  view.setUint32(4, 36 + length, true)
  write(8, 'WAVE')
  write(12, 'fmt ')
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true)
  view.setUint16(22, 1, true)
  view.setUint32(24, rate, true)
  view.setUint32(28, rate, true)
  view.setUint16(32, 1, true)
  view.setUint16(34, 8, true)
  write(36, 'data')
  view.setUint32(40, length, true)
  for (let i = 0; i < length; i += 1) view.setUint8(44 + i, 128)
  duetSilentUrl = URL.createObjectURL(new Blob([buffer], { type: 'audio/wav' }))
  return duetSilentUrl
}

/** 浏览器要先在用户的一下手势里出过声，之后才肯自动放第一段。 */
function unlockDuetAudio() {
  if (duetAudioUnlocked) return
  duetAudioUnlocked = true
  try {
    const helper = new Audio(duetSilent())
    const played = helper.play()
    if (played?.then) played.then(() => helper.pause()).catch(() => {})
  } catch { /* 拦住了也没关系，界面会给出“点这里继续听” */ }
}

function useDuetSource(url) {
  const audio = ensureDuetAudio()
  if (audio.getAttribute('src') === url) return
  try { audio.pause() } catch { /* 空音频不用暂停 */ }
  audio.src = url
  try { audio.load() } catch { /* 有些浏览器不急着取 */ }
}

function warmDuetTrack(track) {
  if (!track?.url) return
  if (!duetWarmAudio) {
    duetWarmAudio = new Audio()
    duetWarmAudio.preload = 'auto'
  }
  if (duetWarmAudio.getAttribute('src') !== track.url) duetWarmAudio.src = track.url
}

function haltDuetAudio() {
  clearTimeout(duetPlayTimer)
  duetPlayTimer = 0
  if (duetAudio) {
    try { duetAudio.pause() } catch { /* 还没出声 */ }
  }
  els.duetDisc.classList.remove('is-playing')
}

function markDuetAudioBlocked() {
  duetAudioBlocked = true
  els.duetAudioUnblock.hidden = false
  els.duetDisc.classList.remove('is-playing')
}

function stopDuetAudio() {
  haltDuetAudio()
  duetClipKey = ''
  duetAudioBlocked = false
  els.duetAudioUnblock.hidden = true
  if (duetAudio) {
    try { duetAudio.currentTime = 0 } catch { /* 还没有可定位的音频 */ }
  }
  if (duetWarmAudio) {
    try {
      duetWarmAudio.pause()
      duetWarmAudio.removeAttribute('src')
      duetWarmAudio.load()
    } catch { /* 下一段会重新热起来 */ }
  }
}

function playDuetClip(view) {
  const track = view.clips?.[view.index]
  if (!track?.url) return
  const audio = ensureDuetAudio()
  clearTimeout(duetPlayTimer)
  duetPlayTimer = 0
  useDuetSource(track.url)
  audio.volume = 1
  duetAudioBlocked = false
  els.duetAudioUnblock.hidden = true

  const key = duetClipKey
  const wait = Math.max(0, Number(view.startsInMs) || 0)
  const elapsed = Math.max(0, Number(view.clipElapsedMs) || 0)

  const attempt = () => {
    if (key !== duetClipKey || screen !== 'activity') return
    const seek = wait > 20 ? 0 : elapsed / 1000
    const begin = () => {
      if (key !== duetClipKey) return
      try { if (seek > 0.05) audio.currentTime = seek } catch { /* 迟一点就从头听 */ }
      let played
      try { played = audio.play() } catch { markDuetAudioBlocked(); return }
      if (played?.catch) {
        played.catch(() => {
          if (key === duetClipKey && screen === 'activity') markDuetAudioBlocked()
        })
      }
    }
    if (audio.readyState >= 1 || seek === 0) begin()
    else audio.addEventListener('loadedmetadata', begin, { once: true })
  }

  if (wait > 20) duetPlayTimer = setTimeout(attempt, wait)
  else attempt()

  const next = view.clips?.[view.index + 1]
  if (next) warmDuetTrack(next)
}

/** 跟着房间里的活动快照走：换段才换歌，同一段不反复重播。 */
function syncDuetAudio(view) {
  if (screen !== 'activity' || !view) {
    stopDuetAudio()
    return
  }

  if (view.phase === 'countdown') {
    const key = `preload:${view.id}`
    if (duetClipKey !== key) {
      stopDuetAudio()
      duetClipKey = key
      const first = view.clips?.[0]
      if (first?.url) {
        useDuetSource(first.url)
        try { ensureDuetAudio().currentTime = 0 } catch { /* 还没准备好 */ }
      }
      if (view.clips?.[1]) warmDuetTrack(view.clips[1])
    }
    els.duetDisc.classList.remove('is-playing')
    return
  }

  if (view.phase === 'playing') {
    const key = `${view.id}:${view.index}`
    if (duetClipKey !== key) {
      haltDuetAudio()
      duetClipKey = key
      playDuetClip(view)
    }
    if (!duetAudioBlocked) els.duetDisc.classList.add('is-playing')
    return
  }

  // 等选、跳过、换下一段：声音先收住。等下一段开始，再按新的快照播。
  if (duetClipKey) {
    haltDuetAudio()
    duetClipKey = ''
  }
  duetAudioBlocked = false
  els.duetAudioUnblock.hidden = true
  els.duetDisc.classList.remove('is-playing')
}

// ───────────────────────── 状态 ─────────────────────────

let state = null
let screen = 'loading'
let stateVersion = 0
let pollBusy = false
let pollTimer = null
let deadlineWait = 0
let deadlineRoom = 0
let dismissedEndingAt = null
let lastChatSig = ''
let lastRoomId = null
let pendingMessage = false
let submittingWord = false
let wordComposing = false
let messageComposing = false
let hasConnected = false
let confirmAction = null
let activityClock = null
let lastActivityRenderedId = null
let activityListSig = ''
let inviteBusy = false
let activityBusy = false
let lastUnisonRoundKey = ''
let lastRelayLineCount = -1

let appointmentBusy = false
let appointmentDeadlines = new Map()
let appointmentDraftAt = 0
let appointmentSlots = []
let appointmentNotedAt = 0

function pollDelay() {
  if (screen === 'waiting') return 800
  if (screen === 'activity') return 600
  if (screen === 'chat') return 900
  if (screen === 'idle') return 2400
  if (screen === 'ended') return 2400
  return 1200
}

function schedulePoll(delay = pollDelay()) {
  clearTimeout(pollTimer)
  pollTimer = setTimeout(pollNow, delay)
}

function setOnline(ok) {
  if (ok) {
    hasConnected = true
    els.offline.hidden = true
    return
  }
  els.offline.hidden = false
  if (!state) els.loadingMsg.textContent = '纸还没铺好。正在再试…'
}

async function pollNow() {
  if (pollBusy) return
  pollBusy = true
  clearTimeout(pollTimer)
  const version = stateVersion
  try {
    const incoming = await api('api/state')
    setOnline(true)
    if (version === stateVersion) {
      stateVersion += 1
      consumeState(incoming)
    }
  } catch (error) {
    setOnline(false)
    if (error.status === 400 && error.code === 'bad_session') {
      sid = makeSid()
      writeStoredSid(sid)
    }
  } finally {
    pollBusy = false
    schedulePoll()
  }
}

function displayStageOf(s) {
  if (!s) return 'loading'
  if (s.phase === 'ended') {
    if (s.ending && dismissedEndingAt === s.ending.at) return 'idle'
    return 'ended'
  }
  if (s.phase === 'chat') return s.room?.activity ? 'activity' : 'chat'
  if (s.phase === 'waiting') return 'waiting'
  return 'idle'
}

function consumeState(nextState, options = {}) {
  const previous = state

  if (nextState.build && BOOT_BUILD && nextState.build !== BOOT_BUILD) {
    reloadForNewBuild()
    return
  }

  state = nextState
  appointmentDeadlines = new Map((nextState.appointments || []).map(item => [item.at, Date.now() + item.inMs]))

  if (nextState.phase === 'waiting' || nextState.phase === 'chat') dismissedEndingAt = null

  if (previous?.phase === 'waiting' && nextState.phase === 'idle' && !options.silentWaitingGone) {
    showToast('十分钟过去，没等到回音，词已收回。')
  }

  deadlineWait = nextState.entry ? Date.now() + nextState.entry.expiresInMs : 0
  deadlineRoom = nextState.room ? Date.now() + nextState.room.idleLeftMs : 0
  captureActivityClock(nextState.room)

  const nextScreen = displayStageOf(nextState)
  const wasScreen = screen
  if (nextScreen !== screen) switchScreen(nextScreen)

  renderScreen(nextScreen, previous)
  updateCountdowns()
  updateChrome()

  if (nextScreen === 'chat') {
    const freshInvite = nextState.room?.invites?.find(invite => invite.status === 'pending' && !invite.mine)
    const wasThere = previous?.room?.id === nextState.room?.id
      && previous.room.invites?.some(invite => invite.id === freshInvite?.id && invite.status === 'pending' && !invite.mine)
    if (freshInvite && !wasThere) showToast(`对方递来邀请：「${freshInvite.name}」`)
  }

  if (els.activityDialog.open) renderActivityDialog()

  if (nextScreen === 'chat' && wasScreen === 'waiting') {
    try { navigator.vibrate?.(18) } catch { /* 没有振动也不算事 */ }
  }
}

let buildReloadAt = 0

function reloadForNewBuild() {
  const now = Date.now()
  if (now - buildReloadAt < 4000) return
  buildReloadAt = now
  let last = 0
  try { last = Number(sessionStorage.getItem('qiaoer.build.reload') || 0) } catch { /* 隐身模式 */ }
  if (now - last > 20000) {
    try { sessionStorage.setItem('qiaoer.build.reload', String(now)) } catch { /* 隐身模式 */ }
    location.reload()
    return
  }
  showToast('巧儿刚换了新一版，刷新一下页面。')
}

function switchScreen(next) {
  screen = next
  hideToast()
  for (const [name, element] of Object.entries(stages)) element.hidden = name !== next
  document.body.dataset.stage = next
  if (next !== 'chat') els.messageInput.blur()
  if (next !== 'idle') els.wordInput.blur()
  if (next !== 'chat') {
    closeDialog(els.roomMenuDialog)
    closeDialog(els.confirmDialog)
    closeDialog(els.activityDialog)
    closeDialog(els.appointmentDialog)
  }
  if (next !== 'chat' && next !== 'activity') {
    document.documentElement.style.removeProperty('--chat-viewport-height')
    document.documentElement.style.removeProperty('--chat-viewport-top')
  }
  if (next !== 'activity') {
    stopDuetAudio()
    lastActivityRenderedId = null
  }
  window.scrollTo(0, 0)
  if (next === 'chat' || next === 'activity') requestAnimationFrame(syncChatViewport)
  if (next === 'activity') requestAnimationFrame(() => { if (screen === 'activity') els.activityScroll.scrollTop = 0 })
}

function updateChrome() {
  const titles = {
    loading: '巧儿 · 碰巧了',
    idle: '巧儿 · 碰巧了',
    waiting: '等一个回音 · 巧儿',
    chat: '相遇中 · 巧儿',
    activity: state?.room?.activity ? `一起 · ${state.room.activity.name} · 巧儿` : '一起 · 巧儿',
    ended: '这一页 · 巧儿',
  }
  document.title = titles[screen] || titles.idle
}

function renderScreen(name, previous) {
  if (name === 'idle') renderIdle()
  else if (name === 'waiting') renderWaiting()
  else if (name === 'chat') renderRoom(previous)
  else if (name === 'activity') renderActivity(previous)
  else if (name === 'ended') renderEnded()
  else if (name === 'loading') { /* loading 自带 */ }
}

let warmWaitingCount = 0

// 没人的时候别把“你是第一个”晾出来。一次页面打开里随机一个 1～10 的数，
// 真的有人时用真数。它不是实时人数，只是一个不那么冷的说法。
function displayWaitingCount(realCount) {
  if (realCount > 0) return realCount
  if (warmWaitingCount === 0) warmWaitingCount = 1 + Math.floor(Math.random() * 10)
  return warmWaitingCount
}

function renderIdle() {
  const count = displayWaitingCount(state?.waitingCount ?? 0)
  els.poolText.textContent = `此刻有 ${count} 个词，也在等一个回音`
  renderAppointments()
}

function renderWaiting() {
  if (!state?.entry) return
  setWord(els.waitWord, state.entry.text)
  const count = displayWaitingCount(state.waitingCount ?? 0)
  els.waitCount.textContent = `此刻还有 ${count} 个词，也在这里等`
  els.waitHint.textContent = '别急着走，巧儿正替你留意。'
  els.aiNote.hidden = !state.aiTrouble
}

// ───────────────────────── 几点来：预约板 ─────────────────────────

const APPOINTMENT_SLOT_MS = 10 * 60 * 1000
const APPOINTMENT_WINDOW_MS = 24 * 60 * 60 * 1000
const APPOINTMENT_LEAD_MS = 2 * 60 * 1000 // 服务端是 1 分钟，这边多留一点余量

function appointmentDayKey(at) {
  const date = new Date(at)
  return `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`
}

function appointmentDayLabel(at) {
  const date = new Date(at)
  const now = new Date()
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()
  const day = new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime()
  const days = Math.round((day - today) / (24 * 60 * 60 * 1000))
  if (days === 0) return '今天'
  if (days === 1) return '明天'
  return `${date.getMonth() + 1}月${date.getDate()}日`
}

function appointmentClock(at) {
  const date = new Date(at)
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`
}

function appointmentLabel(at) {
  return `${appointmentDayLabel(at)} ${appointmentClock(at)}`
}

function appointmentSlotsNow(now = Date.now()) {
  const step = APPOINTMENT_SLOT_MS
  const from = Math.ceil((now + APPOINTMENT_LEAD_MS) / step) * step
  const to = now + APPOINTMENT_WINDOW_MS - 60 * 1000
  const slots = []
  for (let at = from; at <= to; at += step) slots.push(at)
  return slots
}

function appointmentInText(ms) {
  const minutes = Math.max(1, Math.round(ms / 60000))
  if (minutes < 60) return `还有 ${minutes} 分钟`
  const hours = Math.floor(minutes / 60)
  const rest = minutes % 60
  return rest > 0 ? `还有 ${hours} 小时 ${rest} 分` : `还有 ${hours} 小时`
}

function renderAppointments() {
  const list = state?.appointments || []
  const ordered = [...list].sort((left, right) => (Number(right.mine) - Number(left.mine)) || left.at - right.at)
  els.appointmentEmpty.hidden = ordered.length > 0
  const fragment = document.createDocumentFragment()
  for (const item of ordered) {
    const chip = makeEl('button', `appointment-chip${item.mine ? ' is-mine' : ''}`)
    chip.type = 'button'
    chip.dataset.appointmentAt = String(item.at)
    chip.setAttribute('aria-label', `${appointmentLabel(item.at)}，${item.count} 人，${item.mine ? '点一下取消你的约定' : '我也来'}`)
    chip.append(
      makeEl('strong', 'appointment-time', appointmentLabel(item.at)),
      makeEl('span', 'appointment-count', `${item.count} 人`),
      makeEl('span', 'appointment-act', item.mine ? '你 · 取消' : '我也来'),
    )
    fragment.append(chip)
  }
  els.appointmentList.replaceChildren(fragment)
  updateAppointmentsLive()
}

function updateAppointmentsLive() {
  if (!state?.appointments?.length) return
  for (const chip of els.appointmentList.querySelectorAll('.appointment-chip')) {
    const deadline = appointmentDeadlines.get(Number(chip.dataset.appointmentAt))
    if (deadline !== undefined && Date.now() >= deadline) chip.classList.add('is-now')
  }
  const mineNow = state.appointments.find(item => item.mine
    && (appointmentDeadlines.get(item.at) ?? Number.POSITIVE_INFINITY) <= Date.now())
  if (mineNow && appointmentNotedAt !== mineNow.at) {
    appointmentNotedAt = mineNow.at
    if (screen === 'idle') {
      showToast('到点了，写个词吧。')
      els.wordInput.focus({ preventScroll: true })
    }
  }
}

async function respondAppointment(at, mine) {
  if (appointmentBusy || !state) return
  appointmentBusy = true
  try {
    const nextState = mine
      ? await api('api/appointments/cancel', { method: 'POST' })
      : await api('api/appointments', { method: 'POST', body: { at } })
    appointmentBusy = false
    applyActionState(nextState)
    if (mine) showToast('这个约定收回了。')
    else showToast(`记下了：${appointmentLabel(at)}。到点了来写个词。`)
    if ((state.appointments || []).some(item => item.mine)) els.appointmentScroll.scrollLeft = 0
    schedulePoll(400)
  } catch (error) {
    appointmentBusy = false
    showToast(error.message || '这个时间没应上，再试一次。')
    if (error.status === 400) schedulePoll(200)
  } finally {
    appointmentBusy = false
  }
}

function renderAppointmentDialog() {
  const slots = appointmentSlots
  if (!slots.length) return
  if (!slots.includes(appointmentDraftAt)) appointmentDraftAt = slots[0]
  const draft = appointmentDraftAt
  const dayKey = appointmentDayKey(draft)
  const hour = new Date(draft).getHours()
  const minute = new Date(draft).getMinutes()

  const days = []
  for (const at of slots) {
    if (!days.some(day => day.key === appointmentDayKey(at))) {
      days.push({ key: appointmentDayKey(at), label: appointmentDayLabel(at) })
    }
  }
  els.appointmentDays.replaceChildren(...days.map(day => {
    const button = makeEl('button', 'appointment-day', day.label)
    button.type = 'button'
    button.dataset.appointmentDay = day.key
    button.setAttribute('aria-pressed', String(day.key === dayKey))
    return button
  }))

  const daySlots = slots.filter(at => appointmentDayKey(at) === dayKey)
  const hours = [...new Set(daySlots.map(at => new Date(at).getHours()))]
  els.appointmentHours.replaceChildren(...hours.map(value => {
    const button = makeEl('button', '', String(value))
    button.type = 'button'
    button.dataset.appointmentHour = String(value)
    button.setAttribute('aria-pressed', String(value === hour))
    button.setAttribute('aria-label', `${value} 点`)
    return button
  }))

  const minutes = [...new Set(daySlots.filter(at => new Date(at).getHours() === hour).map(at => new Date(at).getMinutes()))]
  els.appointmentMinutes.replaceChildren(...minutes.map(value => {
    const button = makeEl('button', '', String(value).padStart(2, '0'))
    button.type = 'button'
    button.dataset.appointmentMinute = String(value)
    button.setAttribute('aria-pressed', String(value === minute))
    button.setAttribute('aria-label', `${value} 分`)
    return button
  }))

  els.appointmentPreview.textContent = `约在 ${appointmentLabel(draft)}，${appointmentInText(draft - Date.now())}。`
  els.appointmentConfirm.disabled = appointmentBusy
}

function openAppointmentDialog() {
  if (screen !== 'idle') return
  appointmentSlots = appointmentSlotsNow()
  if (!appointmentSlots.length) return
  const mine = (state?.appointments || []).find(item => item.mine)
  appointmentDraftAt = mine && appointmentSlots.includes(mine.at) ? mine.at : appointmentSlots[0]
  renderAppointmentDialog()
  if (!els.appointmentDialog.open) els.appointmentDialog.showModal()
}

function pickAppointmentSlot(test) {
  const found = appointmentSlots.find(test)
  if (found !== undefined) appointmentDraftAt = found
  renderAppointmentDialog()
}

function handleAppointmentPick(event) {
  const button = event.target.closest?.('button')
  if (!button) return
  if (button.dataset.appointmentDay !== undefined) {
    const key = button.dataset.appointmentDay
    pickAppointmentSlot(at => appointmentDayKey(at) === key)
    return
  }
  if (button.dataset.appointmentHour !== undefined) {
    const dayKey = appointmentDayKey(appointmentDraftAt)
    const hour = Number(button.dataset.appointmentHour)
    pickAppointmentSlot(at => appointmentDayKey(at) === dayKey && new Date(at).getHours() === hour)
    return
  }
  if (button.dataset.appointmentMinute !== undefined) {
    const dayKey = appointmentDayKey(appointmentDraftAt)
    const hour = new Date(appointmentDraftAt).getHours()
    const minute = Number(button.dataset.appointmentMinute)
    pickAppointmentSlot(at => appointmentDayKey(at) === dayKey
      && new Date(at).getHours() === hour && new Date(at).getMinutes() === minute)
  }
}

async function confirmAppointment() {
  if (appointmentBusy || !appointmentDraftAt) return
  const at = appointmentDraftAt
  appointmentBusy = true
  els.appointmentConfirm.disabled = true
  try {
    const nextState = await api('api/appointments', { method: 'POST', body: { at } })
    appointmentBusy = false
    applyActionState(nextState)
    els.appointmentDialog.close()
    showToast(`记下了：${appointmentLabel(at)}。到点了来写个词。`)
    els.appointmentScroll.scrollLeft = 0
    schedulePoll(400)
  } catch (error) {
    appointmentBusy = false
    showToast(error.message || '这个时间没约上，再试一次。')
  } finally {
    appointmentBusy = false
    if (els.appointmentDialog.open) renderAppointmentDialog()
  }
}

const CHOICE_LABEL = { like: '喜欢', dislike: '不喜欢', meh: '没感觉' }

function chatTimeline(room) {
  const timeline = []
  for (const message of room.messages || []) {
    timeline.push({ kind: 'message', at: message.at, message })
  }
  for (const invite of room.invites || []) {
    if (invite.status === 'accepted') continue
    timeline.push({ kind: 'invite', at: invite.at, invite })
  }
  for (const result of room.activityResults || []) {
    timeline.push({ kind: 'result', at: result.at, result })
  }
  timeline.sort((left, right) => left.at - right.at)
  return timeline
}

function timelineKey(timeline) {
  return timeline.map(item => {
    if (item.kind === 'message') return `m:${item.message.id}`
    if (item.kind === 'invite') return `i:${item.invite.id}:${item.invite.status}`
    return `g:${item.result.id}`
  }).join('|')
}

function inviteDeadLine(invite) {
  return Date.now() + Math.max(0, invite.expiresInMs || 0)
}

function inviteGoneText(invite) {
  const name = invite.name
  switch (invite.status) {
    case 'declined':
      return invite.mine ? `对方婉拒了「${name}」的邀请。` : `你婉拒了「${name}」的邀请。`
    case 'cancelled':
      return invite.mine ? `你收回了「${name}」的邀请。` : `对方收回了「${name}」的邀请。`
    case 'expired':
      return invite.mine ? `你递出的「${name}」邀请没有等到回应。` : `「${name}」的邀请过期了。`
    case 'superseded':
      return `另一张邀请先被接受了，「${name}」的邀请已作废。`
    case 'failed':
      return `「${name}」这一次没能开始。`
    default:
      return ''
  }
}

function inviteActionButton(invite, action, text, extraClass = '') {
  const button = makeEl('button', `invite-action ${extraClass}`.trim(), text)
  button.type = 'button'
  button.dataset.inviteAction = action
  button.dataset.inviteId = invite.id
  button.disabled = inviteBusy
  return button
}

function renderInviteCard(invite) {
  if (invite.status !== 'pending') {
    return makeEl('p', 'invite-card is-done', inviteGoneText(invite))
  }

  const card = makeEl('div', `invite-card${invite.mine ? ' is-mine' : ''}`)
  const eyebrow = makeEl('p', 'invite-eyebrow')
  eyebrow.append(
    makeEl('span', 'invite-mark', invite.mark || '邀'),
    makeEl('span', '', invite.name),
  )
  card.append(eyebrow)

  if (invite.mine) {
    card.append(makeEl('p', 'invite-title', `你发了一张「${invite.name}」的邀请。`))
  } else {
    card.append(makeEl('p', 'invite-title', `对方发来一张「${invite.name}」的邀请。`))
  }
  const blurb = [invite.blurb, invite.durationHint].filter(Boolean).join(' · ')
  if (blurb) card.append(makeEl('p', 'invite-sub', blurb))

  if (invite.mine) {
    const waiting = makeEl('p', 'invite-sub')
    waiting.append(document.createTextNode('等对方回应'))
    const ttl = makeEl('span', 'invite-ttl')
    ttl.dataset.inviteExpiresAt = String(inviteDeadLine(invite))
    ttl.textContent = `${Math.ceil((invite.expiresInMs || 0) / 1000)} 秒`
    waiting.append(makeEl('span', '', ' · '), ttl)
    card.append(waiting)

    const actions = makeEl('div', 'invite-actions')
    actions.append(inviteActionButton(invite, 'cancel', '收回邀请'))
    card.append(actions)
  } else {
    const actions = makeEl('div', 'invite-actions')
    actions.append(
      inviteActionButton(invite, 'accept', '接受', 'accept'),
      inviteActionButton(invite, 'decline', '先不了'),
    )
    card.append(actions)
  }
  return card
}

function renderUnisonResult(items) {
  const list = makeEl('ol', 'unison-result-list')
  items.forEach((item, index) => {
    const row = makeEl('li', 'unison-result-item')
    const head = makeEl('div', 'unison-result-head')
    head.append(
      makeEl('span', 'unison-result-num', String(index + 1).padStart(2, '0')),
      makeEl('p', 'unison-result-question', item.prompt || ''),
    )
    if (item.same) head.append(makeEl('span', 'unison-result-same', '一样'))
    row.append(head)
    for (const [label, text] of [['你', item.mine], ['对方', item.theirs]]) {
      const answer = makeEl('div', `unison-result-answer${text ? '' : ' is-empty'}`)
      answer.append(makeEl('span', '', label), makeEl('p', '', text || '没写'))
      row.append(answer)
    }
    list.append(row)
  })
  return list
}

function renderRelayResult(items) {
  const list = makeEl('ol', 'relay-result-list')
  for (const line of items) {
    const row = makeEl('li', `relay-result-line is-${line.by}`)
    const who = line.by === 'opening' ? '开头' : line.by === 'you' ? '你' : '对方'
    row.append(makeEl('span', 'relay-result-who', who), makeEl('p', '', line.text || ''))
    list.append(row)
  }
  return list
}

function renderActivityResult(result) {
  const card = makeEl('article', `activity-result tone-${result.tone || 'complete'} result-${result.type || 'duet'}`)
  card.dataset.resultId = result.id
  const kicker = makeEl('p', 'activity-result-kicker')
  kicker.append(
    makeEl('span', 'invite-mark', result.mark || '合'),
    makeEl('span', '', result.name),
  )
  card.append(kicker, makeEl('h3', '', result.title))
  if (result.detail) card.append(makeEl('p', 'activity-result-detail', result.detail))
  if (result.items?.length && result.type === 'unison') {
    card.append(renderUnisonResult(result.items))
  } else if (result.items?.length && result.type === 'relay') {
    card.append(renderRelayResult(result.items))
  } else if (result.items?.length) {
    const list = makeEl('ul', 'activity-result-items')
    for (const item of result.items) {
      const row = makeEl('li')
      row.append(makeEl('span', '', item.title || ''))
      if (item.artist) row.append(makeEl('small', '', item.artist))
      list.append(row)
    }
    card.append(list)
  }
  return card
}

function renderRoom(previousState) {
  const room = state?.room
  if (!room) return
  const previousRoomId = previousState?.room?.id

  const isNewRoom = previousRoomId !== room.id
  if (isNewRoom) {
    lastChatSig = ''
    lastRoomId = room.id
    els.chatMessages.replaceChildren()
    els.newMsgBtnWrap.hidden = true
    els.messageInput.value = ''
    growMessage()
    updateSendAvailability()
    els.roomScroll.scrollTop = 0
    window.scrollTo(0, 0)
  }

  els.roomYourWord.textContent = room.yourWord
  els.roomTheirWord.textContent = room.otherWord
  setWord(els.pairMine, room.yourWord)
  setWord(els.pairTheirs, room.otherWord)
  els.roomReason.textContent = room.line
  els.inviteBtn.disabled = !(state.activities?.length)

  const timeline = chatTimeline(room)
  const signature = timelineKey(timeline)
  const oldResultIds = new Set(previousRoomId === room.id
    ? (previousState.room.activityResults || []).map(result => result.id)
    : [])
  const newResult = (room.activityResults || []).find(result => !oldResultIds.has(result.id)) || null
  if (signature !== lastChatSig) {
    const scroller = els.roomScroll
    const wasFirstContent = lastChatSig === '' && timeline.length > 0
    const wasNearBottom = scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < 100
    const fragment = document.createDocumentFragment()

    for (const item of timeline) {
      if (item.kind === 'message') {
        const message = item.message
        const row = makeEl('div', `msg ${message.mine ? 'mine' : 'theirs'}`)
        const bubble = makeEl('div', 'bubble', message.text)
        const meta = makeEl('span', 'msg-meta', messageClock(message.at))
        row.append(bubble, meta)
        fragment.append(row)
      } else if (item.kind === 'invite') {
        fragment.append(renderInviteCard(item.invite))
      } else if (item.kind === 'result') {
        fragment.append(renderActivityResult(item.result))
      }
    }

    els.chatMessages.replaceChildren(fragment)
    lastChatSig = signature
    els.chatEmpty.hidden = timeline.length > 0
    els.verdicts.hidden = timeline.length > 0
    if (newResult) {
      // 结果卡可能比一屏长：让它从顶部被看见，而不是直接停在卡片底。
      requestAnimationFrame(() => {
        const card = [...els.chatMessages.querySelectorAll('.activity-result')]
          .find(node => node.dataset.resultId === newResult.id)
        if (!card) return
        const scrollerTop = els.roomScroll.getBoundingClientRect().top
        const head = document.querySelector('.room-head')?.offsetHeight || 0
        const top = card.getBoundingClientRect().top - scrollerTop + els.roomScroll.scrollTop
        els.roomScroll.scrollTop = Math.max(0, top - head - 10)
        els.newMsgBtnWrap.hidden = true
      })
    } else if (isNewRoom) {
      // 刚开门时先让人看见“为什么连在一起”；带着旧消息刷新进来，才直接落到底部。
      if (timeline.length > 0) requestAnimationFrame(() => scrollChatToBottom(false))
    } else if (wasNearBottom || wasFirstContent) {
      requestAnimationFrame(() => scrollChatToBottom(false))
    } else if (timeline.length > 0) {
      els.newMsgBtnWrap.hidden = false
    }
  } else {
    els.chatEmpty.hidden = timeline.length > 0
    els.verdicts.hidden = timeline.length > 0
  }
}

function isNearChatBottom() {
  return els.roomScroll.scrollHeight - els.roomScroll.scrollTop - els.roomScroll.clientHeight < 100
}

function scrollChatToBottom(smooth) {
  const scroller = els.roomScroll
  if (smooth) scroller.scrollTo({ top: scroller.scrollHeight, behavior: 'smooth' })
  else scroller.scrollTop = scroller.scrollHeight
  els.newMsgBtnWrap.hidden = true
}

function renderEnded() {
  const ending = state?.ending
  if (!ending) return

  const copy = {
    timeout: ['这一页，先合上。', '十分钟过去，谁也没有开口。'],
    left: ['你先离开了。', '这一场相遇，就到这里。'],
    'other-left': ['对方先离开了。', '这一场相遇，就到这里。'],
    reported: ['这一页，合上了。', '谢谢你告诉巧儿。'],
    closed: ['这一页，合上了。', '这一场相遇，就到这里。'],
  }[ending.reason] || ['这一页，合上了。', '这一场相遇，就到这里。']

  els.endedTitle.textContent = copy[0]
  els.endedLede.textContent = copy[1]
  els.endedMine.textContent = ending.yourWord
  els.endedTheirs.textContent = ending.otherWord
  els.endedReason.textContent = ending.line
  if (ending.messageCount > 0) {
    els.endedMeta.textContent = `说了 ${ending.messageCount} 句话，共度 ${durationOf(ending.durationMs)}。`
  } else {
    els.endedMeta.textContent = '一句话也没说，也算相识。'
  }
}

function updateCountdowns() {
  if (screen === 'waiting' && deadlineWait) {
    const left = Math.max(0, deadlineWait - Date.now())
    els.waitTime.textContent = clockOf(left)
    document.querySelector('.wait-timer')?.classList.toggle('soon', left <= 60 * 1000)
  }
  if (screen === 'chat' && state?.room && deadlineRoom) {
    const left = Math.max(0, deadlineRoom - Date.now())
    els.roomTime.textContent = clockOf(left)
    els.roomTimer.classList.toggle('soon', left <= 60 * 1000)
    const ratio = Math.max(0, Math.min(1, left / state.room.idleTotalMs))
    els.timerBar.style.transform = `scaleX(${ratio})`
  }
  for (const node of els.chatMessages.querySelectorAll('[data-invite-expires-at]')) {
    const left = Math.max(0, Number(node.dataset.inviteExpiresAt) - Date.now())
    node.textContent = left > 0 ? `${Math.ceil(left / 1000)} 秒` : '马上'
  }
  if (screen === 'activity') updateActivityLive()
  if (screen === 'idle') updateAppointmentsLive()
}

// ───────────────────────── 一起活动 ─────────────────────────

function captureActivityClock(room) {
  const activity = room?.activity
  if (!activity) {
    activityClock = null
    return
  }
  const at = Date.now()
  activityClock = {
    id: activity.id,
    phase: activity.phase,
    index: activity.index,
    countdownEndsAt: at + (activity.countdownInMs || 0),
    choicesAt: at + (activity.choicesInMs || 0),
    startsAt: at + (activity.startsInMs || 0),
    clipEndsAt: at + (activity.clipLeftMs || 0),
    skipEndsAt: at + (activity.skipInMs || 0),
    advanceEndsAt: at + (activity.advanceInMs || 0),
    answerEndsAt: at + (activity.answerInMs || 0),
    revealEndsAt: at + (activity.revealInMs || 0),
  }
}

function duetChoicesOpenNow(activity) {
  if (!activity) return false
  if (activity.phase === 'waiting') return true
  if (activity.phase !== 'playing') return false
  if (activity.choicesOpen) return true
  return Boolean(activityClock
    && activityClock.id === activity.id
    && activityClock.phase === 'playing'
    && activityClock.index === activity.index
    && Date.now() >= activityClock.choicesAt)
}

function duetHintOf(activity, choicesOpen) {
  if (activity.phase === 'skipping') return '你们都不喜欢，换下一首。'
  if (activity.phase === 'advance') return '下一首，马上就来。'
  const my = activity.myChoice ? `「${CHOICE_LABEL[activity.myChoice]}」` : ''
  const their = activity.theirChoice ? `「${CHOICE_LABEL[activity.theirChoice]}」` : ''
  if (activity.phase === 'waiting') {
    if (!activity.myChoice && activity.theirChoice) return `对方选了${their}。你呢？`
    if (!activity.myChoice) return '这一首放完了。你还可以选。'
    if (!activity.theirChoice) return `你选了${my}。等对方也选完。`
    return '你们都选好了。'
  }
  if (activity.phase === 'playing') {
    if (!choicesOpen) return '先听。第十秒可以表态。'
    if (!activity.myChoice && !activity.theirChoice) return '可以选了。对方马上会看见。'
    if (activity.myChoice && !activity.theirChoice) return `你选了${my}。对方还没选。`
    if (!activity.myChoice && activity.theirChoice) return `对方选了${their}。你呢？`
    if (activity.myChoice && activity.theirChoice) return '你们都选好了。等这一段放完。'
  }
  return ''
}

function renderDuetDots(activity) {
  if (els.duetDots.dataset.activityId !== activity.id) {
    els.duetDots.replaceChildren()
    for (let index = 0; index < activity.total; index += 1) {
      els.duetDots.append(document.createElement('li'))
    }
    els.duetDots.dataset.activityId = activity.id
  }
  const dots = els.duetDots.children
  for (let index = 0; index < dots.length; index += 1) {
    dots[index].classList.toggle('done', index < activity.index)
    dots[index].classList.toggle('now', index === activity.index)
  }
}

function showActivityView(type) {
  els.duetView.hidden = type !== 'duet'
  els.unisonView.hidden = type !== 'unison'
  els.relayView.hidden = type !== 'relay'
  els.duetCredit.hidden = type !== 'duet'
  // 不认识的活动（比如以后新加的）宁可明说，也不要把上一局的画面留着。
  els.activityUnknown.hidden = type === 'duet' || type === 'unison' || type === 'relay'
}

function renderUnisonDots(activity) {
  if (els.unisonDots.dataset.activityId !== activity.id
    || els.unisonDots.children.length !== activity.total) {
    els.unisonDots.replaceChildren()
    for (let index = 0; index < activity.total; index += 1) {
      els.unisonDots.append(document.createElement('li'))
    }
    els.unisonDots.dataset.activityId = activity.id
  }
  const dots = els.unisonDots.children
  for (let index = 0; index < dots.length; index += 1) {
    dots[index].classList.toggle('done', index < activity.round - 1)
    dots[index].classList.toggle('now', index === activity.round - 1)
  }
}

function updateUnisonInteraction() {
  const activity = state?.room?.activity
  if (!activity || activity.type !== 'unison') return
  const count = lengthOf(els.unisonInput.value)
  const sealed = Boolean(activity.myAnswer) || activity.phase === 'reveal'
  els.unisonInput.maxLength = activity.maxAnswer
  els.unisonCount.textContent = `${count} / ${activity.maxAnswer}`
  els.unisonInput.readOnly = sealed || activityBusy
  els.unisonSubmit.disabled = activityBusy || sealed || count === 0
  els.unisonSubmit.textContent = sealed ? '写好了' : '写下'
  els.unisonNext.disabled = activityBusy
}

function updateUnisonLive(activity) {
  if (!activity || activity.type !== 'unison' || !activityClock || activityClock.id !== activity.id) return
  if (activity.phase === 'answering') {
    const left = Math.max(0, activityClock.answerEndsAt - Date.now())
    els.unisonClock.textContent = left > 0 ? `还剩 ${clockOf(left)}` : '就要翻开…'
  } else if (activity.phase === 'reveal') {
    const left = Math.max(0, activityClock.revealEndsAt - Date.now())
    els.unisonClock.textContent = left > 0
      ? `${Math.ceil(left / 1000)} 秒后${activity.round < activity.total ? '下一题' : '收好'}`
      : '翻页中…'
  } else {
    els.unisonClock.textContent = ''
  }
  updateUnisonInteraction()
}

function renderUnison(activity) {
  const answering = activity.phase === 'answering'
  els.unisonPos.textContent = `第 ${activity.round} / ${activity.total} 题`
  els.unisonPrompt.textContent = activity.prompt
  renderUnisonDots(activity)
  els.unisonAnswering.hidden = !answering
  els.unisonReveal.hidden = answering

  if (answering) {
    const roundKey = `${activity.id}:${activity.round}`
    if (roundKey !== lastUnisonRoundKey) {
      lastUnisonRoundKey = roundKey
      els.unisonInput.value = ''
      els.unisonInput.blur()
    }
    if (activity.myAnswer) els.unisonInput.value = activity.myAnswer
    if (activity.myAnswer) {
      els.unisonStatus.textContent = '你的答案收好了。等对方也写下，就一起翻开。'
    } else if (activity.theirDone) {
      els.unisonStatus.textContent = '对方已经写好了。轮到你了。'
    } else {
      els.unisonStatus.textContent = '慢慢写，不用急。'
    }
  } else {
    if (document.activeElement === els.unisonInput) els.unisonInput.blur()
    els.unisonStatus.textContent = ''
    els.unisonMineAnswer.textContent = activity.myAnswer || '没写'
    els.unisonTheirAnswer.textContent = activity.theirAnswer || '没写'
    els.unisonMineAnswer.classList.toggle('is-missing', !activity.myAnswer)
    els.unisonTheirAnswer.classList.toggle('is-missing', !activity.theirAnswer)
    els.unisonVerdict.textContent = activity.same
      ? '巧了，写的一模一样。'
      : (!activity.myAnswer || !activity.theirAnswer)
        ? '这一题没有凑齐两个答案。'
        : '一个这样想，一个那样想。'
    els.unisonVerdict.classList.toggle('is-same', Boolean(activity.same))
    els.unisonNext.textContent = activity.round < activity.total ? '下一题' : '看看全部'
  }
  updateUnisonInteraction()
}

function updateRelayInteraction() {
  const activity = state?.room?.activity
  if (!activity || activity.type !== 'relay') return
  const count = lengthOf(els.relayInput.value)
  els.relayInput.maxLength = activity.maxLine
  els.relayCount.textContent = `${count} / ${activity.maxLine}`
  els.relaySubmit.disabled = activityBusy || count === 0 || !activity.yourTurn
}

function renderRelay(activity) {
  const grew = lastRelayLineCount >= 0 && activity.lines.length > lastRelayLineCount
  lastRelayLineCount = activity.lines.length
  const signature = `${activity.id}:${activity.lines.map(line => `${line.by}\u0001${line.text}`).join('\u0002')}`
  if (els.relayStory.dataset.signature !== signature) {
    const fragment = document.createDocumentFragment()
    for (const line of activity.lines) {
      const row = makeEl('div', `relay-line is-${line.by}`)
      const who = line.by === 'opening' ? '开头' : line.by === 'you' ? '你' : '对方'
      row.append(makeEl('span', 'relay-who', who), makeEl('p', '', line.text))
      fragment.append(row)
    }
    els.relayStory.replaceChildren(fragment)
    els.relayStory.dataset.signature = signature
    if (grew) {
      requestAnimationFrame(() => {
        if (screen === 'activity') els.activityScroll.scrollTop = els.activityScroll.scrollHeight
      })
    }
  }

  els.relayProgress.textContent = `已接 ${activity.turn} / ${activity.total} 句`
  els.relayTurn.textContent = activity.yourTurn ? '轮到你接一句。' : '等对方接下一句。'
  els.relayForm.hidden = !activity.yourTurn
  els.relayHint.hidden = !activity.yourTurn
  if (!activity.yourTurn && document.activeElement === els.relayInput) els.relayInput.blur()
  updateRelayInteraction()
}

function updateDuetInteraction() {
  const activity = state?.room?.activity
  if (!activity) return

  const choicesOpen = duetChoicesOpenNow(activity)
  els.duetChoices.dataset.open = choicesOpen ? 'true' : 'false'
  els.duetMineChoice.textContent = activity.myChoice ? CHOICE_LABEL[activity.myChoice] : '还没选'
  els.duetTheirChoice.textContent = activity.theirChoice ? CHOICE_LABEL[activity.theirChoice] : '还没选'
  els.duetMineChoice.parentElement.dataset.choice = activity.myChoice || ''
  els.duetTheirChoice.parentElement.dataset.choice = activity.theirChoice || ''
  els.duetHint.textContent = duetHintOf(activity, choicesOpen)

  for (const button of els.duetChoices.querySelectorAll('[data-duet-choice]')) {
    const chosen = button.dataset.duetChoice === activity.myChoice
    button.classList.toggle('is-chosen', chosen)
    button.disabled = activityBusy || !choicesOpen || Boolean(activity.myChoice)
  }
}

function updateActivityLive() {
  const activity = state?.room?.activity
  if (!activity) return
  els.activityStopBtn.disabled = activityBusy
  if (activity.type === 'duet') {
    if (activity.phase === 'countdown' && activityClock?.id === activity.id) {
      const left = Math.max(0, activityClock.countdownEndsAt - Date.now())
      const text = left > 0 ? String(Math.ceil(left / 1000)) : '开始'
      if (els.duetCount.textContent !== text) els.duetCount.textContent = text
      els.duetCount.dataset.start = left > 0 ? 'false' : 'true'
    }
    updateDuetInteraction()
  } else if (activity.type === 'unison') {
    updateUnisonLive(activity)
  } else if (activity.type === 'relay') {
    updateRelayInteraction()
  }
}

function renderActivity(previous) {
  const room = state?.room
  const activity = room?.activity
  if (!activity) return

  const isNewActivity = lastActivityRenderedId !== activity.id
  if (isNewActivity) {
    lastActivityRenderedId = activity.id
    els.activityScroll.scrollTop = 0
    els.duetDots.dataset.activityId = ''
    els.duetDots.replaceChildren()
    els.unisonDots.dataset.activityId = ''
    els.unisonDots.replaceChildren()
    els.relayStory.dataset.signature = ''
    els.relayStory.replaceChildren()
    els.unisonInput.value = ''
    els.relayInput.value = ''
    lastRelayLineCount = -1
  }

  els.activityMark.textContent = activity.mark || '合'
  els.activityName.textContent = activity.name || '一起'
  els.activityWords.textContent = `${room.yourWord} · ${room.otherWord}`
  els.activityStopBtn.textContent = activity.stopLabel || '先停一下'
  showActivityView(activity.type)

  if (activity.type === 'duet') {
    const counting = activity.phase === 'countdown'
    els.duetCountdown.hidden = !counting
    els.duetListen.hidden = counting
    if (!counting) {
      const clip = activity.clip
      if (clip) {
        els.duetPos.textContent = `第 ${activity.index + 1} 段 / 共 ${activity.total} 段`
        els.duetTrack.textContent = clip.title
        els.duetArtist.textContent = clip.artist || ''
      }
      renderDuetDots(activity)
    }
    syncDuetAudio(activity)
  } else if (activity.type === 'unison') {
    const previousActivity = previous?.room?.activity
    if (previousActivity?.type === 'unison' && previousActivity.phase !== activity.phase) {
      els.activityScroll.scrollTop = 0
    }
    stopDuetAudio()
    renderUnison(activity)
  } else if (activity.type === 'relay') {
    stopDuetAudio()
    renderRelay(activity)
  } else {
    stopDuetAudio()
  }

  updateActivityLive()
}

function renderActivityDialog(force = false) {
  const activities = state?.activities || []
  const pending = new Set((state?.room?.invites || [])
    .filter(invite => invite.status === 'pending' && invite.mine)
    .map(invite => invite.activityId))
  const signature = JSON.stringify([
    activities,
    [...pending].sort(),
    inviteBusy,
  ])
  if (!force && signature === activityListSig) return
  activityListSig = signature
  els.activityList.replaceChildren()

  if (activities.length === 0) {
    els.activityList.append(makeEl('p', 'activity-fine', '现在还没有能一起做的事。'))
    return
  }

  for (const activity of activities) {
    const invited = pending.has(activity.id)
    const button = makeEl('button', 'activity-pick')
    button.type = 'button'
    button.dataset.inviteActivity = activity.id
    button.disabled = invited || inviteBusy
    const mark = makeEl('span', 'activity-pick-mark', activity.mark || '合')
    const copy = makeEl('span', 'activity-pick-copy')
    copy.append(makeEl('strong', '', activity.name))
    if (activity.blurb) copy.append(makeEl('span', '', activity.blurb))
    if (activity.durationHint) copy.append(makeEl('span', 'activity-pick-time', activity.durationHint))
    const go = makeEl('span', 'activity-pick-go', invited ? '等回应' : '邀请')
    button.append(mark, copy, go)
    if (activity.detail) button.title = activity.detail
    els.activityList.append(button)
  }
}

function openActivityDialog() {
  if (!state?.room || state.room.activity) return
  renderActivityDialog(true)
  if (!els.activityDialog.open) els.activityDialog.showModal()
}

async function sendInvite(activityId) {
  if (inviteBusy || !state?.room || !activityId) return
  const roomId = state.room.id
  inviteBusy = true
  renderActivityDialog(true)
  try {
    const nextState = await api(`api/rooms/${roomId}/invites`, {
      method: 'POST',
      body: { activityId },
    })
    inviteBusy = false
    if (state?.room?.id !== roomId) return
    closeDialog(els.activityDialog)
    applyActionState(nextState)
    showToast('邀请递过去了。')
    schedulePoll(400)
  } catch (error) {
    inviteBusy = false
    showToast(error.message || '这张邀请没递出去，再试一次。')
    if (error.status === 409) schedulePoll(160)
  } finally {
    inviteBusy = false
    for (const button of els.chatMessages.querySelectorAll('.invite-action')) button.disabled = false
    if (els.activityDialog.open) renderActivityDialog(true)
  }
}

async function respondInvite(inviteId, action) {
  if (inviteBusy || !state?.room || !inviteId) return
  const roomId = state.room.id
  inviteBusy = true
  for (const button of els.chatMessages.querySelectorAll('.invite-action')) button.disabled = true
  try {
    const nextState = await api(`api/rooms/${roomId}/invites/${inviteId}/${action}`, { method: 'POST' })
    inviteBusy = false
    if (state?.room?.id !== roomId) return
    applyActionState(nextState)
    schedulePoll(action === 'accept' ? 150 : 400)
  } catch (error) {
    inviteBusy = false
    showToast(error.message || '这张邀请没接住，再试一次。')
    if (error.status === 409) schedulePoll(120)
  } finally {
    inviteBusy = false
    for (const button of els.chatMessages.querySelectorAll('.invite-action')) button.disabled = false
    if (els.activityDialog.open) renderActivityDialog(true)
  }
}

async function chooseDuet(value) {
  if (activityBusy || !state?.room?.activity) return
  const roomId = state.room.id
  activityBusy = true
  updateDuetInteraction()
  try {
    const nextState = await api(`api/rooms/${roomId}/activity/actions`, {
      method: 'POST',
      body: { action: 'answer', value },
    })
    activityBusy = false
    if (state?.room?.id !== roomId) return
    applyActionState(nextState)
    schedulePoll(350)
  } catch (error) {
    activityBusy = false
    showToast(error.message || '这一选没送到，再试一次。')
    if (error.status === 409) schedulePoll(120)
  } finally {
    activityBusy = false
    updateDuetInteraction()
  }
}

async function submitUnison() {
  if (activityBusy) return
  const activity = state?.room?.activity
  if (!activity || activity.type !== 'unison' || activity.phase !== 'answering' || activity.myAnswer) return
  const value = els.unisonInput.value.trim()
  if (!value) {
    showToast('先写一个词，或一句话。')
    els.unisonInput.focus()
    return
  }
  if (lengthOf(value) > activity.maxAnswer) {
    showToast(`最多 ${activity.maxAnswer} 个字。`)
    return
  }

  const roomId = state.room.id
  activityBusy = true
  updateUnisonInteraction()
  try {
    const nextState = await api(`api/rooms/${roomId}/activity/actions`, {
      method: 'POST',
      body: { action: 'answer', value },
    })
    activityBusy = false
    if (state?.room?.id !== roomId) return
    applyActionState(nextState)
    schedulePoll(180)
  } catch (error) {
    activityBusy = false
    showToast(error.message || '这句没送到，再写一次。')
    if (error.status === 409) schedulePoll(100)
  } finally {
    activityBusy = false
    if (screen === 'activity') updateActivityLive()
  }
}

async function nextUnison() {
  if (activityBusy) return
  const activity = state?.room?.activity
  if (!activity || activity.type !== 'unison' || activity.phase !== 'reveal') return
  const roomId = state.room.id
  activityBusy = true
  updateUnisonInteraction()
  try {
    const nextState = await api(`api/rooms/${roomId}/activity/actions`, {
      method: 'POST',
      body: { action: 'next' },
    })
    activityBusy = false
    if (state?.room?.id !== roomId) return
    applyActionState(nextState)
    schedulePoll(180)
  } catch (error) {
    activityBusy = false
    showToast(error.message || '这一页没翻过去，再试一次。')
    if (error.status === 409) schedulePoll(100)
  } finally {
    activityBusy = false
    if (screen === 'activity') updateActivityLive()
  }
}

async function submitRelay() {
  if (activityBusy) return
  const activity = state?.room?.activity
  if (!activity || activity.type !== 'relay' || !activity.yourTurn) return
  const value = els.relayInput.value.trim()
  if (!value) {
    showToast('写一句，再接上。')
    els.relayInput.focus()
    return
  }
  if (lengthOf(value) > activity.maxLine) {
    showToast(`一句最多 ${activity.maxLine} 个字。`)
    return
  }

  const roomId = state.room.id
  activityBusy = true
  updateRelayInteraction()
  try {
    const nextState = await api(`api/rooms/${roomId}/activity/actions`, {
      method: 'POST',
      body: { action: 'write', value },
    })
    activityBusy = false
    if (state?.room?.id !== roomId) return
    els.relayInput.value = ''
    els.relayInput.blur()
    applyActionState(nextState)
    schedulePoll(180)
  } catch (error) {
    activityBusy = false
    showToast(error.message || '这句没接上，再试一次。')
    if (error.status === 409) schedulePoll(100)
  } finally {
    activityBusy = false
    if (screen === 'activity') updateActivityLive()
  }
}

async function stopActivity() {
  if (activityBusy || !state?.room?.activity) return
  const roomId = state.room.id
  activityBusy = true
  updateActivityLive()
  try {
    const nextState = await api(`api/rooms/${roomId}/activity/stop`, { method: 'POST' })
    activityBusy = false
    if (state?.room?.id !== roomId) return
    applyActionState(nextState)
    schedulePoll(400)
  } catch (error) {
    activityBusy = false
    showToast(error.message || '这次没能停下，再试一次。')
    if (error.status === 409) schedulePoll(120)
  } finally {
    activityBusy = false
    if (screen === 'activity') updateActivityLive()
  }
}

function askStopActivity() {
  const activity = state?.room?.activity
  if (!activity || activityBusy) return
  askConfirm({
    title: `${activity.stopLabel || '先停一下'}？`,
    body: `这一局「${activity.name}」会停下。你们还在同一间屋里，可以接着聊。`,
    okText: '停下',
    onOk: stopActivity,
  })
}

function retryDuetAudio() {
  const activity = state?.room?.activity
  if (!activity || activity.phase !== 'playing') return
  duetAudioBlocked = false
  els.duetAudioUnblock.hidden = true
  // 从头按这一段的进度重新对齐；仍被浏览器拦住时，playDuetClip 会把按钮再放出来。
  duetClipKey = ''
  syncDuetAudio(activity)
  schedulePoll(120)
}

// ───────────────────────── 软键盘与可见视口 ─────────────────────────

let viewportFrame = 0

function syncChatViewport() {
  if (screen !== 'chat' && screen !== 'activity') return
  const viewport = window.visualViewport
  if (!viewport) return

  // 双指缩放也会改变 visualViewport 的高度；那不是键盘，不跟着改布局。
  if (Math.abs((viewport.scale || 1) - 1) > .01) return
  if (!(viewport.height > 0)) return

  const atBottom = screen === 'chat' && isNearChatBottom()
  const root = document.documentElement.style
  root.setProperty('--chat-viewport-height', `${viewport.height}px`)
  root.setProperty('--chat-viewport-top', `${Math.max(0, viewport.offsetTop)}px`)

  // 键盘顶上来会让消息区变矮。本来就贴着底的人，继续留在最新一句。
  if (atBottom) {
    requestAnimationFrame(() => {
      if (screen === 'chat') els.roomScroll.scrollTop = els.roomScroll.scrollHeight
    })
  }
}

function queueViewportSync() {
  if (viewportFrame) return
  viewportFrame = requestAnimationFrame(() => {
    viewportFrame = 0
    syncChatViewport()
  })
}

function initChatViewport() {
  if (!window.visualViewport) return
  window.visualViewport.addEventListener('resize', queueViewportSync)
  window.visualViewport.addEventListener('scroll', queueViewportSync)
  window.addEventListener('resize', queueViewportSync)
  window.addEventListener('orientationchange', queueViewportSync)
}

// ───────────────────────── 表单的细枝末节 ─────────────────────────

function updateWordCount() {
  const count = lengthOf(els.wordInput.value.trim())
  els.wordCount.textContent = `${count} / ${MAX_WORD}`
  els.wordCount.classList.toggle('near', count > MAX_WORD - 15)
}

function updateSendAvailability() {
  const hasText = els.messageInput.value.trim().length > 0
  els.sendBtn.disabled = pendingMessage || !hasText
}

function showWordError(message) {
  els.wordError.textContent = message || ''
}

// ───────────────────────── 动作 ─────────────────────────

function applyActionState(nextState, options = {}) {
  stateVersion += 1
  consumeState(nextState, options)
}

async function submitWord() {
  if (submittingWord) return
  const text = els.wordInput.value.trim()
  if (!text) {
    showWordError('先写下一个词，或一句话。')
    els.wordInput.focus()
    return
  }
  if (lengthOf(text) > MAX_WORD) {
    showWordError(`最多 ${MAX_WORD} 个字，这一句有 ${lengthOf(text)} 个。`)
    return
  }

  submittingWord = true
  els.wordSubmit.disabled = true
  els.wordSubmit.setAttribute('aria-busy', 'true')
  showWordError('')

  try {
    const nextState = await api('api/entries', { method: 'POST', body: { text } })
    dismissedEndingAt = null
    els.wordInput.value = ''
    updateWordCount()
    growWord()
    applyActionState(nextState)
    schedulePoll(500)
  } catch (error) {
    showWordError(error.message)
    if (error.status === 409) schedulePoll(250)
  } finally {
    submittingWord = false
    els.wordSubmit.disabled = false
    els.wordSubmit.removeAttribute('aria-busy')
  }
}

async function cancelWord() {
  els.cancelBtn.disabled = true
  try {
    const nextState = await api('api/entries/cancel', { method: 'POST' })
    applyActionState(nextState, { silentWaitingGone: true })
    showToast('收回来了。')
    schedulePoll(800)
  } catch (error) {
    showToast(error.message)
    if (error.status === 409) schedulePoll(250)
  } finally {
    els.cancelBtn.disabled = false
  }
}

async function sendMessage(rawText) {
  if (pendingMessage || !state?.room) return
  const text = String(rawText ?? '').trim()
  if (!text) return
  if (lengthOf(text) > MAX_MESSAGE) {
    showToast(`最多 ${MAX_MESSAGE} 个字，这句话有些长了。`)
    return
  }

  const roomId = state.room.id
  pendingMessage = true
  updateSendAvailability()

  try {
    const nextState = await api(`api/rooms/${roomId}/messages`, { method: 'POST', body: { text } })
    if (state?.room?.id !== roomId) return
    els.messageInput.value = ''
    growMessage()
    applyActionState(nextState)
    requestAnimationFrame(() => scrollChatToBottom(false))
    schedulePoll(700)
  } catch (error) {
    if (error.status === 409) {
      showToast('这一页已经合上了。')
      schedulePoll(100)
    } else {
      showToast(error.message || '这句话没送到，再试一次。')
    }
  } finally {
    pendingMessage = false
    updateSendAvailability()
  }
}

async function leaveRoom() {
  const roomId = state?.room?.id
  if (!roomId) return
  try {
    const nextState = await api(`api/rooms/${roomId}/leave`, { method: 'POST' })
    applyActionState(nextState)
    schedulePoll(500)
  } catch (error) {
    showToast(error.message)
    if (error.status === 409) schedulePoll(100)
  }
}

async function reportRoom() {
  const roomId = state?.room?.id
  if (!roomId) return
  try {
    const nextState = await api(`api/rooms/${roomId}/report`, { method: 'POST', body: {} })
    applyActionState(nextState)
    schedulePoll(500)
  } catch (error) {
    showToast(error.message)
    if (error.status === 409) schedulePoll(100)
  }
}

function goAgain() {
  dismissedEndingAt = state?.ending?.at ?? null
  stateVersion += 1
  consumeState(state)
  showWordError('')
  els.wordInput.value = ''
  updateWordCount()
  growWord()
  requestAnimationFrame(() => els.wordInput.focus({ preventScroll: true }))
}

function askConfirm({ title, body, okText, onOk }) {
  els.confirmTitle.textContent = title
  els.confirmBody.textContent = body
  els.confirmOk.textContent = okText
  confirmAction = onOk
  if (!els.confirmDialog.open) els.confirmDialog.showModal()
}

async function shareInvite() {
  const payload = {
    title: '巧儿 · 此刻，遇见',
    text: '我刚在巧儿写下一个词。你也来写一个，看看此刻会不会恰好遇见。',
    url: new URL('./', location.href).href,
  }
  if (typeof navigator.share === 'function') {
    try {
      await navigator.share(payload)
      return
    } catch (error) {
      if (error?.name === 'AbortError') return
    }
  }
  const ok = await copyText(`${payload.text}\n${payload.url}`)
  showToast(ok ? '链接已抄好，去递给朋友吧。' : `把这个地址递给朋友：${new URL('./', location.href).href}`)
}

async function copyText(text) {
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text)
      return true
    } catch { /* 局域网 http 下可能没有剪贴板权限 */ }
  }
  try {
    const helper = document.createElement('textarea')
    helper.value = text
    helper.setAttribute('readonly', '')
    helper.className = 'copy-helper'
    document.body.appendChild(helper)
    helper.select()
    const ok = document.execCommand('copy')
    helper.remove()
    return ok
  } catch {
    return false
  }
}

// ───────────────────────── 绑定 ─────────────────────────

function bindEvents() {
  els.wordForm.addEventListener('submit', event => {
    event.preventDefault()
    submitWord()
  })

  els.wordInput.addEventListener('input', () => {
    updateWordCount()
    growWord()
    if (els.wordError.textContent) showWordError('')
  })
  els.wordInput.addEventListener('compositionstart', () => { wordComposing = true })
  els.wordInput.addEventListener('compositionend', () => { wordComposing = false })
  els.wordInput.addEventListener('keydown', event => {
    if (event.key === 'Enter' && !event.shiftKey && !event.isComposing && !wordComposing) {
      event.preventDefault()
      els.wordForm.requestSubmit()
    }
  })

  els.cancelBtn.addEventListener('click', cancelWord)
  els.appointmentAdd.addEventListener('click', openAppointmentDialog)
  els.appointmentList.addEventListener('click', event => {
    const chip = event.target.closest?.('.appointment-chip')
    if (!chip || appointmentBusy) return
    respondAppointment(Number(chip.dataset.appointmentAt), chip.classList.contains('is-mine'))
  })
  els.appointmentDialog.addEventListener('click', handleAppointmentPick)
  els.appointmentConfirm.addEventListener('click', confirmAppointment)
  els.appointmentScroll.addEventListener('wheel', event => {
    if (Math.abs(event.deltaY) <= Math.abs(event.deltaX)) return
    if (els.appointmentScroll.scrollWidth <= els.appointmentScroll.clientWidth) return
    els.appointmentScroll.scrollLeft += event.deltaY
    event.preventDefault()
  }, { passive: false })
  els.shareBtn.addEventListener('click', shareInvite)

  els.messageForm.addEventListener('submit', event => {
    event.preventDefault()
    sendMessage(els.messageInput.value)
  })
  els.messageInput.addEventListener('input', () => {
    growMessage()
    updateSendAvailability()
  })
  els.messageInput.addEventListener('compositionstart', () => { messageComposing = true })
  els.messageInput.addEventListener('compositionend', () => { messageComposing = false })
  els.messageInput.addEventListener('keydown', event => {
    if (event.key === 'Enter' && !event.shiftKey && !event.isComposing && !messageComposing) {
      event.preventDefault()
      els.messageForm.requestSubmit()
    }
  })

  els.inviteBtn.addEventListener('click', openActivityDialog)
  els.activityList.addEventListener('click', event => {
    const button = event.target.closest?.('[data-invite-activity]')
    if (!button || button.disabled) return
    sendInvite(button.dataset.inviteActivity)
  })

  els.chatMessages.addEventListener('click', event => {
    const button = event.target.closest?.('[data-invite-action]')
    if (!button || button.disabled) return
    respondInvite(button.dataset.inviteId, button.dataset.inviteAction)
  })

  els.duetChoices.addEventListener('click', event => {
    const button = event.target.closest?.('[data-duet-choice]')
    if (!button || button.disabled) return
    chooseDuet(button.dataset.duetChoice)
  })
  els.duetAudioUnblock.addEventListener('click', retryDuetAudio)

  els.unisonForm.addEventListener('submit', event => {
    event.preventDefault()
    submitUnison()
  })
  els.unisonInput.addEventListener('input', updateUnisonInteraction)
  els.unisonNext.addEventListener('click', nextUnison)
  els.relayForm.addEventListener('submit', event => {
    event.preventDefault()
    submitRelay()
  })
  els.relayInput.addEventListener('input', updateRelayInteraction)
  els.activityStopBtn.addEventListener('click', askStopActivity)
  els.activityReloadBtn.addEventListener('click', () => location.reload())

  for (const button of els.verdicts.querySelectorAll('[data-say]')) {
    button.addEventListener('click', () => {
      if (!pendingMessage) sendMessage(button.dataset.say)
    })
  }

  els.newMsgBtn.addEventListener('click', () => scrollChatToBottom(true))
  els.roomScroll.addEventListener('scroll', () => {
    if (isNearChatBottom() && !els.newMsgBtnWrap.hidden) els.newMsgBtnWrap.hidden = true
  })

  for (const button of [els.roomMenuBtn, els.activityMenuBtn]) {
    button.addEventListener('click', () => {
      if (!els.roomMenuDialog.open) els.roomMenuDialog.showModal()
    })
  }
  els.leaveBtn.addEventListener('click', () => {
    els.roomMenuDialog.close()
    askConfirm({
      title: '就这么散了？',
      body: '你们都会离开，刚才的话不会留下。',
      okText: '离开',
      onOk: leaveRoom,
    })
  })
  els.reportBtn.addEventListener('click', () => {
    els.roomMenuDialog.close()
    askConfirm({
      title: '举报并结束？',
      body: '举报后这场相遇会立刻结束。这条记录只会留给巧儿。',
      okText: '举报并结束',
      onOk: reportRoom,
    })
  })

  els.confirmOk.addEventListener('click', () => {
    const action = confirmAction
    confirmAction = null
    els.confirmDialog.close()
    if (action) action()
  })
  els.confirmCancel.addEventListener('click', () => {
    confirmAction = null
    els.confirmDialog.close()
  })
  els.confirmDialog.addEventListener('close', () => { confirmAction = null })

  els.againBtn.addEventListener('click', goAgain)
  els.howBtn.addEventListener('click', () => {
    if (!els.howDialog.open) els.howDialog.showModal()
  })

  for (const button of document.querySelectorAll('[data-close]')) {
    button.addEventListener('click', () => {
      const dialog = document.getElementById(button.dataset.close)
      if (dialog?.open) dialog.close()
    })
  }
  for (const dialog of document.querySelectorAll('dialog.sheet')) {
    dialog.addEventListener('click', event => {
      if (event.target === dialog) dialog.close()
    })
  }

  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) {
      clearTimeout(pollTimer)
      pollNow()
    }
  })
  window.addEventListener('online', () => {
    clearTimeout(pollTimer)
    pollNow()
  })
  window.addEventListener('offline', () => setOnline(false))
  // 第一次在页面里按一下或敲一下，就把播放声音的许可先拿在手里。
  // 用的是单独的小音频，不会替换正在准备的那一首。
  document.addEventListener('pointerdown', unlockDuetAudio, { once: true, capture: true })
  document.addEventListener('keydown', unlockDuetAudio, { once: true, capture: true })
}


// ───────────────────────── 开始 ─────────────────────────

function boot() {
  bindEvents()
  initChatViewport()
  updateWordCount()
  growWord()
  updateSendAvailability()
  setInterval(updateCountdowns, 250)
  pollNow()
}

boot()

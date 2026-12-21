import './view.js'

const DB_NAME = 'leitor-epub-db'
const DB_VERSION = 1
const SETTINGS_KEY = 'leitor-epub-settings'
const LAST_BOOK_KEY = 'leitor-epub-last-book'
const SYNC_CONFIG_KEY = 'leitor-epub-sync-config'
const SVG_NS = 'http://www.w3.org/2000/svg'

const THEMES = {
  light: { scheme: 'light', bg: '#ffffff', fg: '#1f2328', link: '#1a56b0', markBg: 'rgba(250, 204, 21, 0.55)' },
  sepia: { scheme: 'light', bg: '#f4ecd8', fg: '#382e23', link: '#7c4a1d', markBg: 'rgba(245, 158, 11, 0.42)' },
  dark:  { scheme: 'dark',  bg: '#18181b', fg: '#d9d6d0', link: '#8ab4f8', markBg: 'rgba(251, 191, 36, 0.36)' },
}

const FONT_FAMILIES = {
  book: '',
  serif: 'Georgia, "Times New Roman", serif',
  sans: 'system-ui, -apple-system, "Segoe UI", sans-serif',
}

const DEFAULT_SETTINGS = {
  theme: 'sepia',
  fontSize: 100,
  fontFamily: 'book',
  lineHeight: '1.6',
  twoPages: true,
}

// Elementos da tela
const fileInput = document.getElementById('file-input')
const libraryBtn = document.getElementById('library-btn')
const tocBtn = document.getElementById('toc-btn')
const bookTitle = document.getElementById('book-title')
const markBtn = document.getElementById('mark-btn')
const layoutBtn = document.getElementById('layout-btn')
const settingsBtn = document.getElementById('settings-btn')
const welcome = document.getElementById('welcome')
const viewerContainer = document.getElementById('viewer-container')
const prevBtn = document.getElementById('prev-btn')
const nextBtn = document.getElementById('next-btn')
const chapterLabel = document.getElementById('chapter-label')
const stopChipWrap = document.getElementById('stop-chip-wrap')
const stopJumpBtn = document.getElementById('stop-jump-btn')
const stopClearBtn = document.getElementById('stop-clear-btn')
const syncStatusEl = document.getElementById('sync-status')
const progressLabel = document.getElementById('progress-label')

const syncToast = document.getElementById('sync-toast')
const syncToastText = document.getElementById('sync-toast-text')
const syncToastBtn = document.getElementById('sync-toast-btn')
const markSelBtn = document.getElementById('mark-sel-btn')

const backdrop = document.getElementById('backdrop')
const tocDrawer = document.getElementById('toc-drawer')
const tocCloseBtn = document.getElementById('toc-close-btn')
const tocList = document.getElementById('toc-list')

const libraryModal = document.getElementById('library-modal')
const syncBtn = document.getElementById('sync-btn')
const driveConfigBtn = document.getElementById('drive-config-btn')
const libraryCloseBtn = document.getElementById('library-close-btn')
const driveConfigPanel = document.getElementById('drive-config-panel')
const driveUrlInput = document.getElementById('drive-url-input')
const driveTokenInput = document.getElementById('drive-token-input')
const driveSaveBtn = document.getElementById('drive-save-btn')
const driveDisconnectBtn = document.getElementById('drive-disconnect-btn')
const driveConfigStatus = document.getElementById('drive-config-status')
const libraryList = document.getElementById('library-list')
const libraryNote = document.getElementById('library-note')

const settingsPanel = document.getElementById('settings-panel')
const fontDecBtn = document.getElementById('font-dec-btn')
const fontIncBtn = document.getElementById('font-inc-btn')
const fontSizeValue = document.getElementById('font-size-value')
const themeGroup = document.getElementById('theme-group')
const fontFamilyGroup = document.getElementById('font-family-group')
const lineHeightGroup = document.getElementById('line-height-group')

// Estado
let view = null
let currentBookId = null
let currentTocHref = null
let currentStopMark = null // { cfi, text, updatedAt }
let bookReady = false
let dbPromise = null
let settings = loadSettings()
let syncConfig = loadSyncConfig()

let remoteFiles = []
let remoteProgressMap = new Map()
let isSyncing = false
let isDownloading = false
let allowAutoJump = false
let isApplyingRemote = false
let pushTimer = null
let pendingPushMeta = null
let toastTimer = null
let toastAction = null

let markMode = false
const loadedDocs = new Map() // doc -> section index
let selTimer = null
let pendingSelection = null

// ---------- Preferências (localStorage) ----------
function loadSettings() {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY)
    return raw ? { ...DEFAULT_SETTINGS, ...JSON.parse(raw) } : { ...DEFAULT_SETTINGS }
  } catch {
    return { ...DEFAULT_SETTINGS }
  }
}

function saveSettings() {
  try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings)) } catch {}
}

function loadSyncConfig() {
  try {
    const raw = localStorage.getItem(SYNC_CONFIG_KEY)
    if (!raw) return { url: '', token: '' }
    const parsed = JSON.parse(raw)
    return { url: String(parsed.url || '').trim(), token: String(parsed.token || '').trim() }
  } catch {
    return { url: '', token: '' }
  }
}

function saveSyncConfig() {
  try { localStorage.setItem(SYNC_CONFIG_KEY, JSON.stringify(syncConfig)) } catch {}
  updateDriveUI()
}

const isDriveConfigured = () => Boolean(syncConfig.url && syncConfig.token)

function getLastBookId() {
  try { return localStorage.getItem(LAST_BOOK_KEY) } catch { return null }
}

function setLastBookId(id) {
  try {
    if (id) localStorage.setItem(LAST_BOOK_KEY, id)
    else localStorage.removeItem(LAST_BOOK_KEY)
  } catch {}
}

// ---------- Banco local (IndexedDB) ----------
function openDB() {
  if (dbPromise) return dbPromise
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION)
    req.onupgradeneeded = () => {
      const db = req.result
      if (!db.objectStoreNames.contains('files')) {
        db.createObjectStore('files', { keyPath: 'id' })
      }
      if (!db.objectStoreNames.contains('meta')) {
        db.createObjectStore('meta', { keyPath: 'id' })
      }
    }
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
  return dbPromise
}

function idbRequest(req) {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
}

async function dbGet(storeName, key) {
  const db = await openDB()
  return idbRequest(db.transaction(storeName, 'readonly').objectStore(storeName).get(key))
}

async function dbGetAll(storeName) {
  const db = await openDB()
  return idbRequest(db.transaction(storeName, 'readonly').objectStore(storeName).getAll())
}

async function dbPut(storeName, value) {
  const db = await openDB()
  return idbRequest(db.transaction(storeName, 'readwrite').objectStore(storeName).put(value))
}

async function dbDeleteBook(id) {
  const db = await openDB()
  const tx = db.transaction(['files', 'meta'], 'readwrite')
  tx.objectStore('files').delete(id)
  tx.objectStore('meta').delete(id)
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(tx.error)
  })
}

// ---------- Utilitários ----------
const formatLanguageMap = x => {
  if (!x) return ''
  if (typeof x === 'string') return x
  const keys = Object.keys(x)
  return x[keys[0]] || ''
}

const formatAuthor = x => {
  if (!x) return ''
  if (typeof x === 'string') return x
  if (Array.isArray(x)) return x.map(a => formatLanguageMap(a?.name ?? a)).filter(Boolean).join(', ')
  return formatLanguageMap(x?.name ?? x)
}

const makeBookId = file => `${file.name}__${file.size}`

function guessMimeType(fileName, fallback) {
  const lower = String(fileName || '').toLowerCase()
  if (lower.endsWith('.epub')) return 'application/epub+zip'
  if (lower.endsWith('.fb2')) return 'application/x-fictionbook+xml'
  if (lower.endsWith('.cbz')) return 'application/vnd.comicbook+zip'
  if (fallback && fallback !== 'application/octet-stream') return fallback
  return 'application/octet-stream'
}

function base64ToArrayBuffer(base64) {
  const binary = atob(base64)
  const len = binary.length
  const bytes = new Uint8Array(len)
  for (let i = 0; i < len; i++) {
    bytes[i] = binary.charCodeAt(i)
  }
  return bytes.buffer
}

function formatSize(bytes) {
  if (!bytes) return ''
  const mb = bytes / (1024 * 1024)
  return mb >= 1 ? `${mb.toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`
}

function setSyncStatus(text) {
  syncStatusEl.textContent = text || ''
}

function showToast(text, buttonLabel = '', onAction = null, durationMs = 4500) {
  clearTimeout(toastTimer)
  syncToastText.textContent = text
  toastAction = onAction
  if (buttonLabel && onAction) {
    syncToastBtn.textContent = buttonLabel
    syncToastBtn.hidden = false
  } else {
    syncToastBtn.hidden = true
  }
  syncToast.hidden = false
  if (durationMs > 0) {
    toastTimer = setTimeout(() => {
      syncToast.hidden = true
      toastAction = null
    }, durationMs)
  }
}

function hideToast() {
  clearTimeout(toastTimer)
  syncToast.hidden = true
  toastAction = null
}

// ---------- Marcador exato (grifo na página) ----------
function supportsCssHighlight(doc) {
  const win = doc?.defaultView
  return Boolean(win?.CSS?.highlights && typeof win.Highlight === 'function')
}

function clearCssHighlightInDoc(doc) {
  try {
    doc?.defaultView?.CSS?.highlights?.delete('stop-mark')
  } catch {}
}

function clearAllCssHighlights() {
  for (const doc of loadedDocs.keys()) {
    clearCssHighlightInDoc(doc)
  }
}

function applyCssHighlightInDoc(doc, range) {
  if (!supportsCssHighlight(doc) || !range || range.collapsed) return false
  try {
    const win = doc.defaultView
    const cloned = range.cloneRange()
    win.CSS.highlights.set('stop-mark', new win.Highlight(cloned))
    return true
  } catch (err) {
    console.warn('Falha ao aplicar destaque CSS:', err)
    return false
  }
}

async function refreshCssStopHighlights() {
  clearAllCssHighlights()
  const cfi = currentStopMark?.cfi
  if (!cfi || !view) return
  try {
    const resolved = await view.resolveNavigation(cfi)
    if (!resolved) return
    for (const [doc, idx] of loadedDocs.entries()) {
      if (idx === resolved.index) {
        const range = typeof resolved.anchor === 'function' ? resolved.anchor(doc) : null
        if (range) applyCssHighlightInDoc(doc, range)
      }
    }
  } catch (err) {
    console.warn('Erro ao resolver posição do marcador:', err)
  }
}

function drawStopMark(rects, options = {}) {
  const color = options.color || '#d97706'
  const opacity = options.opacity ?? 0.34
  const g = document.createElementNS(SVG_NS, 'g')
  const list = Array.from(rects || [])
  if (!list.length) return g

  for (const r of list) {
    if (!r || r.width <= 0 || r.height <= 0) continue
    const rect = document.createElementNS(SVG_NS, 'rect')
    rect.setAttribute('x', r.left)
    rect.setAttribute('y', r.top)
    rect.setAttribute('width', r.width)
    rect.setAttribute('height', r.height)
    rect.setAttribute('rx', 2)
    rect.setAttribute('fill', color)
    rect.setAttribute('fill-opacity', opacity)
    g.appendChild(rect)
  }

  const first = list.find(r => r && r.height > 0)
  if (first) {
    const barX = Math.max(0, first.left - 3)
    const bar = document.createElementNS(SVG_NS, 'rect')
    bar.setAttribute('x', barX)
    bar.setAttribute('y', Math.max(0, first.top - 1))
    bar.setAttribute('width', 3)
    bar.setAttribute('height', first.height + 2)
    bar.setAttribute('rx', 1.5)
    bar.setAttribute('fill', color)

    const dot = document.createElementNS(SVG_NS, 'circle')
    dot.setAttribute('cx', barX + 1.5)
    dot.setAttribute('cy', Math.max(4, first.top - 2))
    dot.setAttribute('r', 3.5)
    dot.setAttribute('fill', color)

    g.append(bar, dot)
  }

  return g
}

function getCaretRangeAtPoint(doc, x, y) {
  if (typeof doc.caretRangeFromPoint === 'function') {
    return doc.caretRangeFromPoint(x, y)
  }
  if (typeof doc.caretPositionFromPoint === 'function') {
    const pos = doc.caretPositionFromPoint(x, y)
    if (!pos?.offsetNode) return null
    const r = doc.createRange()
    r.setStart(pos.offsetNode, pos.offset)
    r.collapse(true)
    return r
  }
  return null
}

function expandRangeToWord(doc, baseRange) {
  if (!baseRange) return null
  const node = baseRange.startContainer
  if (!node || node.nodeType !== Node.TEXT_NODE) return null
  const text = node.textContent || ''
  if (!text.trim()) return null

  let start = baseRange.startOffset
  let end = baseRange.startOffset
  if (start >= text.length) start = Math.max(0, text.length - 1)
  end = start

  const isWordChar = ch => ch && /[\p{L}\p{N}'’\-]/u.test(ch)
  if (!isWordChar(text[start]) && start > 0 && isWordChar(text[start - 1])) {
    start--
    end = start
  } else if (!isWordChar(text[start]) && start < text.length - 1 && isWordChar(text[start + 1])) {
    start++
    end = start
  }

  while (start > 0 && isWordChar(text[start - 1])) start--
  while (end < text.length && isWordChar(text[end])) end++

  if (end <= start) return null
  const wordRange = doc.createRange()
  wordRange.setStart(node, start)
  wordRange.setEnd(node, end)
  return wordRange
}

function findFirstTextRangeInElement(doc, el) {
  if (!el) return null
  const walker = doc.createTreeWalker(el, NodeFilter.SHOW_TEXT)
  let node
  while ((node = walker.nextNode())) {
    const txt = node.textContent || ''
    const match = txt.match(/[^\s]+/)
    if (match) {
      const start = txt.indexOf(match[0])
      const r = doc.createRange()
      r.setStart(node, start)
      r.setEnd(node, Math.min(txt.length, start + match[0].length))
      return r
    }
  }
  return null
}

function getTargetRangeFromClick(doc, e) {
  const caret = getCaretRangeAtPoint(doc, e.clientX, e.clientY)
  const wordRange = expandRangeToWord(doc, caret)
  if (wordRange) return wordRange
  const el = doc.elementFromPoint(e.clientX, e.clientY) || e.target
  return findFirstTextRangeInElement(doc, el)
}

function extractSnippet(range) {
  let text = range.toString().replace(/\s+/g, ' ').trim()
  if (text.length < 18 && range.startContainer.nodeType === Node.TEXT_NODE) {
    const full = range.startContainer.textContent || ''
    const s = Math.max(0, range.startOffset - 10)
    const e = Math.min(full.length, range.endOffset + 32)
    const snippet = full.slice(s, e).replace(/\s+/g, ' ').trim()
    if (snippet.length > text.length) {
      text = (s > 0 ? '…' : '') + snippet + (e < full.length ? '…' : '')
    }
  }
  return text.length > 52 ? text.slice(0, 49) + '…' : text
}

function updateStopUI() {
  if (currentStopMark?.cfi) {
    stopJumpBtn.textContent = currentStopMark.text ? `"${currentStopMark.text}"` : 'Ponto marcado'
    stopChipWrap.hidden = false
  } else {
    stopChipWrap.hidden = true
  }
}

async function applyStopMarkAnnotation(oldCfi, newCfi) {
  if (!view) return
  if (oldCfi) {
    try { await view.deleteAnnotation({ value: oldCfi }) } catch (err) {
      console.warn('Erro ao remover anotação anterior:', err)
    }
  }
  if (newCfi) {
    try { await view.addAnnotation({ value: newCfi }) } catch (err) {
      console.warn('Erro ao desenhar anotação:', err)
    }
  }
}

function hideSelectionPill() {
  pendingSelection = null
  markSelBtn.hidden = true
}

function setMarkMode(active) {
  markMode = Boolean(active)
  markBtn.classList.toggle('btn-active', markMode)
  markBtn.textContent = markMode ? 'Cancelar' : 'Marcar'
  for (const doc of loadedDocs.keys()) {
    try { doc.documentElement.style.cursor = markMode ? 'crosshair' : '' } catch {}
  }
  if (markMode) {
    hideSelectionPill()
    showToast('Toque na palavra ou linha onde parou.', '', null, 0)
  } else if (syncToastText.textContent === 'Toque na palavra ou linha onde parou.') {
    hideToast()
  }
}

async function setStopMarkFromRange(index, range, doc) {
  if (!view || !currentBookId || !range) return
  try {
    const clonedRange = range.cloneRange()
    const cfi = view.getCFI(index, clonedRange)
    if (!cfi) return
    const text = extractSnippet(clonedRange)
    const now = Date.now()
    const prevCfi = currentStopMark?.cfi || ''

    currentStopMark = { cfi, text, updatedAt: now }
    clearAllCssHighlights()
    applyCssHighlightInDoc(doc, clonedRange)
    await applyStopMarkAnnotation(prevCfi, cfi)
    updateStopUI()

    try { doc?.getSelection?.()?.removeAllRanges() } catch {}
    hideSelectionPill()

    const existing = await dbGet('meta', currentBookId)
    if (existing) {
      existing.stopCfi = cfi
      existing.stopText = text
      existing.stopUpdatedAt = now
      existing.lastCfi = cfi
      existing.updatedAt = now
      existing.lastOpenedAt = now
      await dbPut('meta', existing)

      if (isDriveConfigured()) {
        clearTimeout(pushTimer)
        pendingPushMeta = null
        pushProgressNow(existing)
      }
    }

    showToast(text ? `Marcado: "${text}"` : 'Ponto marcado.', '', null, 3000)
  } catch (err) {
    console.error('Erro ao marcar ponto:', err)
    showToast('Não foi possível marcar este trecho.', '', null, 3000)
  }
}

async function clearStopMark() {
  if (!currentBookId || !currentStopMark?.cfi) return
  const prevCfi = currentStopMark.cfi
  const now = Date.now()
  currentStopMark = null
  clearAllCssHighlights()
  await applyStopMarkAnnotation(prevCfi, '')
  updateStopUI()

  const existing = await dbGet('meta', currentBookId)
  if (existing) {
    existing.stopCfi = ''
    existing.stopText = ''
    existing.stopUpdatedAt = now
    await dbPut('meta', existing)

    if (isDriveConfigured()) {
      clearTimeout(pushTimer)
      pendingPushMeta = null
      pushProgressNow(existing)
    }
  }
  showToast('Marcador removido.', '', null, 2500)
}

async function jumpToStopMark() {
  if (!view || !currentStopMark?.cfi) return
  allowAutoJump = false
  isApplyingRemote = true
  try {
    await view.goTo(currentStopMark.cfi)
    await refreshCssStopHighlights()
  } catch (err) {
    console.warn('Erro ao ir ao marcador:', err)
  } finally {
    setTimeout(() => { isApplyingRemote = false }, 700)
  }
}

// ---------- API Google Drive (Apps Script) ----------
function updateDriveUI() {
  const configured = isDriveConfigured()
  syncBtn.hidden = !configured
  driveDisconnectBtn.hidden = !configured
  driveConfigBtn.textContent = configured ? 'Drive ✓' : 'Drive'
  libraryNote.textContent = configured
    ? 'Google Drive conectado. Livros baixados ficam disponíveis offline.'
    : 'Os livros ficam salvos apenas neste navegador. Clique em Drive para sincronizar.'
}

function setDriveStatus(text, isError = false) {
  driveConfigStatus.textContent = text || ''
  driveConfigStatus.classList.toggle('error', isError)
}

async function driveApi(payload, { keepalive = false } = {}) {
  if (!isDriveConfigured()) {
    throw new Error('Google Drive não configurado.')
  }
  const res = await fetch(syncConfig.url, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify({ ...payload, token: syncConfig.token }),
    redirect: 'follow',
    keepalive,
  })
  if (!res.ok) {
    throw new Error(`Erro HTTP ${res.status} ao comunicar com o Apps Script.`)
  }
  const data = await res.json()
  if (!data || !data.ok) {
    throw new Error(data?.error || 'Resposta inválida do Apps Script.')
  }
  return data
}

async function pushProgressNow(meta, { keepalive = false } = {}) {
  if (!isDriveConfigured() || !meta?.id || (!meta?.lastCfi && !meta?.stopUpdatedAt)) return
  try {
    setSyncStatus('Salvando…')
    const data = await driveApi({
      action: 'saveProgress',
      progress: {
        id: meta.id,
        driveId: meta.driveId || '',
        fileName: meta.fileName || '',
        title: meta.title || '',
        author: meta.author || '',
        lastCfi: meta.lastCfi || '',
        fraction: meta.fraction || 0,
        chapter: meta.chapter || '',
        updatedAt: meta.updatedAt || Date.now(),
        stopCfi: meta.stopCfi || '',
        stopText: meta.stopText || '',
        stopUpdatedAt: meta.stopUpdatedAt || 0,
      },
    }, { keepalive })

    if (data.record) {
      remoteProgressMap.set(data.record.id, data.record)
    }
    setSyncStatus('Nuvem OK')
  } catch (err) {
    console.warn('Falha ao salvar progresso na nuvem:', err)
    setSyncStatus('Offline')
  }
}

function scheduleCloudPush(meta) {
  if (!isDriveConfigured()) return
  pendingPushMeta = { ...meta }
  clearTimeout(pushTimer)
  pushTimer = setTimeout(() => {
    const toSend = pendingPushMeta
    pendingPushMeta = null
    if (toSend) pushProgressNow(toSend)
  }, 2500)
}

function flushPendingPush(keepalive = false) {
  if (!pendingPushMeta) return
  clearTimeout(pushTimer)
  const toSend = pendingPushMeta
  pendingPushMeta = null
  pushProgressNow(toSend, { keepalive })
}

async function applyRemoteLocation(id, remote) {
  const local = await dbGet('meta', id)
  if (!local || !remote?.lastCfi) return
  local.lastCfi = remote.lastCfi
  local.fraction = remote.fraction || 0
  local.chapter = remote.chapter || ''
  local.updatedAt = remote.updatedAt
  if (remote.driveId && !local.driveId) local.driveId = remote.driveId
  await dbPut('meta', local)

  if (view && currentBookId === id) {
    isApplyingRemote = true
    try {
      await view.goTo(remote.lastCfi)
      showToast(`Sincronizado (${Math.round((remote.fraction || 0) * 100)}%)`)
    } catch (err) {
      console.warn('Erro ao pular para posição sincronizada:', err)
    } finally {
      setTimeout(() => { isApplyingRemote = false }, 700)
    }
  }
}

async function reconcileCurrentBookProgress() {
  if (!currentBookId || !bookReady) return
  const remote = remoteProgressMap.get(currentBookId)
  const local = await dbGet('meta', currentBookId)
  if (!local) return

  const localTs = Number(local.updatedAt) || 0
  const remoteTs = Number(remote?.updatedAt) || 0
  const localStopTs = Number(local.stopUpdatedAt) || 0
  const remoteStopTs = Number(remote?.stopUpdatedAt) || 0

  let jumpedToRemoteStop = false
  if (remote && remoteStopTs > localStopTs) {
    const prevCfi = currentStopMark?.cfi || ''
    local.stopCfi = remote.stopCfi || ''
    local.stopText = remote.stopText || ''
    local.stopUpdatedAt = remoteStopTs
    await dbPut('meta', local)

    currentStopMark = local.stopCfi
      ? { cfi: local.stopCfi, text: local.stopText, updatedAt: remoteStopTs }
      : null
    await applyStopMarkAnnotation(prevCfi, currentStopMark?.cfi || '')
    await refreshCssStopHighlights()
    updateStopUI()

    if (local.stopCfi && local.stopCfi !== prevCfi) {
      jumpedToRemoteStop = true
      if (allowAutoJump) {
        isApplyingRemote = true
        try {
          await view.goTo(local.stopCfi)
          showToast('Sincronizado no ponto marcado')
        } catch {} finally {
          setTimeout(() => { isApplyingRemote = false }, 700)
        }
      } else {
        const snippet = local.stopText ? `"${local.stopText}"` : 'ponto marcado'
        showToast(`Outro aparelho marcou: ${snippet}`, 'Ir', () => {
          hideToast()
          jumpToStopMark()
        }, 10000)
      }
    }
  }

  if (!jumpedToRemoteStop && remote?.lastCfi && remoteTs > localTs + 2000 && remote.lastCfi !== local.lastCfi) {
    if (allowAutoJump) {
      await applyRemoteLocation(currentBookId, remote)
    } else {
      const pct = Math.round((remote.fraction || 0) * 100)
      showToast(
        `Outro aparelho parou em ${pct}%`,
        'Ir',
        () => {
          hideToast()
          applyRemoteLocation(currentBookId, remote)
        },
        10000
      )
    }
  } else if ((local.lastCfi && localTs > remoteTs + 2000) || localStopTs > remoteStopTs) {
    await pushProgressNow(local)
  }
}

async function syncWithDrive({ silent = false } = {}) {
  if (!isDriveConfigured() || isSyncing) return
  isSyncing = true
  syncBtn.disabled = true
  if (!silent) setDriveStatus('Sincronizando com o Google Drive…')
  setSyncStatus('Sincronizando…')

  try {
    const data = await driveApi({ action: 'list' })
    remoteFiles = Array.isArray(data.files) ? data.files : []
    remoteProgressMap = new Map()
    for (const p of (data.progress || [])) {
      if (p?.id) remoteProgressMap.set(p.id, p)
    }

    const localItems = await dbGetAll('meta')
    const remoteById = new Map(remoteFiles.map(f => [f.id, f]))
    for (const item of localItems) {
      const rFile = remoteById.get(item.id)
      if (rFile && item.driveId !== rFile.driveId) {
        item.driveId = rFile.driveId
        await dbPut('meta', item)
      }
    }

    setSyncStatus('Nuvem OK')
    if (!silent) {
      setDriveStatus(`Conectado (${data.folderName || 'Drive'}) • ${remoteFiles.length} arquivo(s)`)
    }

    await reconcileCurrentBookProgress()
    if (!libraryModal.hidden) await renderLibrary()
  } catch (err) {
    console.warn('Falha ao sincronizar com Drive:', err)
    setSyncStatus('Offline')
    if (!silent) setDriveStatus(err.message || 'Falha ao conectar.', true)
  } finally {
    isSyncing = false
    syncBtn.disabled = false
  }
}

function mergeRemoteIntoMeta(baseMeta, remoteProg) {
  let merged = { ...baseMeta }
  if (remoteProg?.lastCfi && (Number(remoteProg.updatedAt) || 0) > (Number(merged.updatedAt) || 0)) {
    merged = {
      ...merged,
      lastCfi: remoteProg.lastCfi,
      fraction: remoteProg.fraction || 0,
      chapter: remoteProg.chapter || '',
      updatedAt: Number(remoteProg.updatedAt) || 0,
    }
  }
  if (remoteProg && (Number(remoteProg.stopUpdatedAt) || 0) > (Number(merged.stopUpdatedAt) || 0)) {
    merged = {
      ...merged,
      stopCfi: remoteProg.stopCfi || '',
      stopText: remoteProg.stopText || '',
      stopUpdatedAt: Number(remoteProg.stopUpdatedAt) || 0,
    }
  }
  return merged
}

async function downloadAndOpenDriveBook(entry) {
  if (isDownloading) return
  isDownloading = true
  closeOverlays()
  showToast(`Baixando "${entry.title || entry.fileName}"…`, '', null, 0)

  try {
    const data = await driveApi({ action: 'download', driveId: entry.driveId })
    const buffer = base64ToArrayBuffer(data.base64)
    const mimeType = guessMimeType(data.fileName, data.mimeType)
    const file = new File([buffer], data.fileName, { type: mimeType })
    const id = `${data.fileName}__${data.size}`

    const existingLocal = await dbGet('meta', id)
    const remoteProg = remoteProgressMap.get(id)

    let chosenMeta = existingLocal || {
      id,
      driveId: data.driveId,
      title: remoteProg?.title || data.fileName,
      author: remoteProg?.author || '',
      fileName: data.fileName,
      size: data.size,
      lastCfi: null,
      fraction: 0,
      chapter: '',
      updatedAt: 0,
      stopCfi: '',
      stopText: '',
      stopUpdatedAt: 0,
      lastOpenedAt: Date.now(),
    }

    chosenMeta = mergeRemoteIntoMeta(chosenMeta, remoteProg)
    chosenMeta.driveId = data.driveId
    chosenMeta.lastOpenedAt = Date.now()

    await dbPut('files', { id, fileName: data.fileName, type: mimeType, data: buffer })
    await dbPut('meta', chosenMeta)

    hideToast()
    const { title, author } = await mountBook(file, id, chosenMeta)
    chosenMeta.title = title
    chosenMeta.author = author
    await dbPut('meta', chosenMeta)
  } catch (err) {
    console.error(err)
    hideToast()
    alert(`Erro ao baixar do Google Drive: ${err.message || err}`)
  } finally {
    isDownloading = false
  }
}

// ---------- Aparência e layout ----------
function buildReaderStyles() {
  const t = THEMES[settings.theme] || THEMES.sepia
  const family = FONT_FAMILIES[settings.fontFamily] || ''
  const fontRule = family
    ? `body, p, li, blockquote, h1, h2, h3, h4, h5, h6 { font-family: ${family} !important; }`
    : ''

  return `
    @namespace epub "http://www.idpf.org/2007/ops";
    html {
      color-scheme: ${t.scheme};
      font-size: ${settings.fontSize}% !important;
    }
    body {
      background: ${t.bg} !important;
      color: ${t.fg} !important;
      line-height: ${settings.lineHeight} !important;
    }
    ${fontRule}
    p, li, blockquote, dd, dt, td, th, figcaption {
      color: inherit !important;
      background-color: transparent !important;
    }
    a, a * {
      color: ${t.link} !important;
    }
    ::highlight(stop-mark) {
      background-color: ${t.markBg};
      color: inherit;
    }
  `
}

function applyThemeToUI() {
  document.documentElement.dataset.theme = settings.theme
  fontSizeValue.textContent = `${settings.fontSize}%`
  layoutBtn.textContent = settings.twoPages ? '2 págs' : '1 pág'

  for (const btn of themeGroup.querySelectorAll('.chip')) {
    btn.classList.toggle('active', btn.dataset.theme === settings.theme)
  }
  for (const btn of fontFamilyGroup.querySelectorAll('.chip')) {
    btn.classList.toggle('active', btn.dataset.font === settings.fontFamily)
  }
  for (const btn of lineHeightGroup.querySelectorAll('.chip')) {
    btn.classList.toggle('active', btn.dataset.lh === String(settings.lineHeight))
  }
}

function applyLayout() {
  if (!view?.renderer) return
  view.renderer.setAttribute('flow', 'paginated')
  view.renderer.setAttribute('max-column-count', settings.twoPages ? '2' : '1')
  view.renderer.setAttribute('max-inline-size', settings.twoPages ? '640px' : '760px')
  layoutBtn.textContent = settings.twoPages ? '2 págs' : '1 pág'
}

function applyReaderStyles() {
  applyThemeToUI()
  if (view?.renderer?.setStyles) {
    view.renderer.setStyles(buildReaderStyles())
  }
  if (currentStopMark?.cfi) {
    applyStopMarkAnnotation(currentStopMark.cfi, currentStopMark.cfi)
    refreshCssStopHighlights()
  }
}

// ---------- Painéis (Sumário, Biblioteca, Ajustes) ----------
function closeOverlays() {
  tocDrawer.hidden = true
  libraryModal.hidden = true
  settingsPanel.hidden = true
  backdrop.hidden = true
}

function openOverlay(el) {
  const wasOpen = !el.hidden
  closeOverlays()
  if (!wasOpen) {
    el.hidden = false
    backdrop.hidden = false
  }
}

// ---------- Sumário ----------
function renderToc() {
  tocList.innerHTML = ''
  const toc = view?.book?.toc
  if (!toc || !toc.length) {
    const empty = document.createElement('p')
    empty.className = 'empty-msg'
    empty.textContent = 'Este livro não possui sumário.'
    tocList.appendChild(empty)
    return
  }

  const addItems = (items, depth) => {
    for (const item of items) {
      const btn = document.createElement('button')
      btn.type = 'button'
      btn.className = 'toc-item'
      if (currentTocHref && item.href === currentTocHref) {
        btn.classList.add('active')
      }
      btn.style.paddingLeft = `${14 + depth * 16}px`
      btn.textContent = item.label?.trim() || 'Capítulo'
      btn.addEventListener('click', () => {
        if (item.href && view) {
          allowAutoJump = false
          isApplyingRemote = false
          view.goTo(item.href)
          closeOverlays()
        }
      })
      tocList.appendChild(btn)
      if (item.subitems?.length) addItems(item.subitems, depth + 1)
    }
  }

  addItems(toc, 0)
}

// ---------- Biblioteca (Local + Google Drive) ----------
async function renderLibrary() {
  libraryList.innerHTML = ''
  const localItems = await dbGetAll('meta')
  const merged = new Map()

  for (const item of localItems) {
    const remoteProg = remoteProgressMap.get(item.id)
    const bestFraction = (remoteProg && (remoteProg.updatedAt || 0) > (item.updatedAt || 0))
      ? (remoteProg.fraction || 0)
      : (item.fraction || 0)
    const bestUpdated = Math.max(Number(item.updatedAt) || 0, Number(remoteProg?.updatedAt) || 0)
    merged.set(item.id, {
      ...item,
      isLocal: true,
      isRemote: false,
      fraction: bestFraction,
      sortTime: Math.max(Number(item.lastOpenedAt) || 0, bestUpdated),
    })
  }

  for (const rf of remoteFiles) {
    const remoteProg = remoteProgressMap.get(rf.id)
    if (merged.has(rf.id)) {
      const existing = merged.get(rf.id)
      existing.isRemote = true
      existing.driveId = rf.driveId
    } else {
      merged.set(rf.id, {
        id: rf.id,
        driveId: rf.driveId,
        fileName: rf.fileName,
        size: rf.size,
        title: remoteProg?.title || rf.fileName,
        author: remoteProg?.author || '',
        fraction: remoteProg?.fraction || 0,
        isLocal: false,
        isRemote: true,
        sortTime: Math.max(Number(remoteProg?.updatedAt) || 0, Number(rf.modifiedAt) || 0),
      })
    }
  }

  const items = Array.from(merged.values()).sort((a, b) => (b.sortTime || 0) - (a.sortTime || 0))

  if (!items.length) {
    const empty = document.createElement('p')
    empty.className = 'empty-msg'
    empty.textContent = isDriveConfigured()
      ? 'Nenhum livro encontrado. Coloque arquivos EPUB na sua pasta do Drive ou clique em + Local.'
      : 'Nenhum livro salvo neste aparelho ainda.'
    libraryList.appendChild(empty)
    return
  }

  for (const item of items) {
    const card = document.createElement('div')
    card.className = 'library-item'
    if (item.id === currentBookId) card.classList.add('current')

    const infoBtn = document.createElement('button')
    infoBtn.type = 'button'
    infoBtn.className = 'library-info'

    const titleEl = document.createElement('div')
    titleEl.className = 'library-title'
    titleEl.textContent = item.title || item.fileName

    const metaEl = document.createElement('div')
    metaEl.className = 'library-meta'

    const badge = document.createElement('span')
    badge.className = `badge ${item.isLocal ? 'badge-local' : 'badge-cloud'}`
    badge.textContent = item.isLocal ? (item.isRemote ? 'Salvo • Drive' : 'Salvo') : 'Na nuvem'
    metaEl.appendChild(badge)

    const pct = Math.round((item.fraction || 0) * 100)
    const parts = []
    if (item.author) parts.push(item.author)
    if (item.isLocal || pct > 0) parts.push(`${pct}% lido`)
    else if (item.size) parts.push(formatSize(item.size))

    const textSpan = document.createElement('span')
    textSpan.textContent = parts.join(' • ')
    metaEl.appendChild(textSpan)

    infoBtn.append(titleEl, metaEl)
    infoBtn.addEventListener('click', () => {
      if (item.isLocal) {
        closeOverlays()
        if (item.id !== currentBookId) openStoredBook(item.id)
      } else {
        downloadAndOpenDriveBook(item)
      }
    })

    card.appendChild(infoBtn)

    if (item.isLocal) {
      const delBtn = document.createElement('button')
      delBtn.type = 'button'
      delBtn.className = 'btn btn-danger btn-sm'
      delBtn.textContent = 'Remover'
      delBtn.addEventListener('click', async () => {
        const msg = item.isRemote
          ? `Remover a cópia local de "${item.title || item.fileName}"? O arquivo continuará no seu Google Drive.`
          : `Remover "${item.title || item.fileName}" deste aparelho?`
        if (!confirm(msg)) return
        await dbDeleteBook(item.id)
        if (item.id === currentBookId) resetReader()
        await renderLibrary()
      })
      card.appendChild(delBtn)
    } else {
      const dlBtn = document.createElement('button')
      dlBtn.type = 'button'
      dlBtn.className = 'btn btn-secondary btn-sm'
      dlBtn.textContent = 'Baixar'
      dlBtn.addEventListener('click', () => downloadAndOpenDriveBook(item))
      card.appendChild(dlBtn)
    }

    libraryList.appendChild(card)
  }
}

// ---------- Leitor ----------
function resetReader() {
  setMarkMode(false)
  hideSelectionPill()
  clearAllCssHighlights()
  loadedDocs.clear()
  bookReady = false
  allowAutoJump = false
  isApplyingRemote = false
  pendingPushMeta = null
  clearTimeout(pushTimer)
  hideToast()
  if (view) {
    try { view.close() } catch {}
    view.remove()
    view = null
  }
  currentBookId = null
  currentTocHref = null
  currentStopMark = null
  updateStopUI()
  setLastBookId(null)
  bookTitle.textContent = 'Nenhum livro aberto'
  document.title = 'Leitor EPUB'
  chapterLabel.textContent = ''
  progressLabel.textContent = ''
  welcome.hidden = false
  prevBtn.hidden = true
  nextBtn.hidden = true
  tocBtn.disabled = true
  markBtn.disabled = true
  layoutBtn.disabled = true
}

const goPrev = () => {
  allowAutoJump = false
  isApplyingRemote = false
  hideSelectionPill()
  view?.goLeft()
}

const goNext = () => {
  allowAutoJump = false
  isApplyingRemote = false
  hideSelectionPill()
  view?.goRight()
}

const handleKeydown = e => {
  if (e.key === 'Escape') {
    if (markMode) setMarkMode(false)
    closeOverlays()
    return
  }
  if (!view || !backdrop.hidden) return
  if (e.target.tagName === 'BUTTON' || e.target.tagName === 'INPUT') return
  if (e.key === 'ArrowLeft') {
    goPrev()
  } else if (e.key === 'ArrowRight' || e.key === ' ') {
    e.preventDefault()
    goNext()
  }
}

function attachDocEvents(doc, index) {
  loadedDocs.set(doc, index)
  if (markMode) {
    try { doc.documentElement.style.cursor = 'crosshair' } catch {}
  }
  if (currentStopMark?.cfi) {
    refreshCssStopHighlights()
  }

  doc.addEventListener('keydown', handleKeydown)

  doc.addEventListener('click', e => {
    if (!markMode) return
    e.preventDefault()
    e.stopPropagation()

    const sel = doc.getSelection?.()
    let range = null
    if (sel && !sel.isCollapsed && sel.rangeCount && sel.toString().trim()) {
      range = sel.getRangeAt(0).cloneRange()
    } else {
      range = getTargetRangeFromClick(doc, e)
    }

    if (!range) {
      showToast('Toque diretamente sobre uma palavra do texto.', '', null, 2500)
      return
    }

    setMarkMode(false)
    setStopMarkFromRange(index, range, doc)
  }, true)

  doc.addEventListener('selectionchange', () => {
    clearTimeout(selTimer)
    selTimer = setTimeout(() => {
      if (markMode) {
        hideSelectionPill()
        return
      }
      const sel = doc.getSelection?.()
      if (!sel || sel.isCollapsed || !sel.rangeCount || !sel.toString().trim()) {
        hideSelectionPill()
        return
      }
      pendingSelection = { doc, index, range: sel.getRangeAt(0).cloneRange() }
      markSelBtn.hidden = false
    }, 250)
  })

  let startX = 0
  let startY = 0
  let startTime = 0

  doc.addEventListener('touchstart', e => {
    if (e.touches.length !== 1) return
    startX = e.touches[0].clientX
    startY = e.touches[0].clientY
    startTime = Date.now()
  }, { passive: true })

  doc.addEventListener('touchend', e => {
    if (!view || markMode || e.changedTouches.length !== 1) return
    const dx = e.changedTouches[0].clientX - startX
    const dy = e.changedTouches[0].clientY - startY
    const dt = Date.now() - startTime
    const selected = doc.getSelection?.()?.toString()
    if (!selected && dt < 500 && Math.abs(dx) > 55 && Math.abs(dx) > Math.abs(dy) * 1.5) {
      if (dx < 0) goNext()
      else goPrev()
    }
  }, { passive: true })
}

async function saveProgress(id, cfi, fraction, chapter) {
  const existing = await dbGet('meta', id)
  if (!existing) return
  if (existing.lastCfi === cfi) return
  existing.lastCfi = cfi
  existing.fraction = fraction
  existing.chapter = chapter
  existing.updatedAt = Date.now()
  existing.lastOpenedAt = existing.updatedAt
  await dbPut('meta', existing)
  if (isDriveConfigured()) {
    scheduleCloudPush(existing)
  }
}

async function mountBook(file, bookId, savedMeta) {
  setMarkMode(false)
  hideSelectionPill()
  clearAllCssHighlights()
  loadedDocs.clear()
  bookReady = false
  allowAutoJump = true
  isApplyingRemote = false
  if (view) {
    try { view.close() } catch {}
    view.remove()
  }

  currentStopMark = savedMeta?.stopCfi
    ? {
        cfi: savedMeta.stopCfi,
        text: savedMeta.stopText || '',
        updatedAt: Number(savedMeta.stopUpdatedAt) || 0,
      }
    : null

  view = document.createElement('foliate-view')
  viewerContainer.innerHTML = ''
  viewerContainer.appendChild(view)

  await view.open(file)

  view.addEventListener('load', e => {
    attachDocEvents(e.detail.doc, e.detail.index)
  })

  view.addEventListener('draw-annotation', e => {
    const { draw, annotation, doc, range } = e.detail
    const color = settings.theme === 'dark' ? '#fbbf24' : '#d97706'
    let hasCss = false
    if (doc && range && (!annotation?.value || annotation.value === currentStopMark?.cfi)) {
      hasCss = applyCssHighlightInDoc(doc, range)
    }
    const opacity = hasCss ? 0.001 : (settings.theme === 'dark' ? 0.36 : 0.3)
    draw(drawStopMark, { color, opacity })
  })

  view.addEventListener('create-overlay', async e => {
    const cfi = currentStopMark?.cfi
    if (!cfi || !view) return
    try {
      const resolved = await view.resolveNavigation(cfi)
      if (resolved?.index === e.detail.index) {
        await view.addAnnotation({ value: cfi })
        await refreshCssStopHighlights()
      }
    } catch (err) {
      console.warn('Erro ao restaurar marcador na página:', err)
    }
  })

  view.addEventListener('show-annotation', () => {
    if (!currentStopMark?.cfi || markMode) return
    const label = currentStopMark.text ? `Ponto marcado: "${currentStopMark.text}"` : 'Ponto marcado aqui'
    showToast(label, 'Remover', () => {
      hideToast()
      clearStopMark()
    }, 6000)
  })

  view.addEventListener('relocate', e => {
    const { cfi, fraction, tocItem } = e.detail
    const frac = fraction ?? 0
    const pct = Math.round(frac * 100)
    const chapter = tocItem?.label?.trim() || ''

    currentTocHref = tocItem?.href || null
    progressLabel.textContent = `${pct}%`
    chapterLabel.textContent = chapter

    if (bookReady && !isApplyingRemote && currentBookId && cfi) {
      saveProgress(currentBookId, cfi, frac, chapter).catch(() => {})
    }
  })

  applyLayout()
  applyReaderStyles()

  const hasNewerStop = savedMeta?.stopCfi &&
    (Number(savedMeta.stopUpdatedAt) || 0) >= (Number(savedMeta.updatedAt) || 0) - 2000
  const startCfi = hasNewerStop ? savedMeta.stopCfi : savedMeta?.lastCfi

  if (startCfi) {
    try {
      await view.init({ lastLocation: startCfi })
    } catch {
      await view.init({ showTextStart: false })
    }
  } else {
    await view.init({ showTextStart: false })
  }

  const title = formatLanguageMap(view.book.metadata?.title) || file.name
  const author = formatAuthor(view.book.metadata?.author)

  currentBookId = bookId
  bookReady = true
  setLastBookId(bookId)
  updateStopUI()

  bookTitle.textContent = title
  document.title = title

  welcome.hidden = true
  prevBtn.hidden = false
  nextBtn.hidden = false
  tocBtn.disabled = false
  markBtn.disabled = false
  layoutBtn.disabled = false

  if (currentStopMark?.cfi) {
    await applyStopMarkAnnotation('', currentStopMark.cfi)
    await refreshCssStopHighlights()
  }

  return { title, author }
}

async function importAndOpenBook(file) {
  try {
    closeOverlays()
    const id = makeBookId(file)
    const buffer = await file.arrayBuffer()
    const mimeType = guessMimeType(file.name, file.type)
    const existingMeta = await dbGet('meta', id)
    const remoteProg = remoteProgressMap.get(id)
    const remoteFile = remoteFiles.find(f => f.id === id)

    let chosenMeta = existingMeta || {
      id,
      driveId: remoteFile?.driveId || '',
      title: file.name,
      author: '',
      fileName: file.name,
      size: file.size,
      lastCfi: null,
      fraction: 0,
      chapter: '',
      updatedAt: 0,
      stopCfi: '',
      stopText: '',
      stopUpdatedAt: 0,
      lastOpenedAt: Date.now(),
    }

    chosenMeta = mergeRemoteIntoMeta(chosenMeta, remoteProg)

    const fileCopy = new File([buffer], file.name, { type: mimeType })
    const { title, author } = await mountBook(fileCopy, id, chosenMeta)

    await dbPut('files', { id, fileName: file.name, type: mimeType, data: buffer })
    await dbPut('meta', {
      ...chosenMeta,
      title,
      author,
      driveId: remoteFile?.driveId || chosenMeta.driveId || '',
      lastOpenedAt: Date.now(),
    })

    if (isDriveConfigured()) reconcileCurrentBookProgress().catch(() => {})
  } catch (err) {
    console.error(err)
    alert('Não foi possível abrir este arquivo. Aperte F12 e veja a aba Console.')
  }
}

async function openStoredBook(id) {
  try {
    const fileRecord = await dbGet('files', id)
    const meta = await dbGet('meta', id)
    if (!fileRecord || !meta) {
      setLastBookId(null)
      return
    }
    const mimeType = guessMimeType(fileRecord.fileName, fileRecord.type)
    const file = new File([fileRecord.data], fileRecord.fileName, { type: mimeType })
    await mountBook(file, id, meta)

    meta.lastOpenedAt = Date.now()
    await dbPut('meta', meta)
    if (isDriveConfigured()) reconcileCurrentBookProgress().catch(() => {})
  } catch (err) {
    console.error(err)
    alert('Não foi possível reabrir este livro salvo. Aperte F12 e veja a aba Console.')
  }
}

// ---------- Eventos da interface ----------
fileInput.addEventListener('change', e => {
  const file = e.target.files?.[0]
  if (file) importAndOpenBook(file)
  e.target.value = ''
})

prevBtn.addEventListener('click', goPrev)
nextBtn.addEventListener('click', goNext)

markBtn.addEventListener('click', () => {
  if (!view || !currentBookId) return
  if (pendingSelection?.range) {
    const { index, range, doc } = pendingSelection
    setStopMarkFromRange(index, range, doc)
    return
  }
  setMarkMode(!markMode)
})

markSelBtn.addEventListener('mousedown', e => e.preventDefault())
markSelBtn.addEventListener('click', () => {
  if (!pendingSelection?.range) return
  const { index, range, doc } = pendingSelection
  setStopMarkFromRange(index, range, doc)
})

stopJumpBtn.addEventListener('click', jumpToStopMark)
stopClearBtn.addEventListener('click', clearStopMark)

syncToastBtn.addEventListener('click', () => {
  if (typeof toastAction === 'function') toastAction()
})

layoutBtn.addEventListener('click', () => {
  settings.twoPages = !settings.twoPages
  saveSettings()
  applyLayout()
})

tocBtn.addEventListener('click', () => {
  renderToc()
  openOverlay(tocDrawer)
})
tocCloseBtn.addEventListener('click', closeOverlays)

libraryBtn.addEventListener('click', async () => {
  await renderLibrary()
  openOverlay(libraryModal)
  if (isDriveConfigured()) syncWithDrive({ silent: true })
})
libraryCloseBtn.addEventListener('click', closeOverlays)

syncBtn.addEventListener('click', () => syncWithDrive({ silent: false }))

driveConfigBtn.addEventListener('click', () => {
  const willOpen = driveConfigPanel.hidden
  driveConfigPanel.hidden = !willOpen
  if (willOpen) {
    driveUrlInput.value = syncConfig.url
    driveTokenInput.value = syncConfig.token
    setDriveStatus(isDriveConfigured() ? 'Conectado.' : 'Cole a URL /exec e a chave secreta do script.')
  }
})

driveSaveBtn.addEventListener('click', async () => {
  const url = driveUrlInput.value.trim()
  const token = driveTokenInput.value.trim()
  if (!url || !token) {
    setDriveStatus('Preencha a URL do Web App e a chave secreta.', true)
    return
  }
  syncConfig = { url, token }
  saveSyncConfig()
  driveSaveBtn.disabled = true
  try {
    setDriveStatus('Testando conexão…')
    const ping = await driveApi({ action: 'ping' })
    setDriveStatus(`Conectado à pasta "${ping.folderName}"!`)
    await syncWithDrive({ silent: false })
  } catch (err) {
    setDriveStatus(err.message || 'Não foi possível conectar.', true)
  } finally {
    driveSaveBtn.disabled = false
  }
})

driveDisconnectBtn.addEventListener('click', async () => {
  if (!confirm('Desconectar o Google Drive deste aparelho? Os livros já baixados continuarão aqui.')) return
  syncConfig = { url: '', token: '' }
  remoteFiles = []
  remoteProgressMap = new Map()
  saveSyncConfig()
  setSyncStatus('')
  setDriveStatus('Desconectado.')
  await renderLibrary()
})

settingsBtn.addEventListener('click', () => {
  openOverlay(settingsPanel)
})

backdrop.addEventListener('click', closeOverlays)

themeGroup.addEventListener('click', e => {
  const btn = e.target.closest('button[data-theme]')
  if (!btn) return
  settings.theme = btn.dataset.theme
  saveSettings()
  applyReaderStyles()
})

fontFamilyGroup.addEventListener('click', e => {
  const btn = e.target.closest('button[data-font]')
  if (!btn) return
  settings.fontFamily = btn.dataset.font
  saveSettings()
  applyReaderStyles()
})

lineHeightGroup.addEventListener('click', e => {
  const btn = e.target.closest('button[data-lh]')
  if (!btn) return
  settings.lineHeight = btn.dataset.lh
  saveSettings()
  applyReaderStyles()
})

fontDecBtn.addEventListener('click', () => {
  settings.fontSize = Math.max(75, settings.fontSize - 10)
  saveSettings()
  applyReaderStyles()
})

fontIncBtn.addEventListener('click', () => {
  settings.fontSize = Math.min(180, settings.fontSize + 10)
  saveSettings()
  applyReaderStyles()
})

document.addEventListener('keydown', handleKeydown)

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') flushPendingPush(true)
})
window.addEventListener('pagehide', () => flushPendingPush(true))

// ---------- Inicialização ----------
async function init() {
  applyThemeToUI()
  updateDriveUI()
  const lastId = getLastBookId()
  if (lastId) await openStoredBook(lastId)
  if (isDriveConfigured()) syncWithDrive({ silent: true })
}

init()

// ---------- Modo offline (Service Worker) ----------
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch(err => {
      console.warn('Falha ao registrar Service Worker:', err)
    })
  })
}

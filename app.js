import './view.js'

const DB_NAME = 'leitor-epub-db'
const DB_VERSION = 1
const SETTINGS_KEY = 'leitor-epub-settings'
const LAST_BOOK_KEY = 'leitor-epub-last-book'

const THEMES = {
  light: { scheme: 'light', bg: '#ffffff', fg: '#1f2328', link: '#1a56b0' },
  sepia: { scheme: 'light', bg: '#f4ecd8', fg: '#382e23', link: '#7c4a1d' },
  dark:  { scheme: 'dark',  bg: '#18181b', fg: '#d9d6d0', link: '#8ab4f8' },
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
const layoutBtn = document.getElementById('layout-btn')
const settingsBtn = document.getElementById('settings-btn')
const welcome = document.getElementById('welcome')
const viewerContainer = document.getElementById('viewer-container')
const prevBtn = document.getElementById('prev-btn')
const nextBtn = document.getElementById('next-btn')
const chapterLabel = document.getElementById('chapter-label')
const progressLabel = document.getElementById('progress-label')

const backdrop = document.getElementById('backdrop')
const tocDrawer = document.getElementById('toc-drawer')
const tocCloseBtn = document.getElementById('toc-close-btn')
const tocList = document.getElementById('toc-list')

const libraryModal = document.getElementById('library-modal')
const libraryCloseBtn = document.getElementById('library-close-btn')
const libraryList = document.getElementById('library-list')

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
let bookReady = false
let dbPromise = null
let settings = loadSettings()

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
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings))
  } catch {}
}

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
  const tx = db.transaction(storeName, 'readonly')
  return idbRequest(tx.objectStore(storeName).get(key))
}

async function dbGetAll(storeName) {
  const db = await openDB()
  const tx = db.transaction(storeName, 'readonly')
  return idbRequest(tx.objectStore(storeName).getAll())
}

async function dbPut(storeName, value) {
  const db = await openDB()
  const tx = db.transaction(storeName, 'readwrite')
  return idbRequest(tx.objectStore(storeName).put(value))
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

// ---------- Biblioteca ----------
async function renderLibrary() {
  libraryList.innerHTML = ''
  const items = (await dbGetAll('meta')).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))

  if (!items.length) {
    const empty = document.createElement('p')
    empty.className = 'empty-msg'
    empty.textContent = 'Nenhum livro salvo neste aparelho ainda.'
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

    const pct = Math.round((item.fraction || 0) * 100)
    const parts = []
    if (item.author) parts.push(item.author)
    parts.push(`${pct}% lido`)
    const metaEl = document.createElement('div')
    metaEl.className = 'library-meta'
    metaEl.textContent = parts.join(' • ')

    infoBtn.append(titleEl, metaEl)
    infoBtn.addEventListener('click', () => {
      closeOverlays()
      if (item.id !== currentBookId) openStoredBook(item.id)
    })

    const delBtn = document.createElement('button')
    delBtn.type = 'button'
    delBtn.className = 'btn btn-danger btn-sm'
    delBtn.textContent = 'Excluir'
    delBtn.addEventListener('click', async () => {
      if (!confirm(`Remover "${item.title || item.fileName}" da biblioteca?`)) return
      await dbDeleteBook(item.id)
      if (item.id === currentBookId) resetReader()
      await renderLibrary()
    })

    card.append(infoBtn, delBtn)
    libraryList.appendChild(card)
  }
}

// ---------- Leitor ----------
function resetReader() {
  bookReady = false
  if (view) {
    try { view.close() } catch {}
    view.remove()
    view = null
  }
  currentBookId = null
  currentTocHref = null
  setLastBookId(null)
  bookTitle.textContent = 'Nenhum livro aberto'
  document.title = 'Leitor EPUB'
  chapterLabel.textContent = ''
  progressLabel.textContent = ''
  welcome.hidden = false
  prevBtn.hidden = true
  nextBtn.hidden = true
  tocBtn.disabled = true
  layoutBtn.disabled = true
}

const handleKeydown = e => {
  if (e.key === 'Escape') {
    closeOverlays()
    return
  }
  if (!view || !backdrop.hidden) return
  if (e.target.tagName === 'BUTTON' || e.target.tagName === 'INPUT') return
  if (e.key === 'ArrowLeft') {
    view.goLeft()
  } else if (e.key === 'ArrowRight' || e.key === ' ') {
    e.preventDefault()
    view.goRight()
  }
}

function attachDocEvents(doc) {
  doc.addEventListener('keydown', handleKeydown)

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
    if (!view || e.changedTouches.length !== 1) return
    const dx = e.changedTouches[0].clientX - startX
    const dy = e.changedTouches[0].clientY - startY
    const dt = Date.now() - startTime
    const selected = doc.getSelection?.()?.toString()
    if (!selected && dt < 500 && Math.abs(dx) > 55 && Math.abs(dx) > Math.abs(dy) * 1.5) {
      if (dx < 0) view.goRight()
      else view.goLeft()
    }
  }, { passive: true })
}

async function saveProgress(id, cfi, fraction, chapter) {
  const existing = await dbGet('meta', id)
  if (!existing) return
  existing.lastCfi = cfi
  existing.fraction = fraction
  existing.chapter = chapter
  existing.updatedAt = Date.now()
  await dbPut('meta', existing)
}

async function mountBook(file, bookId, savedMeta) {
  bookReady = false
  if (view) {
    try { view.close() } catch {}
    view.remove()
  }

  view = document.createElement('foliate-view')
  viewerContainer.innerHTML = ''
  viewerContainer.appendChild(view)

  await view.open(file)

  view.addEventListener('load', e => {
    attachDocEvents(e.detail.doc)
  })

  view.addEventListener('relocate', e => {
    const { cfi, fraction, tocItem } = e.detail
    const frac = fraction ?? 0
    const pct = Math.round(frac * 100)
    const chapter = tocItem?.label?.trim() || ''

    currentTocHref = tocItem?.href || null
    progressLabel.textContent = `${pct}%`
    chapterLabel.textContent = chapter

    if (bookReady && currentBookId && cfi) {
      saveProgress(currentBookId, cfi, frac, chapter).catch(() => {})
    }
  })

  applyLayout()
  applyReaderStyles()

  if (savedMeta?.lastCfi) {
    try {
      await view.init({ lastLocation: savedMeta.lastCfi })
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

  bookTitle.textContent = title
  document.title = title

  welcome.hidden = true
  prevBtn.hidden = false
  nextBtn.hidden = false
  tocBtn.disabled = false
  layoutBtn.disabled = false

  return { title, author }
}

async function importAndOpenBook(file) {
  try {
    closeOverlays()
    const id = makeBookId(file)
    const buffer = await file.arrayBuffer()
    const existingMeta = await dbGet('meta', id)
    const fileCopy = new File([buffer], file.name, { type: file.type || 'application/epub+zip' })

    const { title, author } = await mountBook(fileCopy, id, existingMeta)

    await dbPut('files', {
      id,
      fileName: file.name,
      type: file.type || 'application/epub+zip',
      data: buffer,
    })

    await dbPut('meta', {
      id,
      title,
      author,
      fileName: file.name,
      size: file.size,
      lastCfi: existingMeta?.lastCfi || null,
      fraction: existingMeta?.fraction || 0,
      chapter: existingMeta?.chapter || '',
      updatedAt: Date.now(),
    })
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
    const file = new File([fileRecord.data], fileRecord.fileName, {
      type: fileRecord.type || 'application/epub+zip',
    })
    await mountBook(file, id, meta)
    meta.updatedAt = Date.now()
    await dbPut('meta', meta)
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

prevBtn.addEventListener('click', () => view?.goLeft())
nextBtn.addEventListener('click', () => view?.goRight())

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
})
libraryCloseBtn.addEventListener('click', closeOverlays)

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

// ---------- Inicialização ----------
applyThemeToUI()
const lastId = getLastBookId()
if (lastId) openStoredBook(lastId)
// ---------- Modo offline (Service Worker) ----------
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch(err => {
      console.warn('Falha ao registrar Service Worker:', err)
    })
  })
}

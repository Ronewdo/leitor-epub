import './foliate-js/view.js'

const fileInput = document.getElementById('file-input')
const bookTitle = document.getElementById('book-title')
const layoutBtn = document.getElementById('layout-btn')
const welcome = document.getElementById('welcome')
const viewerContainer = document.getElementById('viewer-container')
const prevBtn = document.getElementById('prev-btn')
const nextBtn = document.getElementById('next-btn')
const chapterLabel = document.getElementById('chapter-label')
const progressLabel = document.getElementById('progress-label')

let view = null
let twoPages = true

const formatLanguageMap = x => {
  if (!x) return ''
  if (typeof x === 'string') return x
  const keys = Object.keys(x)
  return x[keys[0]] || ''
}

const applyLayout = () => {
  if (!view?.renderer) return
  view.renderer.setAttribute('flow', 'paginated')
  view.renderer.setAttribute('max-column-count', twoPages ? '2' : '1')
  view.renderer.setAttribute('max-inline-size', twoPages ? '600px' : '760px')
  layoutBtn.textContent = twoPages ? 'Modo: 2 páginas' : 'Modo: 1 página'
}

const handleKeydown = e => {
  if (!view) return
  if (e.target.tagName === 'BUTTON' || e.target.tagName === 'INPUT') return
  if (e.key === 'ArrowLeft') {
    view.goLeft()
  } else if (e.key === 'ArrowRight' || e.key === ' ') {
    e.preventDefault()
    view.goRight()
  }
}

const openBook = async file => {
  try {
    if (view) {
      view.close()
      view.remove()
    }

    view = document.createElement('foliate-view')
    viewerContainer.innerHTML = ''
    viewerContainer.appendChild(view)

    await view.open(file)

    view.addEventListener('load', e => {
      e.detail.doc.addEventListener('keydown', handleKeydown)
    })

    view.addEventListener('relocate', e => {
      const { fraction, tocItem } = e.detail
      const pct = Math.round((fraction ?? 0) * 100)
      progressLabel.textContent = `${pct}%`
      chapterLabel.textContent = tocItem?.label?.trim() || ''
    })

    applyLayout()

    if (view.renderer.setStyles) {
      view.renderer.setStyles(`
        @namespace epub "http://www.idpf.org/2007/ops";
        html {
          color-scheme: light;
          background: #f6f1e7;
          color: #2c2620;
        }
        body {
          line-height: 1.6 !important;
        }
      `)
    }

    await view.init({ showTextStart: false })

    const title = formatLanguageMap(view.book.metadata?.title) || file.name
    bookTitle.textContent = title
    document.title = title

    welcome.hidden = true
    prevBtn.hidden = false
    nextBtn.hidden = false
    layoutBtn.disabled = false
  } catch (err) {
    console.error(err)
    alert('Não foi possível abrir este arquivo. Aperte F12 e veja a aba Console.')
  }
}

fileInput.addEventListener('change', e => {
  const file = e.target.files?.[0]
  if (file) openBook(file)
  e.target.value = ''
})

prevBtn.addEventListener('click', () => view?.goLeft())
nextBtn.addEventListener('click', () => view?.goRight())

layoutBtn.addEventListener('click', () => {
  twoPages = !twoPages
  applyLayout()
})

document.addEventListener('keydown', handleKeydown)

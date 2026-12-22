import type { Pager, PagerState } from '@gbe/reader-dom'
import './page-controls.css'

const SVG = 'http://www.w3.org/2000/svg'
const RIBBON_WIDTH = 10
const RIBBON_NOTCH = 6
const RIBBON_MIN = 28

interface PageControlsOptions {
  nextChapter?: () => void
}

function ribbonPath(length: number): string {
  return `M0 ${-length}H${RIBBON_WIDTH}V0L${RIBBON_WIDTH / 2} ${-RIBBON_NOTCH}L0 0Z`
}

export function mountPageControls(host: HTMLElement, body: HTMLElement, options: PageControlsOptions) {
  const doc = host.ownerDocument
  const bar = doc.createElement('div')
  bar.className = 'gbe-pages'
  const button = (text: string, name: string) => {
    const control = doc.createElement('button')
    control.type = 'button'
    control.className = `gbe-button ${name}`
    const label = doc.createTextNode(text)
    control.appendChild(label)
    bar.appendChild(control)
    return { control, label }
  }
  const back = button('Назад', 'gbe-page-back')
  const count = doc.createElement('p')
  count.className = 'gbe-page-count'
  count.setAttribute('role', 'status')
  const text = doc.createTextNode('')
  count.appendChild(text)
  bar.appendChild(count)
  const forward = button('Дальше', 'gbe-page-next')
  body.after(bar)

  const ribbon = doc.createElementNS(SVG, 'svg')
  ribbon.setAttribute('class', 'gbe-ribbon')
  ribbon.setAttribute('aria-hidden', 'true')
  ribbon.setAttribute('focusable', 'false')
  const strip = doc.createElementNS(SVG, 'path')
  ribbon.appendChild(strip)
  host.prepend(ribbon)

  let pager: Pager | null = null
  let finished = false

  function refresh(state: PagerState): void {
    finished = state.finished
    const last = state.page === state.pageCount - 1
    host.classList.toggle('is-last-page', last)
    back.control.disabled = state.page === 0
    const label = `${state.page + 1} из ${state.pageCount}`
    if (text.data !== label) {
      text.data = label
      count.setAttribute('aria-label', `Страница ${label}`)
    }
    const caption = finished && options.nextChapter ? 'Следующая глава' : 'Дальше'
    if (forward.label.data !== caption) forward.label.data = caption
    const hidden = finished && !options.nextChapter
    if (hidden && doc.activeElement === forward.control) host.focus({ preventScroll: true })
    forward.control.hidden = hidden
    const room = ribbon.clientHeight
    if (room === 0) return
    const length = Math.max(RIBBON_MIN, Math.round(room * (state.page + 1) / state.pageCount))
    strip.setAttribute('d', ribbonPath(room))
    strip.setAttribute('transform', `translate(0 ${length})`)
  }

  back.control.addEventListener('click', event => {
    event.stopPropagation()
    pager?.previous()
  })
  forward.control.addEventListener('click', event => {
    event.stopPropagation()
    if (host.getAttribute('aria-busy') === 'true') return
    if (finished) options.nextChapter?.()
    else pager?.next()
  })

  return {
    refresh,
    height: () => bar.offsetHeight,
    attach(next: Pager) {
      pager = next
      refresh(next.getState())
    },
    dispose() {
      host.classList.remove('is-last-page')
      ribbon.remove()
      bar.remove()
    },
  }
}

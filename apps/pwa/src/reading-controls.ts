import type { PacingController, PacingState, RenderedChapter } from '@gbe/reader-dom'
import './reading-controls.css'

function stopInput(event: Event): void {
  event.stopPropagation()
}

function onKey(event: KeyboardEvent): void {
  if (event.key !== 'Enter' && event.key !== ' ') return
  event.stopPropagation()
  if (event.repeat) event.preventDefault()
}

function focusBlock(block: HTMLElement): void {
  const temporary = !block.hasAttribute('tabindex')
  if (temporary) block.tabIndex = -1
  block.focus({ preventScroll: true })
  if (temporary) block.removeAttribute('tabindex')
}

export function mountReadingControls(host: HTMLElement, rendered: RenderedChapter, pacing: PacingController) {
  const doc = host.ownerDocument
  const events = new AbortController()
  const { signal } = events
  const row = doc.createElement('div')
  row.className = 'gbe-reading-step'
  const next = doc.createElement('button')
  next.type = 'button'
  next.className = 'gbe-button'
  const label = doc.createTextNode('')
  next.appendChild(label)
  row.appendChild(next)
  const navigation = host.querySelector<HTMLElement>(':scope > nav.gbe-toolbar')
  const skip = navigation ? doc.createElement('button') : null
  if (skip && navigation) {
    skip.type = 'button'
    skip.className = 'gbe-button gbe-reading-skip'
    skip.appendChild(doc.createTextNode('Перейти к кнопкам смены главы'))
    skip.addEventListener('click', event => {
      event.stopPropagation()
      navigation.querySelector('button')?.focus()
    }, { signal })
    host.prepend(skip)
  }
  host.insertBefore(row, navigation)

  let state = pacing.getState()
  let boundary: HTMLElement | null = null
  let observer: IntersectionObserver | null = null

  function onBoundary(entries: IntersectionObserverEntry[]): void {
    if (signal.aborted) return
    for (const entry of entries) {
      if (entry.target !== boundary) continue
      row.hidden = !entry.isIntersecting || entry.intersectionRatio <= 0
    }
  }

  function refresh(current: PacingState): void {
    state = current
    const complete = !current.tempoActive && current.revealedBlocks >= current.totalBlocks
    const flowing = current.effectivePace === 'flow'
    const target = flowing && !complete ? rendered.blocks[current.revealedBlocks] ?? null : null
    const text = current.tempoActive ? 'Следующее слово' : flowing ? 'Продолжить чтение' : 'Следующий абзац'
    if (label.data !== text) label.data = text
    if (target !== boundary) {
      observer?.disconnect()
      boundary = target
      if (target && typeof IntersectionObserver !== 'undefined') {
        observer ??= new IntersectionObserver(onBoundary, { threshold: [0, 0.01] })
        row.hidden = true
        observer.observe(target)
      }
    }
    if (!target || !observer) row.hidden = complete
  }

  function advance(event: MouseEvent): void {
    event.stopPropagation()
    if (row.hidden || host.getAttribute('aria-busy') === 'true') return
    const target = state.tempoActive ? state.revealedBlocks - 1 : state.revealedBlocks
    const hadFocus = doc.activeElement === next
    if (!pacing.advance()) return
    const block = rendered.blocks[target]
    if (!block?.isConnected) return
    if (hadFocus && row.hidden) focusBlock(block)
    block.scrollIntoView({ block: 'nearest', behavior: 'instant' })
  }

  next.addEventListener('click', advance, { signal })
  next.addEventListener('keydown', onKey, { signal })
  for (const type of ['wheel', 'touchstart', 'touchend']) {
    next.addEventListener(type, stopInput, { passive: true, signal })
  }
  refresh(state)
  return {
    refresh,
    dispose() {
      events.abort()
      observer?.disconnect()
      skip?.remove()
      row.remove()
    },
  }
}

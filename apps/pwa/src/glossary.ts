import type { RenderedChapter } from '@gbe/reader-dom'
import type { ReaderGlossary } from './ir-decode.ts'
import './glossary.css'

let definitionId = 0

export function attachGlossary(
  rendered: RenderedChapter, glossary: ReaderGlossary | undefined, decoderEnabled: boolean,
  onOpen?: (blockId: string) => void,
): () => void {
  if (!glossary) return () => undefined
  const doc = rendered.container.ownerDocument
  const tip = doc.createElement('span')
  tip.className = 'gbe-definition'
  tip.id = 'gbe-definition-' + ++definitionId
  tip.setAttribute('role', 'note')
  tip.setAttribute('data-gbe-annotation', 'glossary')
  const words = new Map<HTMLElement, ReaderGlossary['entries'][number]>()
  const blocks = new WeakMap<HTMLElement, string>()
  let active: HTMLElement | null = null

  function close() {
    if (!active) return
    active.setAttribute('aria-expanded', 'false')
    active.removeAttribute('aria-controls')
    active.removeAttribute('aria-describedby')
    tip.remove()
    tip.replaceChildren()
    active = null
  }

  function toggle(target: HTMLElement) {
    const previous = active
    close()
    if (previous === target) return
    const entry = words.get(target)
    if (!entry) return
    active = target
    tip.appendChild(doc.createTextNode(entry.meaning))
    if (decoderEnabled && entry.origin) {
      const origin = doc.createElement('span')
      origin.className = 'gbe-definition-origin'
      origin.appendChild(doc.createTextNode('Происхождение слова — ' + entry.origin))
      tip.appendChild(origin)
    }
    target.after(tip)
    target.setAttribute('aria-expanded', 'true')
    target.setAttribute('aria-controls', tip.id)
    target.setAttribute('aria-describedby', tip.id)
    const id = blocks.get(target)
    if (id) onOpen?.(id)
  }

  function onClick(event: MouseEvent) {
    event.stopPropagation()
    toggle(event.currentTarget as HTMLElement)
  }

  function onKey(event: KeyboardEvent) {
    if (event.key !== 'Enter' && event.key !== ' ' && event.key !== 'Escape') return
    event.stopPropagation()
    event.preventDefault()
    if (event.repeat) return
    if (event.key === 'Escape') close()
    else toggle(event.currentTarget as HTMLElement)
  }

  function stop(event: Event) {
    event.stopPropagation()
  }

  function dismiss(event: Event) {
    const target = event.target as Node | null
    if (active && !active.contains(target) && !tip.contains(target)) close()
  }

  const controller = new AbortController()
  const signal = controller.signal
  for (const [index, block] of rendered.blocks.entries()) {
    for (const word of block.querySelectorAll<HTMLElement>('.gbe-word[data-word]')) {
      const entry = glossary.entries[Number(word.getAttribute('data-word'))]
      if (!entry) continue
      words.set(word, entry)
      const id = rendered.blockIds[index]
      if (id) blocks.set(word, id)
      word.setAttribute('role', 'button')
      word.setAttribute('aria-expanded', 'false')
      word.tabIndex = 0
      word.addEventListener('keydown', onKey, { signal })
      word.addEventListener('click', onClick, { signal })
      word.addEventListener('touchstart', stop, { passive: true, signal })
      word.addEventListener('touchend', stop, { passive: true, signal })
    }
  }
  tip.addEventListener('click', stop, { signal })
  tip.addEventListener('touchstart', stop, { passive: true, signal })
  tip.addEventListener('touchend', stop, { passive: true, signal })
  doc.addEventListener('click', dismiss, { capture: true, signal })
  doc.addEventListener('focusin', dismiss, { signal })

  return () => {
    controller.abort()
    close()
    for (const word of words.keys()) {
      word.removeAttribute('role')
      word.removeAttribute('aria-expanded')
      word.removeAttribute('tabindex')
    }
    words.clear()
  }
}

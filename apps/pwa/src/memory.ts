import { isBlockId, MAX_CARDS, OP_CARD } from '@gbe/format'
import type { CompiledChapter, Highlight, ReaderSnapshot, ResolvedChapter, SaveFile } from '@gbe/format'
import { renderChapter, type RenderedChapter } from '@gbe/reader-dom'
import type { PwaMeta } from './ir-decode.ts'
import './memory.css'

const RECAP_PAUSE_MS = 3 * 24 * 60 * 60 * 1000
const MAX_HIGHLIGHTS = 4096
const CARD_STYLES = new Set(['card-facts', 'card-documents', 'card-edits', 'card-distill'])
const DECORATIONS = '.gbe-face,.gbe-sr-only,.gbe-ghost,button,.gbe-memory-toggle,.gbe-lock,.gbe-glossary-note'

interface MemoryInput {
  chapter: CompiledChapter
  resolved: ResolvedChapter
  meta: PwaMeta
  snapshot: ReaderSnapshot
  partStart: boolean
  previousOpen: number
  now: number
}

export interface MemoryView {
  recap: ResolvedChapter | null
  endSummary?: ResolvedChapter | null
  styles: Map<string, string>
}

interface MemoryMount {
  memory: MemoryView
  rendered: RenderedChapter
  screenReaderMode: boolean
  getSave(): SaveFile
  onHighlights(highlights: Highlight[]): void
  onSkipRecap(): void
}

export function prepareMemory(input: MemoryInput): MemoryView {
  const { chapter, resolved, meta, snapshot, partStart, previousOpen, now } = input
  const showRecap = partStart || (previousOpen > 0 && now - previousOpen >= RECAP_PAUSE_MS)
  const cards = new Map<number, string>()
  let distill = false
  for (let i = 0; i < meta.deck.cards.length && i < MAX_CARDS; i++) {
    const style = meta.deck.cards[i]?.presentationClass
    if (!style || !CARD_STYLES.has(style) || (snapshot.cards & (1 << i)) === 0) continue
    cards.set(i, style)
    if (style === 'card-distill') distill = true
  }
  function styleFor(when?: number) {
    const expression = when === undefined ? undefined : chapter.exprs[when]
    return expression?.length === 2 && expression[0] === OP_CARD ? cards.get(expression[1]!) : undefined
  }
  const styles = new Map<string, string>()
  const sources = new Map(chapter.blocks.map(block => [block.id, block]))
  for (const mod of chapter.mods) {
    const style = styleFor(mod.when)
    for (const block of mod.blocks ?? []) {
      sources.set(block.id, block)
      if (style) styles.set(block.id, style)
    }
  }
  const reminders: ResolvedChapter['blocks'] = []
  const ending: ResolvedChapter['blocks'] = []
  let hasInlineSummary = false
  let count = 0
  for (const block of resolved.blocks) {
    const source = sources.get(block.id)
    if (distill && source?.optional && !block.core) continue
    const style = styleFor(source?.runs[0]?.when)
    if (source && style && source.runs.every(run => styleFor(run.when) === style)) styles.set(block.id, style)
    const dedicated = distill && styles.get(block.id) === 'card-distill'
    if (block.kind === 'recap' && !block.core) {
      if (dedicated) ending.push(block)
      else if (showRecap || distill) reminders.push(block)
      continue
    }
    if (dedicated) hasInlineSummary = true
    resolved.blocks[count++] = block
  }
  resolved.blocks.length = count
  resolved.blockCount = count
  const summary = ending.length || showRecap || hasInlineSummary ? ending : reminders
  return {
    recap: showRecap && reminders.length ? { ...resolved, blocks: reminders, blockCount: reminders.length } : null,
    endSummary: distill && summary.length ? { ...resolved, blocks: summary, blockCount: summary.length } : null,
    styles,
  }
}

function button(text: string, action: () => void) {
  const control = document.createElement('button')
  control.className = 'gbe-button'
  control.type = 'button'
  control.appendChild(document.createTextNode(text))
  control.addEventListener('click', action)
  return control
}

function stopPacing(event: Event) {
  event.stopPropagation()
}

function isolate(node: HTMLElement) {
  for (const type of ['click', 'keydown', 'wheel', 'touchstart', 'touchend']) node.addEventListener(type, stopPacing)
}

function mountRecap(options: MemoryMount) {
  const { memory, rendered, screenReaderMode } = options
  if (!memory.recap) return null
  const section = document.createElement('section')
  section.className = 'gbe-recap'
  section.setAttribute('aria-label', 'Пересказ')
  const body = document.createElement('div')
  renderChapter(body, memory.recap, { screenReaderMode, virtualizeAboveBlocks: memory.recap.blockCount })
  const position = options.getSave().position
  function skip() {
    section.remove()
    const index = position ? rendered.blockIds.indexOf(position.block) : -1
    if (index >= 0) rendered.mountWindow(index)
    const target = rendered.blocks[Math.max(0, index)] ?? rendered.container
    target.tabIndex = -1
    target.focus({ preventScroll: true })
    options.onSkipRecap()
    target.scrollIntoView({ block: 'start' })
  }
  section.append(button('Пропустить пересказ', skip), body, button('Продолжить чтение', skip))
  isolate(section)
  return section
}

function mountEndSummary(options: MemoryMount, signal: AbortSignal) {
  const chapter = options.memory.endSummary
  if (!chapter) return null
  const doc = options.rendered.container.ownerDocument
  const section = doc.createElement('details')
  section.className = 'gbe-recap gbe-end-summary'
  section.hidden = true
  const title = doc.createElement('summary')
  title.appendChild(doc.createTextNode('Сводка главы'))
  const body = doc.createElement('div')
  const close = button('Свернуть сводку', () => {
    section.open = false
    title.focus()
  })
  section.append(title, body, close)
  isolate(section)
  section.addEventListener('toggle', () => {
    if (!section.open || section.hidden) {
      body.replaceChildren()
      return
    }
    renderChapter(body, chapter, {
      doc,
      screenReaderMode: options.screenReaderMode,
      virtualizeAboveBlocks: chapter.blockCount,
    })
  }, { signal })
  return section
}

function contentNodes(block: HTMLElement) {
  const walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT)
  const nodes: Text[] = []
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (!node.parentElement?.closest(DECORATIONS) && node.nodeValue) nodes.push(node as Text)
  }
  return nodes
}

function boundary(nodes: Text[], range: Range, start: boolean) {
  const edge = range.cloneRange()
  edge.collapse(start)
  let offset = 0
  for (const node of nodes) {
    if (edge.startContainer === node) return offset + edge.startOffset
    if (edge.comparePoint(node, node.length) > 0) break
    offset += node.length
  }
  return offset
}

function blockOf(node: Node) {
  return (node instanceof Element ? node : node.parentElement)?.closest<HTMLElement>('.gbe-block')
}

function selectionRange(rendered: RenderedChapter): Highlight | null {
  const selection = document.getSelection()
  if (!selection || selection.rangeCount !== 1 || selection.isCollapsed) return null
  const range = selection.getRangeAt(0)
  const element = blockOf(range.startContainer)
  const block = element?.dataset['blockId']
  if (!element || !block || !isBlockId(block) || rendered.elementById.get(block) !== element ||
      blockOf(range.endContainer) !== element) return null
  const nodes = contentNodes(element)
  const start = boundary(nodes, range, true)
  const end = boundary(nodes, range, false)
  return end > start ? { block, start, end } : null
}

function markText(element: HTMLElement, ranges: Highlight[]) {
  const nodes = contentNodes(element)
  let size = 0
  for (const node of nodes) size += node.length
  ranges.sort((a, b) => a.start - b.start)
  const merged: Highlight[] = []
  for (const range of ranges) {
    if (!Number.isSafeInteger(range.start) || !Number.isSafeInteger(range.end) ||
        range.start < 0 || range.end <= range.start || range.end > size) continue
    const previous = merged.at(-1)
    if (previous && range.start <= previous.end) previous.end = Math.max(previous.end, range.end)
    else merged.push({ ...range })
  }
  let offset = size
  let index = merged.length - 1
  for (let i = nodes.length - 1; i >= 0 && index >= 0; i--) {
    const node = nodes[i]!
    const limit = offset
    offset -= node.length
    while (index >= 0) {
      const range = merged[index]!
      if (range.end <= offset) break
      const start = Math.max(0, range.start - offset)
      const end = Math.min(range.end, limit) - offset
      if (end > start) {
        if (end < node.length) node.splitText(end)
        const selected = start ? node.splitText(start) : node
        const mark = document.createElement('mark')
        mark.className = 'gbe-highlight'
        selected.replaceWith(mark)
        mark.appendChild(selected)
      }
      if (range.start < offset) break
      index--
    }
  }
}

function undoMarks(element: HTMLElement) {
  const parents = new Set<Node>()
  for (const mark of element.querySelectorAll('mark.gbe-highlight')) {
    if (mark.parentNode) parents.add(mark.parentNode)
    mark.replaceWith(...mark.childNodes)
  }
  for (const parent of parents) parent.normalize()
}

export function mountMemory(options: MemoryMount) {
  const { rendered, memory, getSave, onHighlights } = options
  const toolbar = document.createElement('div')
  toolbar.className = 'gbe-memory'
  isolate(toolbar)
  const recap = mountRecap(options)
  for (const [id, style] of memory.styles) rendered.elementById.get(id)?.classList.add('gbe-' + style)
  const status = document.createElement('span')
  status.className = 'gbe-sr-only'
  status.setAttribute('role', 'status')
  const details = document.createElement('details')
  const summary = document.createElement('summary')
  const list = document.createElement('div')
  list.className = 'gbe-memory-list'
  const marked = new Set<HTMLElement>()
  const signal = new AbortController()
  const endSummary = mountEndSummary(options, signal.signal)
  const observer = new MutationObserver(changes => {
    if (changes.some(change => change.target instanceof Element && change.target.classList.contains('gbe-tempo'))) {
      refresh()
    }
  })

  function announce(message: string) {
    status.replaceChildren(document.createTextNode(message))
  }

  function add(range: Highlight) {
    const { highlights } = getSave()
    if (highlights.length >= MAX_HIGHLIGHTS) return announce('Сначала удалите одно из выделений.')
    if (highlights.some(item => item.block === range.block && item.start === range.start && item.end === range.end)) {
      return announce('Этот отрывок уже отмечен.')
    }
    onHighlights([...highlights, range])
    refresh()
    announce('Выделение сохранено.')
  }

  function refresh() {
    observer.disconnect()
    for (const element of marked) undoMarks(element)
    marked.clear()
    list.replaceChildren()
    const byId = new Map<string, Highlight[]>()
    let count = 0
    for (const item of getSave().highlights) {
      const element = rendered.elementById.get(item.block)
      if (!element || count >= MAX_HIGHLIGHTS) continue
      const items = byId.get(item.block) ?? []
      items.push(item)
      byId.set(item.block, items)
      count++
      const jump = button('Отрывок ' + count, () => {
        details.open = false
        rendered.mountWindow(rendered.blockIds.indexOf(item.block))
        element.tabIndex = -1
        element.focus({ preventScroll: true })
        element.scrollIntoView({ block: 'center' })
      })
      const remove = button('Удалить', () => {
        onHighlights(getSave().highlights.filter(entry => entry !== item))
        refresh()
        summary.focus({ preventScroll: true })
        announce('Выделение удалено.')
      })
      remove.setAttribute('aria-label', 'Удалить выделение ' + count)
      list.append(jump, remove)
    }
    summary.replaceChildren(document.createTextNode('Выделения (' + count + ')'))
    for (const [id, items] of byId) {
      const element = rendered.elementById.get(id)!
      markText(element, items)
      marked.add(element)
      if (element.querySelector('.gbe-tempo')) observer.observe(element, { childList: true, subtree: true })
    }
  }

  let selection: Highlight | null = null
  const addRange = button('Сохранить выделение', () => {
    if (selection) add(selection)
    selection = null
    addRange.hidden = true
  })
  addRange.hidden = true
  addRange.addEventListener('mousedown', event => event.preventDefault())
  document.addEventListener('selectionchange', () => {
    if (toolbar.contains(document.activeElement) && document.getSelection()?.isCollapsed) return
    selection = selectionRange(rendered)
    addRange.hidden = !selection
  }, { signal: signal.signal })
  const toggles: HTMLButtonElement[] = []
  const mode = button('Отмечать абзацы', () => {
    if (toggles.length) {
      for (const toggle of toggles) toggle.remove()
      toggles.length = 0
    } else {
      for (const [index, element] of rendered.blocks.entries()) {
        const block = rendered.blockIds[index]
        if (!block || !isBlockId(block)) continue
        const toggle = button('Отметить абзац', () => {
          const end = contentNodes(element).reduce((sum, node) => sum + node.length, 0)
          if (end) add({ block, start: 0, end })
        })
        toggle.classList.add('gbe-memory-toggle')
        toggle.setAttribute('aria-label', 'Отметить абзац ' + (index + 1))
        isolate(toggle)
        toggles.push(toggle)
        element.appendChild(toggle)
      }
    }
    mode.setAttribute('aria-pressed', String(toggles.length > 0))
    details.open = false
    summary.focus({ preventScroll: true })
  })
  mode.setAttribute('aria-pressed', 'false')
  details.append(summary, mode, list)
  toolbar.append(details, addRange, status)
  rendered.container.prepend(toolbar)
  if (recap) rendered.container.prepend(recap)
  refresh()
  return {
    recap,
    endSummary,
    coveredHeight() {
      const height = toolbar.getBoundingClientRect().height
      if (!details.open) return height
      return height - details.getBoundingClientRect().height + summary.getBoundingClientRect().height
    },
    dispose() {
      observer.disconnect()
      signal.abort()
      for (const toggle of toggles) toggle.remove()
      for (const element of marked) undoMarks(element)
      for (const [id, style] of memory.styles) rendered.elementById.get(id)?.classList.remove('gbe-' + style)
      toolbar.remove()
      recap?.remove()
      endSummary?.remove()
    },
  }
}

import type { BlockKind, ResolvedBlock, ResolvedChapter, ResolvedRun } from '@gbe/format'

export const DEFAULT_VIRTUALIZE_ABOVE_BLOCKS = 350
export const DEFAULT_WINDOW_RADIUS = 80

export interface RenderOptions {
  virtualizeAboveBlocks?: number
  screenReaderMode?: boolean
  windowRadius?: number
  doc?: Document
}

export interface RenderedChapter {
  container: HTMLElement
  chapterId: string
  blocks: HTMLElement[]
  blockIds: string[]
  elementById: Map<string, HTMLElement>
  virtualized: boolean
  mountedStart: number
  mountedEnd: number
  mountWindow(centerIndex: number): void
  applyRootClasses(classes: readonly string[]): void
  destroy(): void
}

function blockTagName(kind: BlockKind): string {
  switch (kind) {
    case 'heading':
      return 'h2'
    case 'recap':
      return 'aside'
    case 'portrait':
      return 'section'
    case 'interrogation':
    case 'lock':
      return 'div'
    case 'line':
    case 'p':
      return 'p'
  }
}

function buildRunNode(doc: Document, run: ResolvedRun, screenReaderMode: boolean): Node {
  let node: Node = doc.createTextNode(run.text)
  if (run.tempo) {
    const span = doc.createElement('span')
    span.className = 'gbe-tempo'
    span.appendChild(node)
    node = span
  }
  if (run.ghost) {
    const span = doc.createElement('span')
    span.className = 'gbe-ghost'
    if (screenReaderMode) {
      const prefix = doc.createElement('span')
      prefix.className = 'gbe-sr-only'
      prefix.appendChild(doc.createTextNode('Прежняя версия: '))
      span.appendChild(prefix)
    }
    span.appendChild(node)
    node = span
  }
  if (run.word >= 0) {
    const span = doc.createElement('span')
    span.className = 'gbe-word'
    span.setAttribute('data-word', String(run.word))
    span.appendChild(node)
    node = span
  }
  return node
}

function buildBlockElement(
  doc: Document,
  block: ResolvedBlock,
  blockIndex: number,
  runs: readonly ResolvedRun[],
  screenReaderMode: boolean,
): HTMLElement {
  const el = doc.createElement(blockTagName(block.kind))
  el.classList.add('gbe-block')
  if (block.kind === 'line') el.classList.add('gbe-line')
  if (block.core) {
    el.classList.add('gbe-core')
    el.setAttribute('data-core', 'true')
  }
  el.setAttribute('data-block-id', block.id)
  el.setAttribute('data-block-index', String(blockIndex))
  if (block.speaker >= 0) el.setAttribute('data-speaker', String(block.speaker))

  for (let i = 0; i < block.runCount; i++) {
    const run = runs[block.runStart + i]
    if (run !== undefined) el.appendChild(buildRunNode(doc, run, screenReaderMode))
  }
  return el
}

export function renderChapter(
  container: HTMLElement,
  resolved: ResolvedChapter,
  options: RenderOptions = {},
): RenderedChapter {
  const doc = options.doc ?? document
  const threshold = options.virtualizeAboveBlocks ?? DEFAULT_VIRTUALIZE_ABOVE_BLOCKS
  const screenReaderMode = options.screenReaderMode ?? false
  const windowRadius = Math.max(options.windowRadius ?? DEFAULT_WINDOW_RADIUS, 1)
  const virtualized = !screenReaderMode && resolved.blockCount > threshold

  const blocks: HTMLElement[] = []
  const slots: HTMLElement[] = []
  const blockIds: string[] = []
  const elementById = new Map<string, HTMLElement>()
  const appliedClasses = new Set<string>()
  const fragment = doc.createDocumentFragment()

  let mountedStart = 0
  let mountedEnd = resolved.blockCount

  for (let i = 0; i < resolved.blockCount; i++) {
    const block = resolved.blocks[i]
    if (block === undefined) continue
    const el = buildBlockElement(doc, block, i, resolved.runs, screenReaderMode)
    blocks.push(el)
    blockIds.push(block.id)
    elementById.set(block.id, el)

    if (virtualized) {
      const slot = doc.createElement('div')
      slot.className = 'gbe-vslot'
      slot.setAttribute('data-block-id', block.id)
      slot.setAttribute('data-block-index', String(i))
      slots.push(slot)
      if (i <= windowRadius) {
        slot.appendChild(el)
      }
      fragment.appendChild(slot)
    } else {
      fragment.appendChild(el)
    }
  }

  if (virtualized) {
    mountedStart = 0
    mountedEnd = Math.min(resolved.blockCount, windowRadius + 1)
  }

  container.replaceChildren()
  container.appendChild(fragment)

  const applyRootClasses = (classes: readonly string[]): void => {
    for (const prev of appliedClasses) container.classList.remove(prev)
    appliedClasses.clear()
    for (const cls of classes) {
      if (cls.length === 0) continue
      container.classList.add(cls)
      appliedClasses.add(cls)
    }
  }
  applyRootClasses(resolved.rootClasses)

  const mountWindow = (centerIndex: number): void => {
    if (!virtualized || blocks.length === 0) return
    const clamped = centerIndex < 0 ? 0 : centerIndex >= blocks.length ? blocks.length - 1 : centerIndex
    const nextStart = Math.max(0, clamped - windowRadius)
    const nextEnd = Math.min(blocks.length, clamped + windowRadius + 1)
    if (nextStart === mountedStart && nextEnd === mountedEnd) return

    for (let i = mountedStart; i < mountedEnd; i++) {
      if (i < nextStart || i >= nextEnd) slots[i]?.replaceChildren()
    }
    for (let i = nextStart; i < nextEnd; i++) {
      const slot = slots[i]
      const blockEl = blocks[i]
      if (slot !== undefined && blockEl !== undefined && (i < mountedStart || i >= mountedEnd)) {
        slot.replaceChildren()
        slot.appendChild(blockEl)
      }
    }
    mountedStart = nextStart
    mountedEnd = nextEnd
  }

  const destroy = (): void => {
    for (const prev of appliedClasses) container.classList.remove(prev)
    appliedClasses.clear()
    container.replaceChildren()
  }

  return {
    container,
    chapterId: resolved.chapterId,
    blocks,
    blockIds,
    elementById,
    virtualized,
    get mountedStart() {
      return mountedStart
    },
    get mountedEnd() {
      return mountedEnd
    },
    mountWindow,
    applyRootClasses,
    destroy,
  }
}

import { findPreviousMotifOccurrence, MAX_THEME_BITS } from '@gbe/core'
import type { AtlasEntry, MotifIndex } from '@gbe/core'
import type { CompiledChapter, ResolvedChapter } from '@gbe/format'
import type { RenderedChapter } from './render.ts'

export interface FacesDecorationOptions {
  enabled: boolean
  moods?: ReadonlyMap<string, string>
  speakerLabels?: readonly string[]
  screenReaderMode?: boolean
}

export interface VoicesDecorationOptions {
  enabled: boolean
  voiceSlotCount?: number
}

export interface ThreadsDecorationOptions {
  enabled: boolean
  chapter: CompiledChapter
  resolved: ResolvedChapter
  motifIndex: MotifIndex
  themeLabels?: readonly string[]
  reducedMotion?: boolean
  onJump?: (targetEl: HTMLElement, blockId: string, blockIndex: number) => void
}

export interface AtlasDecorationOptions {
  enabled: boolean
  entries: readonly AtlasEntry[]
}

export interface PresentationDecorationsOptions {
  classes?: readonly string[]
  faces?: FacesDecorationOptions
  voices?: VoicesDecorationOptions
  threads?: ThreadsDecorationOptions
  atlas?: AtlasDecorationOptions
  doc?: Document
}

export interface PresentationDecorationsHandle {
  dispose(): void
}

const DEFAULT_VOICE_SLOTS = 6
const MANAGED_CLASSES = new WeakMap<HTMLElement, Set<string>>()

export function applyPresentationClasses(
  rootEl: HTMLElement,
  classes: readonly string[],
  previous?: Set<string>,
): Set<string> {
  const tracked = previous ?? MANAGED_CLASSES.get(rootEl) ?? new Set<string>()
  for (const prev of tracked) {
    if (prev.length > 0) rootEl.classList.remove(prev)
  }
  const next = new Set<string>()
  for (let i = 0; i < classes.length; i++) {
    const cls = classes[i]
    if (cls === undefined || cls.length === 0) continue
    rootEl.classList.add(cls)
    next.add(cls)
  }
  if (previous === undefined) {
    MANAGED_CLASSES.set(rootEl, next)
  } else {
    previous.clear()
    for (const cls of next) previous.add(cls)
  }
  return next
}

function detectReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches
}

function removeNode(node: Node): void {
  const parent = node.parentNode
  if (parent !== null) parent.removeChild(node)
}

function insertBeforeNode(parent: Node, node: Node, ref: Node | null): void {
  if (ref !== null && typeof parent.insertBefore === 'function') {
    parent.insertBefore(node, ref)
  } else {
    parent.appendChild(node)
  }
}

export function attachPresentationDecorations(
  container: HTMLElement,
  rendered: RenderedChapter,
  options: PresentationDecorationsOptions,
): PresentationDecorationsHandle {
  const doc = options.doc ?? document
  const addedNodes: Node[] = []
  const classRollbacks: { el: HTMLElement; cls: string }[] = []
  const attrRollbacks: { el: HTMLElement; name: string; prev: string | null }[] = []
  const listenerRollbacks: { el: EventTarget; type: string; listener: EventListener }[] = []
  let appliedRootClasses: Set<string> | null = null

  if (options.classes !== undefined) {
    appliedRootClasses = applyPresentationClasses(container, options.classes)
  }

  const setAttrTracked = (el: HTMLElement, name: string, value: string): void => {
    attrRollbacks.push({ el, name, prev: el.getAttribute(name) })
    el.setAttribute(name, value)
  }

  const addClassTracked = (el: HTMLElement, cls: string): void => {
    if (el.classList.contains(cls)) return
    el.classList.add(cls)
    classRollbacks.push({ el, cls })
  }

  if (options.faces?.enabled === true) {
    for (let i = 0; i < rendered.blocks.length; i++) {
      const el = rendered.blocks[i]
      if (el === undefined) continue
      const speakerAttr = el.getAttribute('data-speaker')
      if (speakerAttr === null) continue
      const speakerIndex = Number.parseInt(speakerAttr, 10)
      const label =
        Number.isInteger(speakerIndex) && speakerIndex >= 0
          ? (options.faces.speakerLabels?.[speakerIndex] ?? speakerAttr)
          : speakerAttr
      const badge = doc.createElement('span')
      badge.className = 'gbe-face'
      badge.setAttribute('data-speaker', speakerAttr)
      const mood = options.faces.moods?.get(rendered.blockIds[i] ?? '')
      if (mood !== undefined && mood.length > 0) badge.setAttribute('data-mood', mood)
      if (options.faces.screenReaderMode === true || options.faces.speakerLabels !== undefined) {
        const moodSuffix = mood !== undefined && mood.length > 0 ? `, настроение: ${mood}` : ''
        badge.setAttribute('role', 'img')
        badge.setAttribute('aria-label', `Говорит: ${label}${moodSuffix}`)
      } else {
        badge.setAttribute('aria-hidden', 'true')
      }
      badge.appendChild(doc.createTextNode(label.slice(0, 2).toUpperCase()))
      insertBeforeNode(el, badge, el.firstChild)
      addedNodes.push(badge)
    }
  }

  if (options.voices?.enabled === true) {
    const slotCount = Math.max(1, options.voices.voiceSlotCount ?? DEFAULT_VOICE_SLOTS)
    for (let i = 0; i < rendered.blocks.length; i++) {
      const el = rendered.blocks[i]
      if (el === undefined) continue
      const speakerAttr = el.getAttribute('data-speaker')
      if (speakerAttr === null) continue
      const parsed = Number.parseInt(speakerAttr, 10)
      const slot = Number.isInteger(parsed) && parsed >= 0 ? parsed % slotCount : 0
      setAttrTracked(el, 'data-voice-slot', speakerAttr)
      addClassTracked(el, `gbe-voice-${slot}`)
    }
  }

  if (options.threads?.enabled === true) {
    const threads = options.threads
    const reducedMotion = threads.reducedMotion ?? detectReducedMotion()
    for (let i = 0; i < threads.resolved.blockCount; i++) {
      const resolvedBlock = threads.resolved.blocks[i]
      const el = rendered.blocks[i]
      if (resolvedBlock === undefined || el === undefined) continue
      const sourceBlock = threads.chapter.blocks[resolvedBlock.source]
      const themes = sourceBlock?.themes ?? 0
      if (themes === 0) continue

      setAttrTracked(el, 'data-themes', String(themes))
      addClassTracked(el, 'gbe-has-thread')

      for (let bit = 0; bit < MAX_THEME_BITS; bit++) {
        if (((themes >>> bit) & 1) === 0) continue
        const prev = findPreviousMotifOccurrence(threads.motifIndex, bit, i)
        if (prev === null) continue
        const themeName = threads.themeLabels?.[bit] ?? `мотив ${bit + 1}`
        const button = doc.createElement('button')
        button.setAttribute('type', 'button')
        button.className = 'gbe-thread-jump'
        button.setAttribute('aria-label', `Перейти к предыдущему появлению мотива: ${themeName}`)
        button.appendChild(doc.createTextNode('↑'))
        const listener: EventListener = () => {
          const targetEl = rendered.elementById.get(prev.blockId) ?? rendered.blocks[prev.blockIndex]
          if (targetEl === undefined) return
          if (rendered.virtualized) rendered.mountWindow(prev.blockIndex)
          if (threads.onJump !== undefined) {
            threads.onJump(targetEl, prev.blockId, prev.blockIndex)
            return
          }
          if (typeof targetEl.scrollIntoView === 'function') {
            targetEl.scrollIntoView({ behavior: reducedMotion ? 'auto' : 'smooth', block: 'center' })
          }
          if (typeof targetEl.focus === 'function') {
            targetEl.setAttribute('tabindex', '-1')
            targetEl.focus()
          }
        }
        button.addEventListener('click', listener)
        listenerRollbacks.push({ el: button, type: 'click', listener })
        el.appendChild(button)
        addedNodes.push(button)
      }
    }
  }

  if (options.atlas?.enabled === true) {
    for (let i = 0; i < options.atlas.entries.length; i++) {
      const entry = options.atlas.entries[i]
      if (entry === undefined) continue
      const targetEl = rendered.elementById.get(entry.firstVisibleBlockId)
      if (targetEl === undefined) continue
      const aside = doc.createElement('aside')
      aside.className = 'gbe-atlas'
      aside.setAttribute('aria-label', 'Сведения о сцене')
      const parts: string[] = [entry.sceneId]
      if (entry.povLabel !== null && entry.povLabel.length > 0) parts.push(`POV: ${entry.povLabel}`)
      if (entry.moodLabel.length > 0) parts.push(entry.moodLabel)
      if (entry.participantLabels.length > 0) parts.push(entry.participantLabels.join(', '))
      aside.appendChild(doc.createTextNode(parts.join(' · ')))
      const parent = targetEl.parentNode ?? container
      insertBeforeNode(parent, aside, targetEl.parentNode !== null ? targetEl : null)
      addedNodes.push(aside)
    }
  }

  let disposed = false
  const dispose = (): void => {
    if (disposed) return
    disposed = true
    for (let i = listenerRollbacks.length - 1; i >= 0; i--) {
      const item = listenerRollbacks[i]
      if (item !== undefined) item.el.removeEventListener(item.type, item.listener)
    }
    for (let i = addedNodes.length - 1; i >= 0; i--) {
      const node = addedNodes[i]
      if (node !== undefined) removeNode(node)
    }
    for (let i = classRollbacks.length - 1; i >= 0; i--) {
      const item = classRollbacks[i]
      if (item !== undefined) item.el.classList.remove(item.cls)
    }
    for (let i = attrRollbacks.length - 1; i >= 0; i--) {
      const item = attrRollbacks[i]
      if (item === undefined) continue
      if (item.prev === null) item.el.removeAttribute(item.name)
      else item.el.setAttribute(item.name, item.prev)
    }
    if (appliedRootClasses !== null) {
      applyPresentationClasses(container, [])
    }
  }

  return { dispose }
}

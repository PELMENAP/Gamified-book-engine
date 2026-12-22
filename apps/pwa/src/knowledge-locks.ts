import { createResolvedChapter, resolve } from '@gbe/core'
import type { CompiledChapter, Manifest, ReaderSnapshot, ResolvedChapter, SaveFile } from '@gbe/format'
import { loadLock, type KeyPort, type LockReference, type PackPort } from '@gbe/platform'
import { renderChapter, type LiveAnnouncer, type RenderedChapter } from '@gbe/reader-dom'
import { decodeChapterIr, type PwaMeta } from './ir-decode.ts'
import './locks.css'

interface KnowledgeLockOptions {
  chapter: CompiledChapter
  meta: PwaMeta
  snapshot: ReaderSnapshot
  resolved: ResolvedChapter
  rendered: RenderedChapter
  manifest: Manifest
  packs: PackPort
  keys: KeyPort<CryptoKey>
  screenReaderMode: boolean
  announcer?: LiveAnnouncer
  getSave(): SaveFile
  onLocks(locks: SaveFile['locks']): void
}

interface LockSlot {
  reference: LockReference
  index: number
  section: HTMLElement
  form: HTMLFormElement
  input: HTMLInputElement
  button: HTMLButtonElement
  status: HTMLElement
}

function createSlot(reference: LockReference, index: number, number: number): LockSlot {
  const section = document.createElement('section')
  const title = 'Дополнительный фрагмент ' + number
  section.className = 'gbe-lock'
  section.setAttribute('aria-label', title)
  const form = document.createElement('form')
  form.className = 'gbe-lock-form'
  form.autocomplete = 'off'
  const note = document.createElement('p')
  note.id = 'gbe-lock-hint-' + number
  note.appendChild(document.createTextNode('Ответ можно найти в книге. Можно продолжить чтение без него.'))
  const label = document.createElement('label')
  label.appendChild(document.createTextNode('Ответ для фрагмента ' + number))
  const input = document.createElement('input')
  input.type = 'text'
  input.className = 'gbe-lock-input'
  input.autocomplete = 'off'
  input.autocapitalize = 'none'
  input.setAttribute('autocorrect', 'off')
  input.spellcheck = false
  input.maxLength = 256
  input.required = true
  input.setAttribute('aria-describedby', note.id)
  label.appendChild(input)
  const button = document.createElement('button')
  button.type = 'submit'
  button.className = 'gbe-button'
  button.appendChild(document.createTextNode('Открыть фрагмент'))
  const status = document.createElement('p')
  status.className = 'gbe-lock-status'
  status.setAttribute('role', 'status')
  status.setAttribute('aria-atomic', 'true')
  form.append(note, label, button)
  section.append(form, status)
  return { reference, index, section, form, input, button, status }
}

function placeSlots({ meta, chapter, rendered, resolved }: KnowledgeLockOptions): LockSlot[] {
  if (!meta.locks?.length) return []
  const references = new Map(meta.locks.map(lock => [lock.blockId, lock]))
  const nodes = Array.from(rendered.container.children)
  const slots: LockSlot[] = []
  let visible = 0
  for (const [index, block] of chapter.blocks.entries()) {
    if (block.kind !== 'lock' || block.core || block.runs.length) continue
    const reference = references.get(block.id)
    if (!reference) continue
    while (visible < resolved.blockCount && resolved.blocks[visible]!.source < index) visible++
    const slot = createSlot(reference, block.index, slots.length + 1)
    rendered.container.insertBefore(slot.section, nodes[visible] ?? null)
    slots.push(slot)
  }
  return slots
}

function renderPassage(bytes: Uint8Array, slot: LockSlot, options: KnowledgeLockOptions) {
  const raw = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  const { value: passage } = decodeChapterIr(raw)
  if (!passage || passage.chapterId !== options.chapter.chapterId ||
      passage.contentVersion !== options.manifest.contentVersion || passage.mods.length ||
      passage.blocks[0]?.id !== slot.reference.blockId ||
      passage.blocks.some((block, index) => block.kind !== 'p' || block.core || block.index !== index)) {
    throw new Error('invalid-lock-passage')
  }
  const resolved = createResolvedChapter()
  const decayStages = new Uint8Array(passage.blocks.length)
  decayStages[0] = options.snapshot.decayStages[slot.index] ?? 0
  resolve(passage, { ...options.snapshot, decayStages }, resolved)
  if (!resolved.blockCount) throw new Error('empty-lock-passage')
  const content = document.createElement('div')
  content.className = 'gbe-lock-content'
  renderChapter(content, resolved, {
    screenReaderMode: options.screenReaderMode,
    virtualizeAboveBlocks: resolved.blockCount,
  })
  return content
}

function saveOpenedKey(slot: LockSlot, options: KnowledgeLockOptions, result: SaveFile) {
  const entry = result.locks.find(item => item.lock === slot.reference.lockId)
  const current = options.getSave()
  if (!entry || current.bookId !== result.bookId || current.contentVersion !== result.contentVersion) {
    throw new Error('stale-lock')
  }
  const locks = current.locks.slice()
  const index = locks.findIndex(item => item.lock === entry.lock)
  if (index >= 0) locks[index] = entry
  else locks.push(entry)
  options.onLocks(locks)
}

function stopPacing(event: Event): void {
  event.stopPropagation()
}

export function mountKnowledgeLocks(options: KnowledgeLockOptions) {
  const slots = placeSlots(options)
  if (!slots.length) return { ready: Promise.resolve(), dispose() {} }
  const { manifest, packs, keys, announcer } = options
  const controller = new AbortController()
  const { signal } = controller

  async function open(slot: LockSlot, answer?: string) {
    const { reference, form, input, button, section, status } = slot
    if (signal.aborted || button.disabled || !section.contains(form)) return
    input.readOnly = true
    if (document.activeElement === button) input.focus({ preventScroll: true })
    button.disabled = true
    status.replaceChildren(document.createTextNode('Открываем фрагмент…'))
    try {
      const loaded = await loadLock({
        manifest, packs, keys, reference, save: options.getSave(), ...(answer === undefined ? {} : { answer }),
      })
      if (!loaded) throw new Error('unavailable')
      try {
        if (signal.aborted) return
        const content = renderPassage(loaded.plaintext, slot, options)
        if (answer !== undefined) saveOpenedKey(slot, options, loaded.save)
        const focused = form.contains(document.activeElement)
        section.replaceChildren(content)
        section.classList.add('is-open')
        section.tabIndex = -1
        if (answer !== undefined) {
          announcer?.announceLockState('opened')
          if (focused) section.focus({ preventScroll: true })
        }
      } finally {
        loaded.plaintext.fill(0)
      }
    } catch {
      if (signal.aborted) return
      input.readOnly = false
      button.disabled = false
      const message = answer === undefined
        ? 'Не удалось восстановить фрагмент. Введите ответ ещё раз.'
        : 'Открыть фрагмент не удалось. Попробуйте ещё раз или продолжайте чтение.'
      status.replaceChildren(document.createTextNode(message))
      if (form.contains(document.activeElement)) input.focus({ preventScroll: true })
    }
  }

  function clearInputs() {
    for (const slot of slots) slot.input.value = ''
  }

  const saved = new Set(options.getSave().locks.map(entry => entry.lock))
  const pending: LockSlot[] = []
  for (const slot of slots) {
    for (const type of ['click', 'keydown', 'touchstart', 'touchend']) {
      slot.form.addEventListener(type, stopPacing, { signal })
    }
    slot.form.addEventListener('submit', event => {
      event.preventDefault()
      event.stopPropagation()
      const answer = slot.input.value
      slot.input.value = ''
      void open(slot, answer)
    }, { signal })
    if (saved.has(slot.reference.lockId)) pending.push(slot)
  }
  window.addEventListener('pagehide', clearInputs, { signal })
  async function restore() {
    for (const slot of pending) {
      if (signal.aborted) return
      await open(slot)
    }
  }
  return {
    ready: restore(),
    dispose() {
      controller.abort()
      clearInputs()
      for (const slot of slots) slot.section.remove()
    },
  }
}

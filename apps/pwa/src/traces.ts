import { decodeChapterLog, validateTraceCode } from '@gbe/core'
import {
  LOG_FLAG_SEEN, TRACE_FLAG_CLOSING, TRACE_FLAG_HIGHLIGHT, TRACE_FLAG_PAUSE, TRACE_FORMAT, TRACE_MAX_BYTES,
  type CompiledChapter, type ResolvedChapter, type SaveFile, type TraceCode,
} from '@gbe/format'
import { decodeCodeFragment, encodeCodeFragment } from '@gbe/platform'
import type { RenderedChapter } from '@gbe/reader-dom'
import type { PwaMeta } from './ir-decode.ts'
import './traces.css'

interface TraceOptions {
  state?: { code: TraceCode | null }
  chapterBlocks?: readonly (readonly string[])[] | undefined
  meta: PwaMeta
  chapter: CompiledChapter
  resolved: ResolvedChapter
  rendered: RenderedChapter
  getSave(): SaveFile
  speed?(): number
  linkQuery?: string
}

const INITIAL_WPM = 200
const MIN_PAUSE_MS = 3000
const PAUSE_FACTOR = 2
const MINUTE_MS = 60000

function makePreview(options: TraceOptions, pauses: boolean, closing: boolean) {
  const { meta, resolved } = options
  const save = options.getSave()
  const flags = new Map<string, number>()
  function add(id: string, value: number) {
    if (options.rendered.elementById.has(id)) flags.set(id, (flags.get(id) ?? 0) | value)
  }
  for (const mark of save.highlights) add(mark.block, TRACE_FLAG_HIGHLIGHT)
  if (closing && save.position) add(save.position.block, TRACE_FLAG_CLOSING)
  if (pauses && save.settings.log) {
    const record = save.chapters.find(entry => entry.chapter === meta.chapterId)
    const log = record ? decodeChapterLog(record).log : null
    if (record && log) {
      const indices = new Map(record.blocks.map((block, index) => [block, index]))
      const speed = options.speed?.() ?? INITIAL_WPM
      const wpm = Number.isFinite(speed) && speed > 0 ? speed : INITIAL_WPM
      for (const block of resolved.blocks) {
        const index = indices.get(block.id)
        if (index === undefined || !((log.flags[index] ?? 0) & LOG_FLAG_SEEN)) continue
        let words = 0
        let inside = false
        for (let i = block.runStart; i < block.runStart + block.runCount; i++) {
          const run = resolved.runs[i]
          if (!run || run.ghost) continue
          for (const char of run.text) {
            const letter = !/\s/u.test(char)
            if (letter && !inside) words++
            inside = letter
          }
        }
        const dwell = (log.dwellMs[index] ?? 0) / Math.max(1, log.visits[index] ?? 1)
        const expected = words * MINUTE_MS / wpm
        if (words && dwell >= Math.max(MIN_PAUSE_MS, PAUSE_FACTOR * expected)) add(block.id, TRACE_FLAG_PAUSE)
      }
    }
  }
  return validateTraceCode({
    format: TRACE_FORMAT,
    bookId: meta.bookId,
    contentVersion: meta.contentVersion,
    entries: Array.from(flags, ([block, value]) => ({ block, flags: value })),
  }, meta)
}

function descriptions(flags: number) {
  const labels: string[] = []
  if (flags & TRACE_FLAG_HIGHLIGHT) labels.push('выделение')
  if (flags & TRACE_FLAG_PAUSE) labels.push('пауза')
  if (flags & TRACE_FLAG_CLOSING) labels.push('место остановки')
  return labels.join(', ')
}

interface MarginNote {
  at: number
  anchor: HTMLElement
  marker: HTMLElement
}

function marginNotes(options: TraceOptions, trace: TraceCode): MarginNote[] {
  const { chapter, rendered, resolved, meta } = options
  const last = rendered.blocks.length - 1
  if (last < 0) return []
  const source = new Map(chapter.blocks.map((block, i) => [block.id, i]))
  for (const mod of chapter.mods) {
    const target = source.get(mod.target)
    if (target !== undefined) for (const block of mod.blocks ?? []) source.set(block.id, target)
  }
  const visible = new Map(rendered.blockIds.map((id, i) => [id, i]))
  const nextAnchor = new Int32Array(chapter.blocks.length)
  let index = 0
  for (let i = 0; i < nextAnchor.length; i++) {
    while (index < last && resolved.blocks[index]!.source < i) index++
    nextAnchor[i] = index
  }
  const finalChapter = meta.chapterOrder?.at(-1) === chapter.chapterId
  const known = new Set<string>()
  if (finalChapter) {
    for (const order of options.chapterBlocks ?? meta.chapterBlocks ?? []) {
      for (const id of order) known.add(id)
    }
  }
  const notes = new Map<number, { flags: number; missing: boolean }>()
  for (const entry of trace.entries) {
    const order = source.get(entry.block)
    const at = visible.get(entry.block)
    if (order === undefined && (!finalChapter || known.has(entry.block))) continue
    const target = at ?? (order === undefined ? last : nextAnchor[order] ?? last)
    const note = notes.get(target) ?? { flags: 0, missing: false }
    if (at === undefined) note.missing = true
    else note.flags |= entry.flags
    notes.set(target, note)
  }
  const markers: MarginNote[] = []
  for (const [at, note] of notes) {
    const anchor = rendered.blocks[at]
    if (!anchor) continue
    const marker = document.createElement('span')
    marker.className = 'gbe-trace-mark'
    if (!note.flags) marker.classList.add('gbe-trace-empty')
    const labels = []
    if (note.flags) labels.push('След друга — ' + descriptions(note.flags))
    if (note.missing) labels.push('В другой версии здесь был ещё один фрагмент.')
    marker.setAttribute('role', 'img')
    marker.setAttribute('data-gbe-annotation', 'trace')
    marker.title = labels.join('. ')
    marker.setAttribute('aria-label', marker.title)
    marker.tabIndex = 0
    markers.push({ at, anchor, marker })
  }
  return markers.sort((a, b) => a.at - b.at)
}

function button(text: string, action: () => void) {
  const el = document.createElement('button')
  el.className = 'gbe-button'
  el.type = 'button'
  el.appendChild(document.createTextNode(text))
  el.addEventListener('click', action)
  return el
}

function field(text: string, input: HTMLElement) {
  const label = document.createElement('label')
  label.append(input, document.createTextNode(text))
  return label
}

function codeBox(label: string) {
  const box = document.createElement('textarea')
  box.setAttribute('aria-label', label)
  box.autocomplete = 'off'
  box.spellcheck = false
  box.rows = 2
  box.maxLength = TRACE_MAX_BYTES
  return box
}

function stop(event: Event) {
  event.stopPropagation()
}

export function mountTraces(options: TraceOptions) {
  const panel = document.createElement('details')
  panel.className = 'gbe-traces'
  for (const type of ['keydown', 'click', 'touchstart', 'touchend', 'wheel']) panel.addEventListener(type, stop)
  const title = document.createElement('summary')
  title.appendChild(document.createTextNode('Следы друзей'))
  const info = document.createElement('p')
  info.appendChild(document.createTextNode('В ссылку входят отметки выделенных абзацев этой главы без текста книги. Получатель сможет прочитать данные ссылки.'))
  const pauses = document.createElement('input')
  pauses.type = 'checkbox'
  pauses.disabled = !options.getSave().settings.log
  const closing = document.createElement('input')
  closing.type = 'checkbox'
  const preview = document.createElement('div')
  const generated = codeBox('Ссылка для копирования')
  generated.readOnly = true
  const incoming = codeBox('Ссылка друга')
  incoming.placeholder = 'Вставьте ссылку друга'
  const status = document.createElement('p')
  status.setAttribute('role', 'status')
  let revision = 0
  const state = options.state ?? { code: null }
  let markers: MarginNote[] = []
  let shown = 0
  const saved = options.getSave().position
  let current = saved ? options.rendered.blockIds.indexOf(saved.block) : -1

  function moveTo(index: number) {
    if (index < 0 || index >= options.rendered.blocks.length) return
    current = index
    while (shown > 0 && markers[shown - 1]!.at > current) {
      const { anchor, marker } = markers[--shown]!
      marker.remove()
      anchor.classList.remove('gbe-trace-anchor')
    }
    while (shown < markers.length && markers[shown]!.at <= current) {
      const { anchor, marker } = markers[shown++]!
      anchor.classList.add('gbe-trace-anchor')
      anchor.prepend(marker)
    }
  }

  function offerFragment() {
    const fragment = location.hash
    if (!fragment.startsWith('#trace=')) return
    revision++
    incoming.value = fragment.length <= TRACE_MAX_BYTES ? fragment : ''
    panel.open = true
    announce(incoming.value ? 'Получена ссылка. Чтобы применить её, выберите «Показать следы».' : 'Ссылка слишком длинная.')
    try {
      history.replaceState(history.state, '', location.pathname + location.search)
    } catch {
      return
    }
  }

  function announce(text: string) {
    status.replaceChildren(document.createTextNode(text))
  }

  function reset() {
    revision++
    generated.value = ''
    preview.replaceChildren()
    announce('')
  }

  function clearNotes() {
    for (const { anchor, marker } of markers) {
      anchor.classList.remove('gbe-trace-anchor')
      marker.remove()
    }
    markers = []
    shown = 0
  }

  function apply(code: TraceCode) {
    clearNotes()
    state.code = code
    markers = marginNotes(options, code)
    moveTo(current)
    announce('Следы включены до текущего абзаца. Они останутся в памяти до закрытия книги.')
  }

  async function prepare() {
    reset()
    const request = revision
    const code = makePreview(options, pauses.checked, closing.checked)
    if (!code) return announce('Нет отметок для отправки или превышен лимит.')
    const fragment = await encodeCodeFragment('trace', code)
    if (revision !== request) return
    const path = location.protocol === 'https:' || location.protocol === 'http:' ? location.origin + location.pathname + (options.linkQuery ?? '') : ''
    if (!fragment || path.length + fragment.length > TRACE_MAX_BYTES) return announce('Ссылка слишком длинная.')
    const list = document.createElement('ul')
    const order = new Map(options.rendered.blockIds.map((id, i) => [id, i + 1]))
    for (const entry of code.entries) {
      const item = document.createElement('li')
      item.appendChild(document.createTextNode('Абзац ' + order.get(entry.block) + ' — ' + descriptions(entry.flags)))
      list.appendChild(item)
    }
    generated.value = path + fragment
    const note = document.createElement('p')
    note.appendChild(document.createTextNode('Проверьте отметки и скопируйте ссылку вручную.'))
    preview.append(list, note, generated, button('Выделить ссылку', () => {
      generated.focus()
      generated.select()
    }))
    announce('Ссылка готова.')
  }

  async function receive() {
    const request = ++revision
    const raw = await decodeCodeFragment('trace', incoming.value.trim())
    if (revision !== request) return
    const code = validateTraceCode(raw, options.meta)
    if (!code) return announce('Ссылка повреждена или относится к другой версии книги.')
    incoming.value = ''
    apply(code)
  }

  pauses.addEventListener('change', reset)
  closing.addEventListener('change', reset)
  incoming.addEventListener('input', () => { revision++ })
  panel.append(
    title, info, field('Добавить заметные паузы', pauses), field('Добавить место остановки', closing),
    button('Предпросмотр ссылки', () => { void prepare() }), preview,
    incoming, button('Показать следы', () => { void receive() }),
    button('Убрать следы', () => {
      revision++
      incoming.value = ''
      state.code = null
      clearNotes()
      announce('Метки друга скрыты.')
    }),
    status,
  )
  options.rendered.container.prepend(panel)
  if (state.code) {
    if (state.code.bookId === options.meta.bookId && state.code.contentVersion === options.meta.contentVersion) {
      apply(state.code)
    } else state.code = null
  }
  offerFragment()
  window.addEventListener('hashchange', offerFragment)
  return {
    moveTo,
    dispose() {
      window.removeEventListener('hashchange', offerFragment)
      reset()
      clearNotes()
      incoming.value = ''
      panel.remove()
    },
  }
}

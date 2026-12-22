import {
  buildReaderSnapshot, collectPresentationClasses, resolveReading, validateSceneCode,
} from '@gbe/core'
import { LOG_FLAG_SEEN, TRACE_FORMAT, TRACE_MAX_BYTES } from '@gbe/format'
import type { CompiledChapter, SaveFile, SceneCode } from '@gbe/format'
import { createWebShare, decodeCodeFragment, encodeCodeFragment } from '@gbe/platform'
import { renderChapter } from '@gbe/reader-dom'
import type { PwaMeta } from './ir-decode.ts'
import type { ReadingSession } from './reading.ts'
import { prepareMemory } from './memory.ts'
import './scene-exchange.css'

function seenScenes(chapter: CompiledChapter, session: ReadingSession): Set<string> {
  const seen = new Set<string>()
  const { visit, resolved } = session
  const required = new Uint32Array(chapter.blocks.length)
  const read = new Uint32Array(chapter.blocks.length)
  for (const block of resolved.blocks) {
    if (block.kind === 'portrait' || block.kind === 'lock' || block.kind === 'interrogation') continue
    const index = visit.indices.get(block.id)
    required[block.source] = (required[block.source] ?? 0) + 1
    if (index !== undefined && ((visit.log.flags[index] ?? 0) & LOG_FLAG_SEEN)) {
      read[block.source] = (read[block.source] ?? 0) + 1
    }
  }
  for (const scene of chapter.scenes) {
    let count = 0
    let completed = 0
    for (let i = scene.firstBlock; i < scene.firstBlock + scene.blockCount; i++) {
      count += required[i] ?? 0
      completed += read[i] ?? 0
    }
    if (count > 0 && count === completed) seen.add(scene.id)
  }
  return seen
}

function control(title: string, handler: () => void) {
  const button = document.createElement('button')
  button.type = 'button'
  button.className = 'gbe-button'
  button.appendChild(document.createTextNode(title))
  button.addEventListener('click', handler)
  return button
}

function describeScene(code: SceneCode, meta: PwaMeta, locale: string) {
  const values = document.createElement('dl')
  const row = (heading: string, value: string) => {
    const term = document.createElement('dt')
    const description = document.createElement('dd')
    term.appendChild(document.createTextNode(heading))
    description.appendChild(document.createTextNode(value))
    values.append(term, description)
  }
  const localized = (source: { id: string; title: Record<string, string> }) =>
    source.title[locale] ?? source.title[meta.defaultLocale] ?? source.id
  row('Сцена', code.scene)
  const cards = code.cards.map(id => meta.deck.cards.find(card => card.id === id)).flatMap(card => card ? [localized(card)] : [])
  row('Карты', cards.join(', ') || 'Без карт')
  const chosen = meta.laws.filter(law => Object.hasOwn(code.laws, law.id))
  if (!chosen.length) row('Законы', 'Выбор ещё не сделан')
  for (const law of chosen) row(localized(law), code.laws[law.id]!)
  return values
}

function codeField(name: string) {
  const field = document.createElement('textarea')
  field.maxLength = TRACE_MAX_BYTES
  field.setAttribute('aria-label', name)
  field.autocomplete = 'off'
  field.autocapitalize = 'off'
  field.spellcheck = false
  field.rows = 3
  return field
}

function messageBox() {
  const message = document.createElement('p')
  message.setAttribute('role', 'status')
  message.setAttribute('aria-atomic', 'true')
  return {
    message,
    say(text: string) {
      message.replaceChildren(document.createTextNode(text))
    },
  }
}

function stop(event: Event) {
  event.stopPropagation()
}

export function mountSceneExchange(
  host: HTMLElement, chapter: CompiledChapter, meta: PwaMeta, session: ReadingSession, getSave: () => SaveFile,
) {
  const { bookId, contentVersion, chapterId, deck, laws } = meta
  const scope = (save: SaveFile) => ({
    bookId, contentVersion, chapterId, deck, laws,
    seenScenes: session.logging && save.settings.log ? seenScenes(chapter, session) : new Set<string>(),
  })
  const panel = document.createElement('details')
  panel.className = 'gbe-exchange'
  for (const type of ['click', 'touchstart', 'touchend', 'wheel']) panel.addEventListener(type, stop)
  const summary = document.createElement('summary')
  summary.appendChild(document.createTextNode('Обмен версиями прочитанных сцен'))
  const note = document.createElement('p')
  note.appendChild(document.createTextNode('В коде есть идентификаторы книги и сцены, версия книги, карты и выбранные законы. Текст и история чтения остаются здесь.'))
  const sender = document.createElement('section')
  const senderTitle = document.createElement('h3')
  senderTitle.appendChild(document.createTextNode('Моя версия'))
  const list = document.createElement('select')
  list.setAttribute('aria-label', 'Прочитанная сцена')
  const output = document.createElement('div')
  const send = messageBox()
  const share = createWebShare()
  let sending = 0

  function clearOutput() {
    sending++
    output.replaceChildren()
    send.say('')
  }

  const create = control('Получить код', () => {
    clearOutput()
    const save = getSave()
    const candidate: SceneCode = {
      format: TRACE_FORMAT, bookId, contentVersion, scene: list.value,
      cards: [...(save.cardsByPart[meta.partId] ?? [])],
      laws: Object.fromEntries(laws.flatMap(law => {
        const value = save.laws[law.id]
        return value && law.values.includes(value) ? [[law.id, value]] : []
      })),
    }
    const valid = validateSceneCode(candidate, scope(save))
    if (!valid) return send.say('Выберите прочитанную сцену.')
    const pending = sending
    const active = () => sending === pending && panel.isConnected && panel.open
    const failure = () => {
      if (active()) send.say('Не удалось создать код.')
    }
    void encodeCodeFragment('scene', valid).then(fragment => {
      if (!active()) return
      if (!fragment || fragment.length > TRACE_MAX_BYTES) return failure()
      const generated = codeField('Мой код сцены')
      generated.readOnly = true
      generated.value = fragment
      const fallback = () => {
        if (!active()) return
        generated.focus()
        generated.select()
        send.say('Код выделен. Скопируйте его вручную.')
      }
      const copy = control('Скопировать код', () => {
        void share.copyText(fragment).then(ok => {
          if (!ok) return fallback()
          if (active()) send.say('Код скопирован.')
        }).catch(fallback)
      })
      const heading = document.createElement('h4')
      heading.tabIndex = -1
      heading.appendChild(document.createTextNode('Что увидит получатель'))
      output.replaceChildren(heading, describeScene(valid, meta, save.settings.locale), generated, copy)
      heading.focus()
      send.say('Код готов. Проверьте выбор перед копированием.')
    }).catch(failure)
  })
  list.addEventListener('change', clearOutput)
  sender.append(senderTitle, list, create, output, send.message)

  const receiver = document.createElement('section')
  const receiverTitle = document.createElement('h3')
  receiverTitle.appendChild(document.createTextNode('Версия друга'))
  const input = codeField('Код сцены')
  input.placeholder = 'Вставьте код или ссылку на сцену'
  const receive = messageBox()
  const preview = document.createElement('section')
  preview.setAttribute('aria-label', 'Версия сцены')
  preview.hidden = true
  let receiving = 0
  let displayed: ReturnType<typeof renderChapter> | null = null

  function clearPreview() {
    receiving++
    displayed?.destroy()
    displayed = null
    preview.hidden = true
    preview.replaceChildren()
    receive.say('')
  }

  function back() {
    clearPreview()
    open.focus()
    receive.say('Просмотр закрыт. Ваше прохождение не изменилось.')
  }

  const open = control('Показать версию', () => {
    clearPreview()
    const pending = receiving
    const active = () => receiving === pending && panel.isConnected && panel.open
    const invalid = () => {
      if (active()) receive.say('Нужен код уже прочитанной сцены этой главы и версии книги.')
    }
    if (!input.value.trim() || input.value.length > TRACE_MAX_BYTES) return invalid()
    void decodeCodeFragment('scene', input.value.trim()).then(raw => {
      if (!active()) return
      const save = getSave()
      const code = validateSceneCode(raw, scope(save))
      const scene = chapter.scenes.find(item => item.id === code?.scene)
      if (!code || !scene) return invalid()
      const choices = buildReaderSnapshot({
        save: { ...save, laws: code.laws }, deck, laws, chapterId, partId: meta.partId, activeCards: code.cards,
        time: session.snapshot.time, blockIds: meta.blockOrder, glossaryStage: session.snapshot.glossaryStage,
      })
      const snapshot = { ...session.snapshot, cards: choices.cards, laws: choices.laws }
      const recall = collectPresentationClasses(deck, code.cards).includes('card-recall')
      const resolved = resolveReading(chapter, snapshot, recall, meta.glossary, meta.translations)
      prepareMemory({ chapter, resolved, meta, snapshot, ...session.opening })
      resolved.blocks = resolved.blocks.filter(block =>
        block.source >= scene.firstBlock && block.source < scene.firstBlock + scene.blockCount &&
        (block.kind === 'p' || block.kind === 'line' || block.kind === 'heading'),
      )
      resolved.blockCount = resolved.blocks.length
      if (!resolved.blockCount) return invalid()
      const heading = document.createElement('h4')
      heading.tabIndex = -1
      heading.appendChild(document.createTextNode('Сцена ' + code.scene + ' с выбором друга'))
      const body = document.createElement('div')
      displayed = renderChapter(body, resolved, { screenReaderMode: true })
      preview.replaceChildren(
        heading, describeScene(code, meta, save.settings.locale), control('Закрыть просмотр', back),
        body, control('Вернуться к своей версии', back),
      )
      preview.hidden = false
      heading.focus()
      receive.say('Версия сцены открыта. Ваше прохождение не изменилось.')
    }).catch(invalid)
  })
  input.addEventListener('input', clearPreview)
  receiver.append(receiverTitle, input, open, receive.message, preview)
  panel.addEventListener('keydown', event => {
    event.stopPropagation()
    if (event.key === 'Escape' && !preview.hidden) back()
  })
  panel.addEventListener('toggle', () => {
    clearOutput()
    clearPreview()
    if (!panel.open) return
    if (!input.value && location.hash.startsWith('#scene=') && location.hash.length <= TRACE_MAX_BYTES) {
      input.value = location.hash
      receive.say('Код из ссылки подставлен. Нажмите «Показать версию», чтобы открыть сцену.')
    }
    list.replaceChildren()
    for (const id of scope(getSave()).seenScenes) {
      const item = document.createElement('option')
      item.value = id
      item.appendChild(document.createTextNode(id))
      list.appendChild(item)
    }
    list.disabled = create.disabled = list.length === 0
    if (create.disabled) send.say('Прочитайте сцену целиком, чтобы обменяться версиями.')
  })
  panel.append(summary, note, sender, receiver)
  host.appendChild(panel)
}

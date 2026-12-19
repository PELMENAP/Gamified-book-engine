import { buildReaderSnapshot, createInitialSave, createResolvedChapter, migrateSave, resolve } from '@gbe/core'
import type { CompiledChapter, ReaderSettings, SaveFile } from '@gbe/format'
import { createIndexedDbStorage, createWebClock } from '@gbe/platform'
import {
  attachScrollFrame,
  captureReadingPosition,
  createPacingController,
  createVisibilityObserver,
  detachScrollFrame,
  renderChapter,
  restoreReadingPosition,
} from '@gbe/reader-dom'
import type { PacingController, RenderedChapter, VisibilityObserverHandle } from '@gbe/reader-dom'
import { decodeChapterIr, decodePwaMeta } from './ir-decode.ts'
import type { PwaMeta } from './ir-decode.ts'

export const DISCLOSURE_TEXT = 'Текст в этой книге может меняться, когда вы возвращаетесь.'
export const PRIVACY_TEXT = 'Журнал чтения, настройки и прогресс остаются только на этом устройстве.'

const PACING_OPTIONS: readonly { value: ReaderSettings['pacing']; label: string }[] = [
  { value: 'authored', label: 'Авторский темп' },
  { value: 'flow', label: 'Всегда прокрутка' },
  { value: 'para', label: 'Всегда по абзацам' },
]

function appendText(parent: HTMLElement, tag: string, className: string, text: string): HTMLElement {
  const el = document.createElement(tag)
  if (className.length > 0) el.className = className
  el.appendChild(document.createTextNode(text))
  parent.appendChild(el)
  return el
}

function renderError(root: HTMLElement, message: string): void {
  root.replaceChildren()
  const box = document.createElement('section')
  box.className = 'gbe-error'
  appendText(box, 'h1', 'gbe-title', 'Не удалось открыть главу')
  appendText(box, 'p', '', message)
  root.appendChild(box)
}

function makePacingSelect(value: ReaderSettings['pacing'], onChange: (next: ReaderSettings['pacing']) => void): HTMLSelectElement {
  const select = document.createElement('select')
  select.className = 'gbe-select'
  select.setAttribute('aria-label', 'Режим темпа')
  for (const item of PACING_OPTIONS) {
    const option = document.createElement('option')
    option.value = item.value
    option.selected = item.value === value
    option.appendChild(document.createTextNode(item.label))
    select.appendChild(option)
  }
  select.addEventListener('change', () => {
    const next = select.value
    if (next === 'authored' || next === 'flow' || next === 'para') onChange(next)
  })
  return select
}

function createNoopScrollFrameCallback() {
  return (): void => undefined
}

export async function mountPwaApp(root: HTMLElement): Promise<void> {
  const storage = createIndexedDbStorage()
  const clock = createWebClock()
  void storage.requestPersistence()

  let meta: PwaMeta
  let chapter: CompiledChapter
  try {
    const [metaRes, chapterRes] = await Promise.all([fetch('./packs/meta.json'), fetch('./packs/ch01.json')])
    if (!metaRes.ok || !chapterRes.ok) {
      renderError(root, 'Файлы главы недоступны.')
      return
    }
    const metaDecoded = decodePwaMeta(await metaRes.text())
    if (metaDecoded.value === null) {
      renderError(root, metaDecoded.error ?? 'Некорректные метаданные книги.')
      return
    }
    const chapterDecoded = decodeChapterIr(await chapterRes.text())
    if (chapterDecoded.value === null) {
      renderError(root, chapterDecoded.error ?? 'Некорректные данные главы.')
      return
    }
    meta = metaDecoded.value
    chapter = chapterDecoded.value
  } catch {
    renderError(root, 'Ошибка сети при загрузке главы.')
    return
  }

  let save: SaveFile
  try {
    const stored = await storage.loadSave(meta.bookId)
    if (stored === null) {
      save = createInitialSave(meta.bookId, meta.contentVersion, meta.defaultLocale)
    } else {
      const migrated = migrateSave(stored, { defaultLocale: meta.defaultLocale, expectedBookId: meta.bookId })
      save = migrated.save ?? createInitialSave(meta.bookId, meta.contentVersion, meta.defaultLocale)
    }
  } catch {
    save = createInitialSave(meta.bookId, meta.contentVersion, meta.defaultLocale)
  }

  let activeObserver: VisibilityObserverHandle | null = null
  let activePacing: PacingController | null = null
  let activeRendered: RenderedChapter | null = null
  let unbindInputs: (() => void) | null = null
  let persistTimer: number | null = null

  const persistSave = (): void => {
    void storage.writeSave(save).catch(() => undefined)
  }

  const scheduleSave = (): void => {
    if (persistTimer !== null) return
    persistTimer = window.setTimeout(() => {
      persistTimer = null
      persistSave()
    }, 300)
  }

  const cleanupReader = (): void => {
    if (persistTimer !== null) {
      window.clearTimeout(persistTimer)
      persistTimer = null
    }
    detachScrollFrame()
    unbindInputs?.()
    unbindInputs = null
    activeObserver?.disconnect()
    activeObserver = null
    activeRendered?.destroy()
    activeRendered = null
    activePacing = null
  }

  const saveCurrentPosition = (): void => {
    if (activeRendered === null) return
    const pos = captureReadingPosition(activeRendered, 0)
    if (pos !== null) {
      save = { ...save, position: pos, lastOpenedAt: clock.nowMs() }
      persistSave()
    }
  }

  const onVisibilityChange = (): void => {
    if (document.visibilityState === 'hidden') saveCurrentPosition()
  }
  document.addEventListener('visibilitychange', onVisibilityChange)
  window.addEventListener('pagehide', saveCurrentPosition)

  const openDisclosure = (): void => {
    saveCurrentPosition()
    cleanupReader()
    root.replaceChildren()
    const card = document.createElement('section')
    card.className = 'gbe-card'
    appendText(card, 'h1', 'gbe-title', meta.title)
    appendText(card, 'p', '', DISCLOSURE_TEXT)
    appendText(card, 'p', 'gbe-note', PRIVACY_TEXT)

    const controls = document.createElement('div')
    controls.className = 'gbe-toolbar'
    const select = makePacingSelect(save.settings.pacing, (next) => {
      save = { ...save, settings: { ...save.settings, pacing: next } }
      scheduleSave()
    })
    const startButton = document.createElement('button')
    startButton.type = 'button'
    startButton.className = 'gbe-button gbe-button-primary'
    startButton.appendChild(document.createTextNode(save.position !== null ? 'Продолжить' : 'Читать'))
    startButton.addEventListener('click', () => {
      void openReader()
    })
    controls.appendChild(select)
    controls.appendChild(startButton)
    card.appendChild(controls)
    root.appendChild(card)
  }

  const openReader = async (): Promise<void> => {
    cleanupReader()
    root.replaceChildren()

    const toolbar = document.createElement('nav')
    toolbar.className = 'gbe-toolbar'
    const backButton = document.createElement('button')
    backButton.type = 'button'
    backButton.className = 'gbe-button'
    backButton.appendChild(document.createTextNode('К началу'))
    backButton.addEventListener('click', openDisclosure)

    const readerHost = document.createElement('article')
    readerHost.className = 'gbe-reader'

    const select = makePacingSelect(save.settings.pacing, (next) => {
      save = { ...save, settings: { ...save.settings, pacing: next } }
      activePacing?.setReaderSetting(next)
      scheduleSave()
    })
    toolbar.appendChild(backButton)
    toolbar.appendChild(select)
    root.appendChild(toolbar)
    root.appendChild(readerHost)

    save = { ...save, lastOpenedAt: clock.nowMs() }
    const snapshot = buildReaderSnapshot({
      save,
      partId: meta.partId,
      chapterId: meta.chapterId,
      deck: meta.deck,
      laws: meta.laws,
      blockIds: meta.blockOrder,
      time: clock.getTimeState(),
      glossaryStage: 0,
      defaultLocale: meta.defaultLocale,
    })

    const resolved = createResolvedChapter()
    resolve(chapter, snapshot, resolved)
    const rendered = renderChapter(readerHost, resolved)
    activeRendered = rendered

    const scenePace = chapter.scenes[0]?.pace ?? 'para'
    const pacing = createPacingController({
      rendered,
      readerSetting: save.settings.pacing,
      scenePace,
    })
    activePacing = pacing
    unbindInputs = pacing.bindInputs(readerHost)

    activeObserver = createVisibilityObserver({
      rendered,
      onChange: () => undefined,
    })
    attachScrollFrame(window, createNoopScrollFrameCallback())

    await restoreReadingPosition(readerHost, rendered, save.position, meta.blockOrder, resolved, {
      scrollContainer: {
        get scrollTop() {
          return window.scrollY
        },
        set scrollTop(value: number) {
          window.scrollTo({ top: value, behavior: 'instant' })
        },
        scrollTo: (opts) => window.scrollTo(opts),
      },
      viewportTop: 0,
    })
    persistSave()
  }

  openDisclosure()
}

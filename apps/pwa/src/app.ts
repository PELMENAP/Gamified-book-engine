import { createAudioEngine, createPulseController } from '@gbe/audio'
import type { AudioBusName } from '@gbe/audio'
import {
  buildAtlasEntries,
  buildMotifIndex,
  buildReaderSnapshot,
  collectPresentationClasses,
  createInitialSave,
  createResolvedChapter,
  migrateSave,
  resolve,
} from '@gbe/core'
import type { CompiledChapter, ReaderSettings, ResolvedChapter, SaveFile } from '@gbe/format'
import {
  createIndexedDbStorage,
  createWebAudioSession,
  createWebClock,
  createWebHaptics,
  createWebShare,
  downloadSaveFile,
  importSaveJson,
} from '@gbe/platform'
import {
  applyPresentationClasses,
  attachPresentationDecorations,
  attachScrollFrame,
  captureReadingPosition,
  createLiveAnnouncer,
  createPacingController,
  createVisibilityObserver,
  detachScrollFrame,
  renderChapter,
  restoreReadingPosition,
} from '@gbe/reader-dom'
import type {
  PacingController,
  PresentationDecorationsHandle,
  RenderedChapter,
  VisibilityObserverHandle,
} from '@gbe/reader-dom'
import { createShellState, renderShell } from '@gbe/shell'
import { decodeChapterIr, decodePwaMeta } from './ir-decode.ts'
import type { PwaMeta } from './ir-decode.ts'

export const DISCLOSURE_TEXT = 'Текст в этой книге может меняться, когда вы возвращаетесь.'
export const PRIVACY_TEXT = 'Журнал чтения, настройки и прогресс остаются только на этом устройстве.'

const SCALE_CLASSES: readonly string[] = [
  'gbe-scale-90',
  'gbe-scale-100',
  'gbe-scale-115',
  'gbe-scale-130',
  'gbe-scale-150',
]

const LH_CLASSES: readonly string[] = [
  'gbe-lh-140',
  'gbe-lh-165',
  'gbe-lh-190',
  'gbe-lh-210',
]

const THEME_CLASSES: readonly string[] = [
  'gbe-theme-light',
  'gbe-theme-dark',
  'gbe-theme-sepia',
]

function applySettingsClasses(settings: ReaderSettings): void {
  const root = document.documentElement
  for (const name of THEME_CLASSES) root.classList.remove(name)
  if (settings.theme !== 'system') root.classList.add(`gbe-theme-${settings.theme}`)
  root.classList.toggle('gbe-contrast-high', settings.contrast === 'high')
  root.classList.toggle('gbe-font-simple', settings.font === 'simple')
  for (const name of SCALE_CLASSES) root.classList.remove(name)
  root.classList.add(`gbe-scale-${Math.round(settings.fontScale * 100)}`)
  for (const name of LH_CLASSES) root.classList.remove(name)
  root.classList.add(`gbe-lh-${Math.round(settings.lineHeight * 100)}`)
}

function renderFatalError(root: HTMLElement, message: string): void {
  root.replaceChildren()
  const box = document.createElement('section')
  box.className = 'gbe-error'
  const heading = document.createElement('h1')
  heading.className = 'gbe-title'
  heading.appendChild(document.createTextNode('Не удалось открыть главу'))
  const body = document.createElement('p')
  body.appendChild(document.createTextNode(message))
  box.appendChild(heading)
  box.appendChild(body)
  root.appendChild(box)
}

function createNoopScrollFrameCallback() {
  return (): void => undefined
}

export async function mountPwaApp(root: HTMLElement): Promise<void> {
  const storage = createIndexedDbStorage()
  const clock = createWebClock()
  const share = createWebShare()
  const haptics = createWebHaptics()
  const audioSession = createWebAudioSession()
  const audioEngine = createAudioEngine()
  const shellHost = document.createElement('div')
  shellHost.className = 'gbe-shell-root'
  root.replaceChildren(shellHost)
  const announcer = createLiveAnnouncer(root)
  const pulseController = createPulseController({
    haptics,
    onTextAlternative: (label) => {
      announcer.announceAudioCue('pulse', label)
    },
    onVisualPulse: (active) => {
      const rootEl = document.documentElement
      if (!active) {
        rootEl.classList.remove('gbe-pulse-active', 'gbe-pulse-static')
        return
      }
      if (pulseController.isReducedMotion()) {
        rootEl.classList.remove('gbe-pulse-active')
        rootEl.classList.add('gbe-pulse-static')
      } else {
        rootEl.classList.remove('gbe-pulse-static')
        rootEl.classList.add('gbe-pulse-active')
      }
    },
  })
  audioSession.onInterrupt(() => {
    audioEngine.pauseForInterrupt()
  })
  audioSession.onResume(() => {
    audioEngine.resumeFromInterrupt()
  })
  void storage.requestPersistence()

  let meta: PwaMeta
  let chapter: CompiledChapter
  try {
    const [metaRes, chapterRes] = await Promise.all([fetch('./packs/meta.json'), fetch('./packs/ch01.json')])
    if (!metaRes.ok || !chapterRes.ok) {
      renderFatalError(root, 'Файлы главы недоступны.')
      return
    }
    const metaDecoded = decodePwaMeta(await metaRes.text())
    if (metaDecoded.value === null) {
      renderFatalError(root, metaDecoded.error ?? 'Некорректные метаданные книги.')
      return
    }
    const chapterDecoded = decodeChapterIr(await chapterRes.text())
    if (chapterDecoded.value === null) {
      renderFatalError(root, chapterDecoded.error ?? 'Некорректные данные главы.')
      return
    }
    meta = metaDecoded.value
    chapter = chapterDecoded.value
  } catch {
    renderFatalError(root, 'Ошибка сети при загрузке главы.')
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

  const shellState = createShellState({
    deck: meta.deck,
    partId: meta.partId,
    unlockedAll: save.runN > 1,
    previousSelection: save.cardsByPart[meta.partId] ?? [],
    settings: save.settings,
  })
  applySettingsClasses(save.settings)

  let activeObserver: VisibilityObserverHandle | null = null
  let activePacing: PacingController | null = null
  let activeRendered: RenderedChapter | null = null
  let activeResolved: ResolvedChapter | null = null
  let activeDecorations: PresentationDecorationsHandle | null = null
  let unbindInputs: (() => void) | null = null
  let persistTimer: number | null = null

  const syncAudioBuses = (activeCards: readonly string[], soundEnabled: boolean): void => {
    const activeSet = new Set(activeCards)
    const activeBuses = new Set<string>()
    for (let i = 0; i < meta.deck.cards.length; i++) {
      const card = meta.deck.cards[i]
      if (card !== undefined && activeSet.has(card.id) && card.audioBus !== null && card.audioBus.length > 0) {
        activeBuses.add(card.audioBus)
      }
    }
    const busNames: readonly AudioBusName[] = ['ambience', 'music', 'pulse']
    for (const bus of busNames) {
      audioEngine.setBusEnabled(bus, soundEnabled && activeBuses.has(bus))
    }
    if (!soundEnabled || !activeBuses.has('pulse')) pulseController.clear()
  }

  const applyActivePresentation = (activeCards: readonly string[]): void => {
    syncAudioBuses(activeCards, shellState.settings.value.sound)
    const classes = collectPresentationClasses(meta.deck, activeCards, {
      simplifyVoices: shellState.simplifyVoices.value,
    })
    applyPresentationClasses(document.documentElement, classes)
    activeDecorations?.dispose()
    activeDecorations = null
    if (activeRendered === null || activeResolved === null) return
    const classSet = new Set(classes)
    const motifIndex = classSet.has('card-threads') ? buildMotifIndex(chapter, activeResolved) : null
    const atlasEntries = classSet.has('card-atlas') ? buildAtlasEntries(chapter, activeResolved) : []
    activeDecorations = attachPresentationDecorations(activeRendered.container, activeRendered, {
      classes,
      faces: { enabled: classSet.has('card-faces'), screenReaderMode: shellState.screenReaderMode.value },
      voices: { enabled: classSet.has('card-voices') },
      threads:
        motifIndex !== null
          ? {
              enabled: true,
              chapter,
              resolved: activeResolved,
              motifIndex,
            }
          : { enabled: false, chapter, resolved: activeResolved, motifIndex: { byTheme: new Map() } },
      atlas: { enabled: classSet.has('card-atlas'), entries: atlasEntries },
    })
  }

  const persistSave = (): void => {
    void storage.writeSave(save).catch((err: unknown) => {
      shellState.recordError(err, 'storage-write')
    })
  }

  const scheduleSave = (): void => {
    if (persistTimer !== null) return
    persistTimer = window.setTimeout(() => {
      persistTimer = null
      persistSave()
    }, 300)
  }

  const captureAndSave = (): void => {
    if (activeRendered === null) return
    const pos = captureReadingPosition(activeRendered, 0)
    if (pos !== null) {
      save = { ...save, position: pos, lastOpenedAt: clock.nowMs() }
      persistSave()
    }
  }

  const unmountReader = (): void => {
    if (persistTimer !== null) {
      window.clearTimeout(persistTimer)
      persistTimer = null
    }
    captureAndSave()
    detachScrollFrame()
    unbindInputs?.()
    unbindInputs = null
    activeDecorations?.dispose()
    activeDecorations = null
    activeObserver?.disconnect()
    activeObserver = null
    activeRendered?.destroy()
    activeRendered = null
    activeResolved = null
    activePacing = null
  }

  const mountReader = (host: HTMLElement): void => {
    unmountReader()
    const activeCards = shellState.selectedCards.value.slice()
    save = {
      ...save,
      cardsByPart: { ...save.cardsByPart, [meta.partId]: activeCards },
      settings: { ...shellState.settings.value },
      lastOpenedAt: clock.nowMs(),
    }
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
      activeCards,
    })
    const resolved = createResolvedChapter()
    resolve(chapter, snapshot, resolved)
    activeResolved = resolved
    const srMode = shellState.screenReaderMode.value
    const rendered = renderChapter(host, resolved, { screenReaderMode: srMode })
    activeRendered = rendered
    if (save.settings.sound) void audioEngine.unlock()
    applyActivePresentation(activeCards)
    announcer.announceCardChange(`активных ${activeCards.length}`)
    for (let i = 0; i < resolved.runCount; i++) {
      if (resolved.runs[i]?.ghost === true) {
        announcer.announceTextMutation()
        break
      }
    }

    const scenePace = chapter.scenes[0]?.pace ?? 'para'
    const pacing = createPacingController({
      rendered,
      readerSetting: save.settings.pacing,
      scenePace,
    })
    activePacing = pacing
    unbindInputs = pacing.bindInputs(host)
    activeObserver = createVisibilityObserver({
      rendered,
      onChange: () => undefined,
    })
    attachScrollFrame(window, createNoopScrollFrameCallback())

    void restoreReadingPosition(host, rendered, save.position, meta.blockOrder, resolved, {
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

  const onVisibilityChange = (): void => {
    if (document.visibilityState === 'hidden') captureAndSave()
  }
  document.addEventListener('visibilitychange', onVisibilityChange)
  window.addEventListener('pagehide', captureAndSave)

  const handleSettingsChange = (next: ReaderSettings): void => {
    save = { ...save, settings: { ...next } }
    applySettingsClasses(next)
    activePacing?.setReaderSetting(next.pacing)
    if (next.sound) void audioEngine.unlock()
    syncAudioBuses(shellState.selectedCards.value, next.sound)
    scheduleSave()
  }

  const handleSimplifyVoicesChange = (): void => {
    applyActivePresentation(shellState.selectedCards.value)
  }

  const handleScreenReaderModeChange = (next: boolean): void => {
    applyActivePresentation(shellState.selectedCards.value)
    announcer.announceRaw(next ? 'Режим скринридера включён, виртуализация отключена.' : 'Режим скринридера выключен.')
  }

  const handleClearLog = (): void => {
    void storage
      .deleteLog(meta.bookId)
      .then(() => {
        save = { ...save, chapters: [], highlights: [], lastOpenedAt: 0 }
        shellState.setNotice('Журнал чтения очищен.')
      })
      .catch((err: unknown) => {
        shellState.recordError(err, 'log-clear')
        shellState.setNotice('Не удалось очистить журнал.')
      })
  }

  const handleExportSave = (): void => {
    try {
      downloadSaveFile(save, clock.nowMs())
      shellState.setNotice('Файл сейва подготовлен к скачиванию.')
    } catch (err: unknown) {
      shellState.recordError(err, 'save-export')
      shellState.setNotice('Не удалось экспортировать сейв.')
    }
  }

  const handleImportSave = (file: File): void => {
    void file
      .text()
      .then((text) => {
        const res = importSaveJson<SaveFile>(text, {
          validate: (parsed) => {
            const migrated = migrateSave(parsed, {
              defaultLocale: meta.defaultLocale,
              expectedBookId: meta.bookId,
            })
            return {
              save: migrated.save,
              errors: migrated.errors.map((e) => e.message),
            }
          },
        })
        if (res.save === null) {
          shellState.setNotice('Импорт отклонён: некорректный файл сейва.')
          return
        }
        save = res.save
        shellState.settings.value = { ...save.settings }
        applySettingsClasses(save.settings)
        persistSave()
        shellState.setNotice('Сейв успешно импортирован.')
      })
      .catch((err: unknown) => {
        shellState.recordError(err, 'save-import')
        shellState.setNotice('Не удалось прочитать файл сейва.')
      })
  }

  const handleCopyReport = (payload: string): void => {
    void share
      .copyText(payload)
      .then((ok) => {
        shellState.setNotice(ok ? 'Отчёт скопирован.' : 'Не удалось скопировать отчёт.')
      })
      .catch(() => {
        shellState.setNotice('Не удалось скопировать отчёт.')
      })
  }

  renderShell(shellHost, {
    state: shellState,
    bookTitle: meta.title,
    disclosureText: DISCLOSURE_TEXT,
    privacyText: PRIVACY_TEXT,
    hasPosition: save.position !== null,
    appVersion: '0.0.0',
    runtimeLabel: 'pwa-web',
    contentVersion: meta.contentVersion,
    locales: [meta.defaultLocale],
    onMountReader: mountReader,
    onUnmountReader: unmountReader,
    onSettingsChange: handleSettingsChange,
    onSimplifyVoicesChange: handleSimplifyVoicesChange,
    onScreenReaderModeChange: handleScreenReaderModeChange,
    onClearLog: handleClearLog,
    onExportSave: handleExportSave,
    onImportSave: handleImportSave,
    onCopyErrorReport: handleCopyReport,
  })
}

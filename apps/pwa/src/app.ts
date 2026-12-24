import { createAudioEngine, createPulseController } from '@gbe/audio'
import { createInitialSave, migrateSave, preselectCards } from '@gbe/core'
import type { CompiledChapter, ReaderSettings, SaveFile, TraceCode } from '@gbe/format'
import {
  type AudioSessionPort,
  type HapticsPort,
  type KeyPort,
  type StoragePort,
  type WebLibrary,
  createWebClock,
  createWebShare,
} from '@gbe/platform'
import { createLiveAnnouncer } from '@gbe/reader-dom'
import { createShellState, renderShell, unmountShell } from '@gbe/shell'
import { createChapterCache } from './chapter-cache.ts'
import { findSavedChapter, resolveSavedPosition } from './chapter-navigation.ts'
import { nextRun } from './finale.ts'
import type { PwaMeta } from './ir-decode.ts'
import {
  applySettingsClasses,
  cardsUnlocked,
  needsCards,
  renderFatalError,
  syncAudioBuses,
} from './reader-presentation.ts'
import { mountReaderView, type MountedReaderView } from './reader-view.ts'
import { beginReading, resumeRecap, switchReadingLocale, type ReadingSession } from './reading.ts'
import { exportReaderSave, readSaveImportCandidate } from './save-actions.ts'

export const DISCLOSURE_TEXT = 'Текст в этой книге может меняться, когда вы возвращаетесь.'
export const PRIVACY_TEXT = 'Журнал чтения, настройки и прогресс остаются только на этом устройстве.'

export interface ReaderPlatform {
  exit?: { label: string; run: () => void }
  linkQuery?: string
  preview?: boolean
  lifetime?: AbortSignal
  keys: KeyPort<CryptoKey>
  library: WebLibrary
  storage: StoragePort
  haptics: HapticsPort
  audioSession: AudioSessionPort
  setPlaybackActive?: (active: boolean) => void
  fetchAudio?: (track: string) => Promise<ArrayBuffer>
  onTrackChange?: (listener: (track: string, available: boolean) => void) => () => void
  onActivityChange?: (listener: (active: boolean) => void) => () => void
  onBack?: (handler: () => boolean) => () => void
  onShellStatus?: (listener: (message: string) => void) => () => void
  runtimeLabel: string
  exportSave?: (save: SaveFile, now: number) => Promise<void | 'cancelled'>
}

export async function mountReaderApp(root: HTMLElement, openPlatform: () => Promise<ReaderPlatform>): Promise<void> {
  let platform: ReaderPlatform
  let cache: ReturnType<typeof createChapterCache>
  let current: Awaited<ReturnType<typeof cache.open>>
  let meta: PwaMeta
  let chapter: CompiledChapter
  try {
    platform = await openPlatform()
    cache = createChapterCache(platform.library)
    current = await cache.open(0).catch((error) => {
      platform.audioSession.dispose()
      cache.clear()
      throw error
    })
    meta = current.meta
    chapter = current.chapter
  } catch {
    renderFatalError(root, 'Не удалось получить доступ к книге. Проверьте доступ к хранилищу устройства.')
    return
  }

  const { storage, haptics, audioSession, keys } = platform
  const clock = createWebClock()
  const share = createWebShare()
  const audioEngine = createAudioEngine(platform.fetchAudio ? { fetchAudio: platform.fetchAudio } : {})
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
  void storage.requestPersistence().catch(() => undefined)

  let save: SaveFile
  let protectStoredSave = false
  try {
    const stored = await storage.loadSave(meta.bookId)
    if (stored === null) {
      save = createInitialSave(meta.bookId, meta.contentVersion, meta.defaultLocale)
    } else {
      const migrated = migrateSave(stored, { defaultLocale: meta.defaultLocale, expectedBookId: meta.bookId })
      protectStoredSave = !migrated.save
      save = migrated.save ?? createInitialSave(meta.bookId, meta.contentVersion, meta.defaultLocale)
    }
  } catch {
    protectStoredSave = true
    save = createInitialSave(meta.bookId, meta.contentVersion, meta.defaultLocale)
  }

  let chapterBlocks = meta.chapterBlocks
  save = { ...save, position: resolveSavedPosition(save, chapterBlocks, meta.chapterOrder) }
  const initialIndex = findSavedChapter(chapterBlocks, save.position, 0)
  if (initialIndex > 0) {
    try {
      current = await cache.open(initialIndex)
      meta = current.meta
      chapter = current.chapter
    } catch {
      audioSession.dispose()
      announcer.dispose()
      cache.clear()
      renderFatalError(root, 'Не удалось загрузить сохранённую главу.')
      return
    }
  }

  const shellState = createShellState({
    deck: meta.deck,
    ...(current.cardCosts ? { cardCosts: current.cardCosts } : {}),
    ...(current.cardPreviews ? { cardPreviews: current.cardPreviews } : {}),
    partId: meta.partId,
    unlockedAll: cardsUnlocked(save),
    previousSelection: save.cardsByPart[meta.partId] ?? [],
    newPart: needsCards(save, meta),
    settings: save.settings,
  })
  applySettingsClasses(save.settings)
  if (protectStoredSave) {
    shellState.setNotice('Не удалось прочитать сохранение. Автосохранение приостановлено. Повторите запуск или импортируйте копию в настройках.')
  } else {
    shellState.exportReminder.value = storage.exportReminderDue?.(meta.bookId, save.lastOpenedAt, clock.nowMs()) ?? false
  }

  let activeView: MountedReaderView | null = null
  let reading: ReadingSession | null = null
  const drafts = new Map<string, string>()
  const traceState: { code: TraceCode | null } = { code: null }
  const activeBuses = new Set<string>()
  let persistTimer: number | null = null
  let navigation = 0
  let pendingPart: { index: number; chapterId: string } | null = null
  let resumeAfterSettings = false
  let importRevision = 0
  const lifecycle = new AbortController()

  const persistSave = (): void => {
    if (protectStoredSave || shellState.saveImport.value?.busy) return
    if (reading?.logging && save.settings.log) save = reading.visit.saveInto(save)
    void storage.writeSave(save).catch((err: unknown) => {
      shellState.recordError(err, 'storage-write')
      shellState.setNotice('Прогресс не записан на устройство. Сохраните копию через настройки.')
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
    if (activeView === null) return
    const pos = activeView.capturePosition(save.position)
    if (pos !== null) {
      save = { ...save, position: pos, lastOpenedAt: clock.nowMs() }
      persistSave()
    }
  }

  const syncDeck = (source = current): void => {
    shellState.deck.value = source.meta.deck
    shellState.partId.value = source.meta.partId
    shellState.cardCosts.value = source.cardCosts ?? new Map()
    shellState.cardPreviews.value = source.cardPreviews ?? new Map()
    shellState.setPreview(shellState.availableCards()[0]?.id ?? null)
  }

  const unmountReader = (): void => {
    navigation++
    platform.setPlaybackActive?.(false)
    activeView?.stopBackground()
    if (persistTimer !== null) {
      window.clearTimeout(persistTimer)
      persistTimer = null
    }
    captureAndSave()
    const screen = shellState.screen.value
    activeView?.dispose(screen !== 'settings' && screen !== 'cards')
    activeView = null
  }

  const restart = async (): Promise<void> => {
    const request = ++navigation
    const first = await cache.open(0)
    if (request !== navigation || activeView === null) return
    traceState.code = null
    unmountReader()
    const starting = nextRun(save)
    drafts.clear()
    reading = null
    current = first
    chapter = first.chapter
    meta = first.meta
    chapterBlocks = meta.chapterBlocks
    save = starting
    shellState.unlockedAll.value = true
    shellState.newPart.value = needsCards(save, meta)
    syncDeck()
    shellState.selectedCards.value = preselectCards(meta.deck, [], meta.partId, true)
    shellState.openDisclosure()
    showShell()
    persistSave()
    window.scrollTo({ top: 0, behavior: 'instant' })
  }

  const displayReader = (host: HTMLElement, resume = false): void => {
    const activeCards = shellState.selectedCards.value.slice()
    const now = clock.nowMs()
    if (!resume || !reading) {
      reading = beginReading(chapter, meta, save, activeCards, clock.getTimeState(), now)
    } else {
      switchReadingLocale(reading, chapter, meta, save.settings.locale || meta.defaultLocale)
      resumeRecap(reading, save.position)
    }
    save = {
      ...save,
      contentVersion: meta.contentVersion,
      cardsByPart: { ...save.cardsByPart, [meta.partId]: activeCards },
      settings: { ...shellState.settings.value },
      lastOpenedAt: now,
    }
    activeView = mountReaderView({
      host,
      current,
      chapter,
      meta,
      chapterBlocks,
      session: reading,
      activeCards,
      screenReaderMode: shellState.screenReaderMode.value,
      simplifyVoices: shellState.simplifyVoices.value,
      ...(platform.preview !== undefined ? { preview: platform.preview } : {}),
      ...(platform.linkQuery ? { linkQuery: platform.linkQuery } : {}),
      audioEngine,
      pulseController,
      announcer,
      keys,
      drafts,
      traceState,
      activeBuses,
      ...(platform.setPlaybackActive ? { setPlaybackActive: platform.setPlaybackActive } : {}),
      ...(platform.onTrackChange ? { onTrackChange: platform.onTrackChange } : {}),
      getSave: () => save,
      setSave: (next) => { save = next },
      persistSave,
      scheduleSave,
      onOpenChapter: (index) => openReader(host, index),
      onUnlockAll: () => { shellState.unlockedAll.value = true },
      onRestart: restart,
      onNotice: (message) => shellState.setNotice(message),
    })
    persistSave()
    cache.prefetch()
  }

  const openReader = async (host: HTMLElement, target?: number): Promise<void> => {
    let request = ++navigation
    const active = () => navigation === request && host.isConnected && shellState.screen.value === 'reader'
    host.setAttribute('aria-busy', 'true')
    try {
      if (resumeAfterSettings) {
        resumeAfterSettings = false
        displayReader(host, true)
        return
      }
      const pending = pendingPart
      const index = target ?? pending?.index ?? findSavedChapter(chapterBlocks, save.position, current.index)
      const expected = pending?.chapterId ?? meta.chapterOrder?.[index]
      let next = await cache.open(index)
      if (!active()) return
      if (expected && next.meta.chapterId !== expected) {
        const remapped = next.meta.chapterOrder?.indexOf(expected) ?? -1
        if (remapped >= 0) {
          next = await cache.open(remapped)
          if (!active()) return
          if (next.meta.chapterId !== expected) throw new Error('chapter-order-changed')
        }
      }
      if (next.meta.contentVersion !== meta.contentVersion) chapterBlocks = undefined
      if (next.index === 0) chapterBlocks = next.meta.chapterBlocks
      const selection = pending || meta.partId === next.meta.partId
        ? shellState.selectedCards.value
        : save.cardsByPart[next.meta.partId] ?? shellState.selectedCards.value
      if (target !== undefined) {
        unmountReader()
        request = navigation
        if (meta.partId !== next.meta.partId && needsCards(save, next.meta)) {
          pendingPart = { index: next.index, chapterId: next.meta.chapterId }
          syncDeck(next)
          shellState.selectedCards.value = preselectCards(next.meta.deck, selection, next.meta.partId, cardsUnlocked(save))
          shellState.newPart.value = true
          shellState.setNotice('')
          shellState.openCards()
          window.scrollTo({ top: 0, behavior: 'instant' })
          return
        }
      }
      if (target !== undefined || pending) save = { ...save, position: null }
      pendingPart = null
      shellState.newPart.value = false
      current = next
      meta = next.meta
      chapter = next.chapter
      syncDeck()
      shellState.selectedCards.value = preselectCards(meta.deck, selection, meta.partId, cardsUnlocked(save))
      displayReader(host)
      showShell()
      if (target !== undefined) host.focus({ preventScroll: true })
    } catch {
      if (!active()) return
      shellState.setNotice('Не удалось открыть главу. Проверьте подключение и попробуйте снова.')
      if (target === undefined || activeView === null) shellState.openDisclosure()
    } finally {
      host.removeAttribute('aria-busy')
    }
  }

  const refreshPresentation = (): void => {
    const cards = shellState.selectedCards.value
    const soundEnabled = shellState.settings.value.sound
    if (activeView !== null) {
      activeView.applyPresentation(cards, soundEnabled, shellState.simplifyVoices.value, shellState.screenReaderMode.value)
      return
    }
    syncAudioBuses({
      meta,
      activeCards: cards,
      soundEnabled,
      activeBuses,
      hasRendered: false,
      audioEngine,
      pulseController,
      ...(platform.setPlaybackActive ? { setPlaybackActive: platform.setPlaybackActive } : {}),
    })
  }

  const handleSettingsChange = (next: ReaderSettings): void => {
    if (!next.log && reading) reading.logging = false
    if (next.locale !== save.settings.locale && save.position) {
      save = { ...save, position: { block: save.position.block, offset: 0 } }
    }
    save = { ...save, settings: { ...next } }
    applySettingsClasses(next)
    activeView?.setPacingSetting(shellState.screenReaderMode.value ? 'flow' : next.pacing)
    if (next.sound) void audioEngine.unlock()
    syncAudioBuses({
      meta,
      activeCards: shellState.selectedCards.value,
      soundEnabled: next.sound,
      activeBuses,
      hasRendered: activeView !== null,
      audioEngine,
      pulseController,
      ...(platform.setPlaybackActive ? { setPlaybackActive: platform.setPlaybackActive } : {}),
    })
    scheduleSave()
  }

  const handleClearLog = (): void => {
    traceState.code = null
    if (protectStoredSave) {
      shellState.setNotice('Не удалось прочитать прежнее сохранение. Повторите запуск перед очисткой журнала.')
      return
    }
    activeView?.stopTelemetry()
    if (reading) reading.logging = false
    if (persistTimer !== null) window.clearTimeout(persistTimer)
    persistTimer = null
    save = { ...save, chapters: [], highlights: [], lastOpenedAt: 0, settings: { ...save.settings, log: false } }
    shellState.settings.value = { ...save.settings }
    void storage
      .deleteLog(meta.bookId)
      .then(() => {
        persistSave()
        shellState.setNotice('Журнал чтения отключён и очищен.')
      })
      .catch((err: unknown) => {
        shellState.recordError(err, 'log-clear')
        shellState.setNotice('Не удалось очистить журнал.')
      })
  }

  const deferExport = (): void => {
    storage.deferExportReminder?.(meta.bookId, clock.nowMs())
    shellState.exportReminder.value = false
  }

  const handleExportSave = async (): Promise<void> => {
    try {
      const outcome = await exportReaderSave(save, clock.nowMs(), platform.exportSave)
      if (outcome === 'cancelled') {
        shellState.setNotice('Экспорт отменён.')
        return
      }
      deferExport()
      shellState.setNotice('Файл сохранения подготовлен.')
    } catch (err: unknown) {
      shellState.recordError(err, 'save-export')
      shellState.setNotice('Не удалось экспортировать сейв.')
    }
  }

  const handleImportSave = (file: File): void => {
    const revision = ++importRevision
    void readSaveImportCandidate(file, meta, chapterBlocks)
      .then((res) => {
        if (lifecycle.signal.aborted || revision !== importRevision || shellState.screen.value !== 'settings') return
        if (!res.ok) {
          shellState.setNotice(res.notice)
          return
        }
        const { candidate } = res
        shellState.setNotice('')
        shellState.saveImport.value = {
          run: candidate.runN,
          highlights: candidate.highlights.length,
          hasPosition: candidate.position !== null,
          busy: false,
          cancel() {
            importRevision++
            shellState.saveImport.value = null
            shellState.setNotice('Импорт отменён. Текущий прогресс сохранён.')
          },
          async apply() {
            const pending = shellState.saveImport.value
            if (!pending || pending.busy || revision !== importRevision || lifecycle.signal.aborted) return
            shellState.saveImport.value = { ...pending, busy: true }
            const index = findSavedChapter(chapterBlocks, candidate.position, 0)
            let destination = current
            try {
              if (index !== current.index) {
                destination = await cache.open(index)
                if (lifecycle.signal.aborted || revision !== importRevision) return
                if (
                  destination.meta.contentVersion !== meta.contentVersion ||
                  (meta.chapterOrder && destination.meta.chapterId !== meta.chapterOrder[index])
                ) {
                  throw new Error('Edition changed during import')
                }
              }
              await storage.writeSave(candidate)
            } catch (error) {
              if (lifecycle.signal.aborted || revision !== importRevision) return
              shellState.saveImport.value = pending
              shellState.recordError(error, 'save-import-write')
              shellState.setNotice('Не удалось восстановить прогресс. Откройте книгу заново и повторите импорт.')
              return
            }
            if (lifecycle.signal.aborted || revision !== importRevision) return
            save = candidate
            current = destination
            chapter = destination.chapter
            meta = destination.meta
            if (destination.index === 0) chapterBlocks = meta.chapterBlocks
            traceState.code = null
            protectStoredSave = false
            reading = null
            drafts.clear()
            shellState.unlockedAll.value = cardsUnlocked(save)
            shellState.newPart.value = needsCards(save, meta)
            syncDeck()
            shellState.selectedCards.value = preselectCards(
              meta.deck, save.cardsByPart[meta.partId] ?? [], meta.partId, cardsUnlocked(save),
            )
            resumeAfterSettings = false
            shellState.settings.value = { ...save.settings }
            applySettingsClasses(save.settings)
            shellState.saveImport.value = null
            shellState.setNotice('Прогресс восстановлен из файла.')
            shellState.openDisclosure()
            showShell()
          },
        }
      })
      .catch((err: unknown) => {
        if (lifecycle.signal.aborted || revision !== importRevision) return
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

  const showShell = () => !lifecycle.signal.aborted && renderShell(shellHost, {
    state: shellState,
    bookTitle: meta.title,
    disclosureText: DISCLOSURE_TEXT,
    privacyText: platform.preview ? 'Фрагмент открыт для ознакомления. Прогресс хранится только до закрытия приложения.' : PRIVACY_TEXT,
    hasPosition: save.position !== null,
    appVersion: '0.0.0',
    runtimeLabel: platform.runtimeLabel,
    contentVersion: meta.contentVersion,
    locales: meta.locales ?? [meta.defaultLocale],
    onMountReader: (host) => {
      unmountReader()
      if (save.settings.sound && !audioEngine.isUnlocked()) void audioEngine.unlock()
      void openReader(host)
    },
    onUnmountReader: unmountReader,
    onSettingsChange: handleSettingsChange,
    onSimplifyVoicesChange: refreshPresentation,
    onScreenReaderModeChange: (next) => {
      refreshPresentation()
      announcer.announceRaw(next ? 'Режим скринридера включён, виртуализация отключена.' : 'Режим скринридера выключен.')
    },
    onClearLog: handleClearLog,
    onExportSave: handleExportSave,
    onDeferExport: deferExport,
    onImportSave: handleImportSave,
    onCopyErrorReport: handleCopyReport,
    ...(platform.exit ? { exit: platform.exit } : {}),
  })

  const unsubscribeShell = platform.onShellStatus?.((message) => {
    shellState.offlineStatus.value = message
  })
  const unsubscribeActivity = platform.onActivityChange?.((active) => {
    if (active) activeView?.refreshObserver()
    else captureAndSave()
  })
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') captureAndSave()
    else activeView?.refreshObserver()
  }, { signal: lifecycle.signal })
  window.addEventListener('pagehide', (event) => {
    activeView?.commitQuestions()
    captureAndSave()
    if (!event.persisted) closeReader()
  }, { signal: lifecycle.signal })

  const unsubscribe = shellState.screen.subscribe((screen) => {
    if (screen === 'disclosure' && pendingPart) {
      pendingPart = null
      shellState.newPart.value = false
      syncDeck()
      shellState.selectedCards.value = preselectCards(
        meta.deck, save.cardsByPart[meta.partId] ?? [], meta.partId, cardsUnlocked(save),
      )
    }
    if (screen !== 'settings') {
      importRevision++
      shellState.saveImport.value = null
    }
    if (screen === 'reader') return
    resumeAfterSettings = screen === 'settings' && activeView !== null
    captureAndSave()
    if (screen === 'disclosure' && save.position !== null) queueMicrotask(showShell)
  })
  const unsubscribeBack = platform.onBack?.(() => {
    if (lifecycle.signal.aborted) return false
    const pending = shellState.saveImport.value
    if (shellState.errorDialogOpen.value) shellState.closeErrorReport()
    else if (pending) {
      if (!pending.busy) pending.cancel()
    } else if (shellState.screen.value === 'settings') shellState.closeSettings()
    else if (shellState.screen.value !== 'disclosure') shellState.openDisclosure()
    else return false
    return true
  })

  function closeReader(): void {
    if (lifecycle.signal.aborted) return
    lifecycle.abort()
    unsubscribeActivity?.()
    unsubscribeBack?.()
    unsubscribeShell?.()
    unsubscribe()
    unmountReader()
    unmountShell(shellHost)
    announcer.dispose()
    audioSession.dispose()
    void audioEngine.dispose()
    cache.clear()
    drafts.clear()
    traceState.code = null
    reading = null
    shellHost.remove()
  }

  if (platform.lifetime?.aborted) {
    closeReader()
    return
  }
  platform.lifetime?.addEventListener('abort', closeReader, { once: true, signal: lifecycle.signal })
  showShell()
}

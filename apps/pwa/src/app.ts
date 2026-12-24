import { createAudioEngine, createPulseController } from '@gbe/audio'
import type { AudioBusName } from '@gbe/audio'
import {
  buildAtlasEntries,
  buildMotifIndex,
  collectPresentationClasses,
  createInitialSave,
  migrateSave,
  preselectCards,
  requiredCardCount,
  resolveReadingPosition,
} from '@gbe/core'
import type { CompiledChapter, ReaderSettings, ResolvedChapter, SaveFile, TraceCode } from '@gbe/format'
import { localizedReaderLabels, LOG_FLAG_HIGHLIGHT, LOG_FLAG_NOTE_OPENED } from '@gbe/format'
import {
  type AudioSessionPort,
  type HapticsPort,
  type KeyPort,
  type StoragePort,
  type WebLibrary,
  createWebClock,
  createWebShare,
  DEFAULT_SAVE_IMPORT_MAX_BYTES,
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
  createPager,
  createVisibilityObserver,
  detachScrollFrame,
  renderChapter,
  restoreReadingPosition,
} from '@gbe/reader-dom'
import type {
  PacingController,
  Pager,
  PresentationDecorationsHandle,
  RenderedChapter,
  VisibilityObserverHandle,
} from '@gbe/reader-dom'
import { createShellState, renderShell, unmountShell } from '@gbe/shell'
import { createChapterCache } from './chapter-cache.ts'
import { findSavedChapter, mountChapterNavigation, resolveSavedPosition } from './chapter-navigation.ts'
import type { PwaMeta } from './ir-decode.ts'
import { mountKnowledgeLocks } from './knowledge-locks.ts'
import { attachGlossary } from './glossary.ts'
import { mountInterrogations } from './interrogations.ts'
import { mountMemory } from './memory.ts'
import { beginReading, mountVersions, resumePacing, resumeRecap, switchReadingLocale, type ReadingSession } from './reading.ts'
import { attachTelemetry } from './telemetry.ts'
import { mountPageControls } from './page-controls.ts'
import { mountReadingControls } from './reading-controls.ts'
import { mountSceneSound } from './scene-sound.ts'
import { mountTraces } from './traces.ts'
import { nextRun, renderFinale } from './finale.ts'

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
  const retry = document.createElement('button')
  retry.className = 'gbe-button'
  retry.type = 'button'
  retry.appendChild(document.createTextNode('Попробовать снова'))
  retry.addEventListener('click', () => window.location.reload())
  box.append(heading, body, retry)
  root.appendChild(box)
}

function createNoopScrollFrameCallback() {
  return (): void => undefined
}

function needsCards(save: SaveFile, meta: PwaMeta): boolean {
  return !save.cardsByPart[meta.partId]?.length &&
    requiredCardCount(meta.deck, meta.partId, cardsUnlocked(save)) > 0
}

function cardsUnlocked(save: SaveFile): boolean {
  return save.runN > 1 || save.facts['reader.finished'] === String(save.runN)
}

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
    current = await cache.open(0).catch(error => {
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

  let activeObserver: VisibilityObserverHandle | null = null
  let activePacing: PacingController | null = null
  let activePager: Pager | null = null
  let pageControls: ReturnType<typeof mountPageControls> | null = null
  let activeControls: ReturnType<typeof mountReadingControls> | null = null
  let activeSound: ReturnType<typeof mountSceneSound> | null = null
  let activeRendered: RenderedChapter | null = null
  let activeLocks: ReturnType<typeof mountKnowledgeLocks> | null = null
  let reading: ReadingSession | null = null
  let detachGlossary: (() => void) | null = null
  let activeMemory: ReturnType<typeof mountMemory> | null = null
  let questions: ReturnType<typeof mountInterrogations> | null = null
  const drafts = new Map<string, string>()
  let stopTelemetry: (() => void) | null = null
  let traces: ReturnType<typeof mountTraces> | null = null
  const traceState: { code: TraceCode | null } = { code: null }
  let activeResolved: ResolvedChapter | null = null
  let activeDecorations: PresentationDecorationsHandle | null = null
  let unbindInputs: (() => void) | null = null
  let persistTimer: number | null = null

  const activeBuses = new Set<string>()
  const syncAudioBuses = (activeCards: readonly string[], soundEnabled: boolean): void => {
    const activeSet = new Set(activeCards)
    activeBuses.clear()
    for (let i = 0; i < meta.deck.cards.length; i++) {
      const card = meta.deck.cards[i]
      if (card !== undefined && activeSet.has(card.id) && card.audioBus !== null && card.audioBus.length > 0) {
        activeBuses.add(card.audioBus)
      }
    }
    platform.setPlaybackActive?.(soundEnabled && activeRendered !== null &&
      (activeBuses.has('music') || activeBuses.has('ambience')))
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
    const labels = meta.labels
      ? localizedReaderLabels(meta.labels, shellState.settings.value.locale, meta.defaultLocale)
      : null
    const atlasEntries = classSet.has('card-atlas')
      ? buildAtlasEntries(chapter, activeResolved, labels ? { speakers: labels.speakerLabels, themes: labels.themeLabels } : {})
      : []
    activeDecorations = attachPresentationDecorations(activeRendered.container, activeRendered, {
      classes,
      faces: {
        enabled: classSet.has('card-faces'), screenReaderMode: shellState.screenReaderMode.value,
        ...(labels ? { speakerLabels: labels.speakerLabels } : {}),
      },
      voices: { enabled: classSet.has('card-voices') },
      threads:
        motifIndex !== null
          ? {
              enabled: true,
              chapter,
              resolved: activeResolved,
              motifIndex,
              ...(labels ? { themeLabels: labels.themeLabels } : {}),
            }
          : { enabled: false, chapter, resolved: activeResolved, motifIndex: { byTheme: new Map() } },
      atlas: { enabled: classSet.has('card-atlas'), entries: atlasEntries },
    })
  }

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
    if (activeRendered === null || !activeRendered.container.isConnected) return
    const pacing = activePacing?.getState()
    const page = activePager && pacing?.effectivePace === 'flow' ? activePager.firstBlock() : null
    const pos = page !== null
      ? { block: page, offset: 0 }
      : activePager && pacing?.effectivePace === 'flow'
        ? save.position
        : captureReadingPosition(activeRendered, activeMemory?.coveredHeight() ?? 0, pacing)
    if (pos !== null) {
      save = { ...save, position: pos, lastOpenedAt: clock.nowMs() }
      persistSave()
    }
  }

  let navigation = 0
  const unmountReader = (): void => {
    navigation++
    platform.setPlaybackActive?.(false)
    activeSound?.dispose()
    activeSound = null
    stopTelemetry?.()
    stopTelemetry = null
    traces?.dispose()
    traces = null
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
    detachGlossary?.()
    detachGlossary = null
    activeMemory?.dispose()
    activeMemory = null
    const screen = shellState.screen.value
    questions?.dispose(screen !== 'settings' && screen !== 'cards')
    questions = null
    activeLocks?.dispose()
    activeLocks = null
    activeControls?.dispose()
    activeControls = null
    activePager?.dispose()
    activePager = null
    pageControls?.dispose()
    pageControls = null
    activeRendered?.destroy()
    activeRendered = null
    activeResolved = null
    activePacing = null
  }

  let pendingPart: { index: number; chapterId: string } | null = null
  const syncDeck = (source = current): void => {
    shellState.deck.value = source.meta.deck
    shellState.partId.value = source.meta.partId
    shellState.cardCosts.value = source.cardCosts ?? new Map()
    shellState.cardPreviews.value = source.cardPreviews ?? new Map()
    shellState.setPreview(shellState.availableCards()[0]?.id ?? null)
  }

  const restart = async (): Promise<void> => {
    const request = ++navigation
    const first = await cache.open(0)
    if (request !== navigation || !activeRendered) return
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
    if (!resume || !reading) reading = beginReading(chapter, meta, save, activeCards, clock.getTimeState(), now)
    else {
      switchReadingLocale(reading, chapter, meta, save.settings.locale || meta.defaultLocale)
      resumeRecap(reading, save.position)
    }
    const session = reading
    const { snapshot, resolved, classes } = session
    save = {
      ...save,
      contentVersion: meta.contentVersion,
      cardsByPart: { ...save.cardsByPart, [meta.partId]: activeCards },
      settings: { ...shellState.settings.value },
      lastOpenedAt: now,
    }
    activeResolved = resolved
    const srMode = shellState.screenReaderMode.value
    const paged = !srMode && save.settings.layout === 'pages'
    const body = mountChapterNavigation(host, current.index, current.chapterCount, paged, (index) => openReader(host, index))
    const rendered = renderChapter(body, resolved, {
      screenReaderMode: srMode, ...(paged ? { virtualizeAboveBlocks: resolved.blockCount } : {}),
    })
    activeRendered = rendered
    const locks = mountKnowledgeLocks({
      chapter,
      meta,
      snapshot,
      rendered,
      resolved,
      announcer,
      manifest: current.manifest,
      packs: current.packs,
      keys,
      screenReaderMode: srMode,
      getSave: () => save,
      onLocks: (next) => {
        if (activeRendered !== rendered) return
        save = { ...save, locks: next }
        persistSave()
      },
    })
    activeLocks = locks
    detachGlossary = attachGlossary(rendered, meta.glossary, classes.includes('card-decoder'), id => {
      if (!session.logging || !save.settings.log || activeRendered !== rendered) return
      const index = session.visit.indices.get(id)
      if (index === undefined) return
      const flags = session.visit.log.flags
      if ((flags[index] ?? 0) & LOG_FLAG_NOTE_OPENED) return
      session.visit.see(id)
      flags[index] = (flags[index] ?? 0) | LOG_FLAG_NOTE_OPENED
      scheduleSave()
    })
    questions = mountInterrogations({
      chapter, meta, resolved, rendered, announcer, drafts,
      witness: classes.includes('card-witness'),
      getSave: () => save,
      onCommit(laws, facts) {
        save = { ...save, laws, facts }
        persistSave()
      },
    })
    const first = rendered.blockIds[0]
    if (save.position === null && current.chapterCount > 1 && first !== undefined) {
      save = { ...save, position: { block: first, offset: 0 } }
    }
    applyActivePresentation(activeCards)
    announcer.announceCardChange(`активных ${activeCards.length}`)
    for (let i = 0; i < resolved.runCount; i++) {
      if (resolved.runs[i]?.ghost === true) {
        announcer.announceTextMutation()
        break
      }
    }

    const scenePace = chapter.scenes[0]?.pace ?? 'para'
    const sceneBySource = new Int32Array(chapter.blocks.length).fill(-1)
    for (let i = 0; i < chapter.scenes.length; i++) {
      const scene = chapter.scenes[i]!
      sceneBySource.fill(i, scene.firstBlock, scene.firstBlock + scene.blockCount)
    }
    const blockPaces = resolved.blocks.map(block => chapter.scenes[sceneBySource[block.source] ?? -1]?.pace ?? scenePace)
    let revealed = 0
    let endPanel: HTMLElement | undefined
    const pacing = createPacingController({
      rendered,
      readerSetting: srMode ? 'flow' : save.settings.pacing,
      blockPaces,
      scenePace,
      ...resumePacing(session, meta, save.position),
      onStateChange(state) {
        activeControls?.refresh(state)
        if (endPanel) endPanel.hidden = state.tempoActive || state.revealedBlocks < state.totalBlocks
        if (activeMemory?.endSummary) {
          activeMemory.endSummary.hidden = state.tempoActive || state.revealedBlocks < state.totalBlocks
          if (activeMemory.endSummary.hidden) activeMemory.endSummary.open = false
        }
        const pos = session.rememberPacing(rendered.blockIds, state)
        if (pos !== null) {
          save = { ...save, position: pos }
          scheduleSave()
        }
        activePager?.sync()
        if (revealed === state.revealedBlocks) return
        revealed = state.revealedBlocks
        activeObserver?.refresh()
      },
    })
    activePacing = pacing
    if (paged) {
      const following = current.index + 1
      pageControls = mountPageControls(host, body, following < current.chapterCount
        ? { nextChapter: () => void openReader(host, following) }
        : {})
    } else activeControls = mountReadingControls(host, rendered, pacing)
    host.classList.toggle('is-paged-reader', paged)
    revealed = pacing.getState().revealedBlocks
    activeMemory = mountMemory({
      memory: session.memory, rendered, screenReaderMode: srMode, getSave: () => save,
      onSkipRecap() {
        session.recapClosed = true
      },
      onHighlights(highlights) {
        if (session.logging && save.settings.log) {
          const marked = new Set(highlights.map(item => item.block))
          const flags = session.visit.log.flags
          for (const [id, index] of session.visit.indices) {
            const previous = flags[index] ?? 0
            flags[index] = marked.has(id) ? previous | LOG_FLAG_HIGHLIGHT : previous & ~LOG_FLAG_HIGHLIGHT
          }
        }
        save = { ...save, highlights }
        persistSave()
      },
    })
    if (activeMemory.endSummary) {
      const state = pacing.getState()
      activeMemory.endSummary.hidden = state.tempoActive || state.revealedBlocks < state.totalBlocks
      host.insertBefore(activeMemory.endSummary, host.querySelector(':scope > nav.gbe-toolbar'))
    }
    const savedReading = () => session.logging ? session.visit.saveInto(save) : save
    let readingSpeed: (() => number) | undefined
    const last = current.index === current.chapterCount - 1
    if (platform.preview && last) {
      const end = document.createElement('p')
      end.className = 'gbe-note'
      end.appendChild(document.createTextNode('Конец ознакомительного фрагмента.'))
      host.appendChild(end)
      endPanel = end
    }
    if (!platform.preview) endPanel = mountVersions(host, chapter, meta, session, last, savedReading, () => {
      questions?.commit()
      save = { ...save, facts: { ...save.facts, 'reader.finished': String(save.runN) } }
      shellState.unlockedAll.value = true
      persistSave()
    }, panel => renderFinale(panel, {
      chapter, meta, session, last, save: savedReading(), getSave: savedReading, chapterBlocks, restart,
    }))
    if (endPanel) {
      const state = pacing.getState()
      endPanel.hidden = state.tempoActive || state.revealedBlocks < state.totalBlocks
    }
    if (!paged) unbindInputs = pacing.bindInputs(body)
    activeSound = mountSceneSound({
      chapter, audio: audioEngine, pulse: pulseController, buses: activeBuses, host, onTrackChange: platform.onTrackChange,
    })
    activeObserver = createVisibilityObserver({
      rendered,
      pacing,
      isRevealed: index => index < revealed,
      onVisible(index) {
        if (activeRendered !== rendered || document.hidden || !session.logging || !save.settings.log) return
        const id = rendered.blockIds[index]
        if (id && session.visit.see(id)) scheduleSave()
      },
      onChange(sample) {
        if (activeRendered !== rendered || sample.primaryIndex < 0 || document.hidden) return
        traces?.moveTo(sample.primaryIndex)
        const block = resolved.blocks[sample.primaryIndex]
        if (!block) return
        const index = sceneBySource[block.source] ?? -1
        activeSound?.select(index)
      },
    })
    stopTelemetry = attachTelemetry({
      chapter, resolved, rendered, observer: activeObserver, visit: session.visit,
      enabled: () => session.logging && save.settings.log,
      onSpeedSource: read => { readingSpeed = read },
      onChange: scheduleSave,
    })
    traces = mountTraces({
      state: traceState, chapterBlocks,
      ...(platform.linkQuery ? { linkQuery: platform.linkQuery } : {}),
      meta, chapter, rendered, resolved, getSave: savedReading, ...(readingSpeed ? { speed: readingSpeed } : {}),
    })
    traces.moveTo(activeObserver.getSample().primaryIndex)
    attachScrollFrame(window, createNoopScrollFrameCallback())

    if (paged && pageControls) {
      const controls = pageControls
      const pager = createPager({
        rendered, pacing,
        keepOnEveryPage: '.gbe-memory, .gbe-traces',
        reservedHeight: controls.height,
        onChange(state) {
          controls.refresh(state)
          activeObserver?.refresh()
        },
      })
      activePager = pager
      const target = resolveReadingPosition(save.position, meta.blockOrder, resolved)
      if (target !== null && !activeMemory?.recap?.isConnected) pager.show(rendered.blockIds.indexOf(target.block))
      pager.sync()
      controls.attach(pager)
      unbindInputs = pager.bindInputs(host)
    }

    const restore = () => paged ? Promise.resolve() : restoreReadingPosition(body, rendered, save.position, meta.blockOrder, resolved, {
      scrollContainer: {
        get scrollTop() {
          return window.scrollY
        },
        set scrollTop(value: number) {
          window.scrollTo({ top: value, behavior: 'instant' })
        },
        scrollTo: (opts) => window.scrollTo(opts),
      },
      viewportTop: activeMemory?.coveredHeight() ?? 0,
    }).then(() => {
      if (activeRendered === rendered && activeMemory?.recap?.isConnected) {
        activeMemory.recap.scrollIntoView({ block: 'start' })
      }
    })
    if (meta.locks?.length) {
      void locks.ready.then(() => {
        if (activeRendered === rendered && body.isConnected) void restore()
      }).catch(() => {
        if (activeRendered === rendered) shellState.setNotice('Не удалось восстановить закрытые фрагменты.')
      })
    } else {
      void restore()
    }
    persistSave()
    cache.prefetch()
  }

  let resumeAfterSettings = false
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
      if (target !== undefined || pending) {
        save = { ...save, position: null }
      }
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
      if (target === undefined || !activeRendered) shellState.openDisclosure()
    } finally {
      host.removeAttribute('aria-busy')
    }
  }

  const onVisibilityChange = (): void => {
    if (document.visibilityState === 'hidden') captureAndSave()
    else activeObserver?.refresh()
  }
  const lifecycle = new AbortController()
  const unsubscribeShell = platform.onShellStatus?.(message => {
    shellState.offlineStatus.value = message
  })
  const unsubscribeActivity = platform.onActivityChange?.(active => {
    if (active) activeObserver?.refresh()
    else captureAndSave()
  })
  document.addEventListener('visibilitychange', onVisibilityChange, { signal: lifecycle.signal })
  window.addEventListener('pagehide', (event) => {
    questions?.commit()
    captureAndSave()
    if (!event.persisted) {
      closeReader()
    }
  }, { signal: lifecycle.signal })

  const handleSettingsChange = (next: ReaderSettings): void => {
    if (!next.log && reading) reading.logging = false
    if (next.locale !== save.settings.locale && save.position) {
      save = { ...save, position: { block: save.position.block, offset: 0 } }
    }
    save = { ...save, settings: { ...next } }
    applySettingsClasses(next)
    activePacing?.setReaderSetting(shellState.screenReaderMode.value ? 'flow' : next.pacing)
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
    traceState.code = null
    if (protectStoredSave) {
      shellState.setNotice('Не удалось прочитать прежнее сохранение. Повторите запуск перед очисткой журнала.')
      return
    }
    stopTelemetry?.()
    stopTelemetry = null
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
      if (platform.exportSave) {
        if (await platform.exportSave(save, clock.nowMs()) === 'cancelled') {
          shellState.setNotice('Экспорт отменён.')
          return
        }
      } else if (!downloadSaveFile(save, clock.nowMs())) throw new Error('export-unavailable')
      deferExport()
      shellState.setNotice('Файл сохранения подготовлен.')
    } catch (err: unknown) {
      shellState.recordError(err, 'save-export')
      shellState.setNotice('Не удалось экспортировать сейв.')
    }
  }

  let importRevision = 0
  const handleImportSave = (file: File): void => {
    const revision = ++importRevision
    if (!file.size || file.size > DEFAULT_SAVE_IMPORT_MAX_BYTES) {
      shellState.setNotice('Для импорта нужен непустой файл сохранения объёмом до 1 МБ.')
      return
    }
    void file
      .text()
      .then((text) => {
        if (lifecycle.signal.aborted || revision !== importRevision || shellState.screen.value !== 'settings') return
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
        const candidate = { ...res.save, position: resolveSavedPosition(res.save, chapterBlocks, meta.chapterOrder) }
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
                if (destination.meta.contentVersion !== meta.contentVersion ||
                    (meta.chapterOrder && destination.meta.chapterId !== meta.chapterOrder[index])) {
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
    onSimplifyVoicesChange: handleSimplifyVoicesChange,
    onScreenReaderModeChange: handleScreenReaderModeChange,
    onClearLog: handleClearLog,
    onExportSave: handleExportSave,
    onDeferExport: deferExport,
    onImportSave: handleImportSave,
    onCopyErrorReport: handleCopyReport,
    ...(platform.exit ? { exit: platform.exit } : {}),
  })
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
    resumeAfterSettings = screen === 'settings' && activeRendered !== null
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
  function closeReader() {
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

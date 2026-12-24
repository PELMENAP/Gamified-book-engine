import type { AudioEngine, PulseController } from '@gbe/audio'
import { resolveReadingPosition } from '@gbe/core'
import { LOG_FLAG_HIGHLIGHT, LOG_FLAG_NOTE_OPENED } from '@gbe/format'
import type { CompiledChapter, ReadingPosition, ReaderSettings, ResolvedChapter, SaveFile, TraceCode } from '@gbe/format'
import type { KeyPort } from '@gbe/platform'
import {
  attachScrollFrame,
  captureReadingPosition,
  createPacingController,
  createPager,
  createVisibilityObserver,
  detachScrollFrame,
  renderChapter,
  restoreReadingPosition,
} from '@gbe/reader-dom'
import type {
  LiveAnnouncer,
  PacingController,
  Pager,
  PresentationDecorationsHandle,
  RenderedChapter,
  VisibilityObserverHandle,
} from '@gbe/reader-dom'
import type { CachedChapter } from './chapter-cache.ts'
import { mountChapterNavigation } from './chapter-navigation.ts'
import { renderFinale } from './finale.ts'
import { attachGlossary } from './glossary.ts'
import { mountInterrogations } from './interrogations.ts'
import type { PwaMeta } from './ir-decode.ts'
import { mountKnowledgeLocks } from './knowledge-locks.ts'
import { mountMemory } from './memory.ts'
import { mountPageControls } from './page-controls.ts'
import {
  attachReaderPresentation,
  buildSceneBySource,
  createWindowScrollContainer,
  syncAudioBuses,
} from './reader-presentation.ts'
import { mountReadingControls } from './reading-controls.ts'
import { mountVersions, resumePacing, type ReadingSession } from './reading.ts'
import { mountSceneSound } from './scene-sound.ts'
import { attachTelemetry } from './telemetry.ts'
import { mountTraces } from './traces.ts'

function createNoopScrollFrameCallback() {
  return (): void => undefined
}

export interface ReaderViewOptions {
  host: HTMLElement
  current: CachedChapter
  chapter: CompiledChapter
  meta: PwaMeta
  chapterBlocks: readonly (readonly string[])[] | undefined
  session: ReadingSession
  activeCards: readonly string[]
  screenReaderMode: boolean
  simplifyVoices: boolean
  preview?: boolean
  linkQuery?: string
  audioEngine: AudioEngine
  pulseController: PulseController
  announcer: LiveAnnouncer
  keys: KeyPort<CryptoKey>
  drafts: Map<string, string>
  traceState: { code: TraceCode | null }
  activeBuses: Set<string>
  setPlaybackActive?: (active: boolean) => void
  onTrackChange?: (listener: (track: string, available: boolean) => void) => () => void
  getSave: () => SaveFile
  setSave: (next: SaveFile) => void
  persistSave: () => void
  scheduleSave: () => void
  onOpenChapter: (index: number) => Promise<void>
  onUnlockAll: () => void
  onRestart: () => Promise<void>
  onNotice: (message: string) => void
}

export interface MountedReaderView {
  rendered: RenderedChapter
  resolved: ResolvedChapter
  applyPresentation: (
    activeCards: readonly string[],
    soundEnabled: boolean,
    simplifyVoices: boolean,
    screenReaderMode: boolean,
  ) => void
  setPacingSetting: (setting: ReaderSettings['pacing']) => void
  refreshObserver: () => void
  commitQuestions: () => void
  stopTelemetry: () => void
  capturePosition: (fallback: ReadingPosition | null) => ReadingPosition | null
  stopBackground: () => void
  dispose: (clearDrafts: boolean) => void
}

export function mountReaderView(options: ReaderViewOptions): MountedReaderView {
  const {
    host,
    current,
    chapter,
    meta,
    chapterBlocks,
    session,
    screenReaderMode,
    audioEngine,
    pulseController,
    announcer,
    keys,
    drafts,
    traceState,
    activeBuses,
    setPlaybackActive,
    onTrackChange,
    getSave,
    setSave,
    persistSave,
    scheduleSave,
    onOpenChapter,
    onUnlockAll,
    onRestart,
    onNotice,
  } = options
  const { snapshot, resolved, classes } = session
  const paged = !screenReaderMode && getSave().settings.layout === 'pages'
  const body = mountChapterNavigation(host, current.index, current.chapterCount, paged, onOpenChapter)
  const rendered = renderChapter(body, resolved, {
    screenReaderMode,
    ...(paged ? { virtualizeAboveBlocks: resolved.blockCount } : {}),
  })

  let disposed = false
  let activeDecorations: PresentationDecorationsHandle | null = null
  let activeObserver: VisibilityObserverHandle | null = null
  let activeControls: ReturnType<typeof mountReadingControls> | null = null
  let activePager: Pager | null = null
  let pageControls: ReturnType<typeof mountPageControls> | null = null
  let activeMemory: ReturnType<typeof mountMemory> | null = null
  let activeSound: ReturnType<typeof mountSceneSound> | null = null
  let stopTelemetryFn: (() => void) | null = null
  let traces: ReturnType<typeof mountTraces> | null = null
  let unbindInputs: (() => void) | null = null
  let endPanel: HTMLElement | undefined
  let readingSpeed: (() => number) | undefined

  const isActive = () => !disposed

  const applyPresentation = (
    activeCards: readonly string[],
    soundEnabled: boolean,
    simplifyVoices: boolean,
    srMode: boolean,
  ): void => {
    syncAudioBuses({
      meta,
      activeCards,
      soundEnabled,
      activeBuses,
      hasRendered: !disposed,
      audioEngine,
      pulseController,
      ...(setPlaybackActive ? { setPlaybackActive } : {}),
    })
    activeDecorations?.dispose()
    activeDecorations = null
    if (disposed) return
    activeDecorations = attachReaderPresentation({
      meta,
      chapter,
      rendered,
      resolved,
      activeCards,
      locale: getSave().settings.locale,
      simplifyVoices,
      screenReaderMode: srMode,
    })
  }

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
    screenReaderMode,
    getSave,
    onLocks: (next) => {
      if (!isActive()) return
      setSave({ ...getSave(), locks: next })
      persistSave()
    },
  })

  const detachGlossary = attachGlossary(rendered, meta.glossary, classes.includes('card-decoder'), (id) => {
    const save = getSave()
    if (!session.logging || !save.settings.log || !isActive()) return
    const index = session.visit.indices.get(id)
    if (index === undefined) return
    const flags = session.visit.log.flags
    if ((flags[index] ?? 0) & LOG_FLAG_NOTE_OPENED) return
    session.visit.see(id)
    flags[index] = (flags[index] ?? 0) | LOG_FLAG_NOTE_OPENED
    scheduleSave()
  })

  const questions = mountInterrogations({
    chapter,
    meta,
    resolved,
    rendered,
    announcer,
    drafts,
    witness: classes.includes('card-witness'),
    getSave,
    onCommit(laws, facts) {
      setSave({ ...getSave(), laws, facts })
      persistSave()
    },
  })

  const first = rendered.blockIds[0]
  if (getSave().position === null && current.chapterCount > 1 && first !== undefined) {
    setSave({ ...getSave(), position: { block: first, offset: 0 } })
  }

  applyPresentation(options.activeCards, getSave().settings.sound, options.simplifyVoices, screenReaderMode)
  announcer.announceCardChange(`активных ${options.activeCards.length}`)
  for (let i = 0; i < resolved.runCount; i++) {
    if (resolved.runs[i]?.ghost === true) {
      announcer.announceTextMutation()
      break
    }
  }

  const scenePace = chapter.scenes[0]?.pace ?? 'para'
  const sceneBySource = buildSceneBySource(chapter)
  const blockPaces = resolved.blocks.map(
    (block) => chapter.scenes[sceneBySource[block.source] ?? -1]?.pace ?? scenePace,
  )
  let revealed = 0
  const pacing: PacingController = createPacingController({
    rendered,
    readerSetting: screenReaderMode ? 'flow' : getSave().settings.pacing,
    blockPaces,
    scenePace,
    ...resumePacing(session, meta, getSave().position),
    onStateChange(state) {
      activeControls?.refresh(state)
      if (endPanel) endPanel.hidden = state.tempoActive || state.revealedBlocks < state.totalBlocks
      if (activeMemory?.endSummary) {
        activeMemory.endSummary.hidden = state.tempoActive || state.revealedBlocks < state.totalBlocks
        if (activeMemory.endSummary.hidden) activeMemory.endSummary.open = false
      }
      const pos = session.rememberPacing(rendered.blockIds, state)
      if (pos !== null) {
        setSave({ ...getSave(), position: pos })
        scheduleSave()
      }
      activePager?.sync()
      if (revealed === state.revealedBlocks) return
      revealed = state.revealedBlocks
      activeObserver?.refresh()
    },
  })

  if (paged) {
    const following = current.index + 1
    pageControls = mountPageControls(
      host,
      body,
      following < current.chapterCount ? { nextChapter: () => void onOpenChapter(following) } : {},
    )
  } else {
    activeControls = mountReadingControls(host, rendered, pacing)
  }
  host.classList.toggle('is-paged-reader', paged)
  revealed = pacing.getState().revealedBlocks

  activeMemory = mountMemory({
    memory: session.memory,
    rendered,
    screenReaderMode,
    getSave,
    onSkipRecap() {
      session.recapClosed = true
    },
    onHighlights(highlights) {
      const save = getSave()
      if (session.logging && save.settings.log) {
        const marked = new Set(highlights.map((item) => item.block))
        const flags = session.visit.log.flags
        for (const [id, index] of session.visit.indices) {
          const previous = flags[index] ?? 0
          flags[index] = marked.has(id) ? previous | LOG_FLAG_HIGHLIGHT : previous & ~LOG_FLAG_HIGHLIGHT
        }
      }
      setSave({ ...getSave(), highlights })
      persistSave()
    },
  })
  if (activeMemory.endSummary) {
    const state = pacing.getState()
    activeMemory.endSummary.hidden = state.tempoActive || state.revealedBlocks < state.totalBlocks
    host.insertBefore(activeMemory.endSummary, host.querySelector(':scope > nav.gbe-toolbar'))
  }

  const savedReading = () => (session.logging ? session.visit.saveInto(getSave()) : getSave())
  const last = current.index === current.chapterCount - 1
  if (options.preview && last) {
    const end = document.createElement('p')
    end.className = 'gbe-note'
    end.appendChild(document.createTextNode('Конец ознакомительного фрагмента.'))
    host.appendChild(end)
    endPanel = end
  }
  if (!options.preview) {
    endPanel = mountVersions(
      host,
      chapter,
      meta,
      session,
      last,
      savedReading,
      () => {
        questions.commit()
        const save = getSave()
        setSave({ ...save, facts: { ...save.facts, 'reader.finished': String(save.runN) } })
        onUnlockAll()
        persistSave()
      },
      (panel) =>
        renderFinale(panel, {
          chapter,
          meta,
          session,
          last,
          save: savedReading(),
          getSave: savedReading,
          chapterBlocks,
          restart: onRestart,
        }),
    )
  }
  if (endPanel) {
    const state = pacing.getState()
    endPanel.hidden = state.tempoActive || state.revealedBlocks < state.totalBlocks
  }
  if (!paged) unbindInputs = pacing.bindInputs(body)

  activeSound = mountSceneSound({
    chapter,
    audio: audioEngine,
    pulse: pulseController,
    buses: activeBuses,
    host,
    onTrackChange,
  })
  activeObserver = createVisibilityObserver({
    rendered,
    pacing,
    isRevealed: (index) => index < revealed,
    onVisible(index) {
      const save = getSave()
      if (!isActive() || document.hidden || !session.logging || !save.settings.log) return
      const id = rendered.blockIds[index]
      if (id && session.visit.see(id)) scheduleSave()
    },
    onChange(sample) {
      if (!isActive() || sample.primaryIndex < 0 || document.hidden) return
      traces?.moveTo(sample.primaryIndex)
      const block = resolved.blocks[sample.primaryIndex]
      if (!block) return
      const index = sceneBySource[block.source] ?? -1
      activeSound?.select(index)
    },
  })
  stopTelemetryFn = attachTelemetry({
    chapter,
    resolved,
    rendered,
    observer: activeObserver,
    visit: session.visit,
    enabled: () => session.logging && getSave().settings.log,
    onSpeedSource: (read) => {
      readingSpeed = read
    },
    onChange: scheduleSave,
  })
  traces = mountTraces({
    state: traceState,
    chapterBlocks,
    ...(options.linkQuery ? { linkQuery: options.linkQuery } : {}),
    meta,
    chapter,
    rendered,
    resolved,
    getSave: savedReading,
    ...(readingSpeed ? { speed: readingSpeed } : {}),
  })
  traces.moveTo(activeObserver.getSample().primaryIndex)
  attachScrollFrame(window, createNoopScrollFrameCallback())

  if (paged && pageControls) {
    const controls = pageControls
    const pager = createPager({
      rendered,
      pacing,
      keepOnEveryPage: '.gbe-memory, .gbe-traces',
      reservedHeight: controls.height,
      onChange(state) {
        controls.refresh(state)
        activeObserver?.refresh()
      },
    })
    activePager = pager
    const target = resolveReadingPosition(getSave().position, meta.blockOrder, resolved)
    if (target !== null && !activeMemory.recap?.isConnected) {
      pager.show(rendered.blockIds.indexOf(target.block))
    }
    pager.sync()
    controls.attach(pager)
    unbindInputs = pager.bindInputs(host)
  }

  const restore = () =>
    paged
      ? Promise.resolve()
      : restoreReadingPosition(body, rendered, getSave().position, meta.blockOrder, resolved, {
          scrollContainer: createWindowScrollContainer(),
          viewportTop: activeMemory?.coveredHeight() ?? 0,
        }).then(() => {
          if (isActive() && activeMemory?.recap?.isConnected) {
            activeMemory.recap.scrollIntoView({ block: 'start' })
          }
        })
  if (meta.locks?.length) {
    void locks.ready
      .then(() => {
        if (isActive() && body.isConnected) void restore()
      })
      .catch(() => {
        if (isActive()) onNotice('Не удалось восстановить закрытые фрагменты.')
      })
  } else {
    void restore()
  }

  return {
    rendered,
    resolved,
    applyPresentation,
    setPacingSetting(setting) {
      pacing.setReaderSetting(setting)
    },
    refreshObserver() {
      activeObserver?.refresh()
    },
    commitQuestions() {
      questions.commit()
    },
    stopTelemetry() {
      stopTelemetryFn?.()
      stopTelemetryFn = null
    },
    capturePosition(fallback) {
      if (!rendered.container.isConnected) return null
      const state = pacing.getState()
      const page = activePager && state.effectivePace === 'flow' ? activePager.firstBlock() : null
      if (page !== null) return { block: page, offset: 0 }
      if (activePager && state.effectivePace === 'flow') return fallback
      return captureReadingPosition(rendered, activeMemory?.coveredHeight() ?? 0, state)
    },
    stopBackground() {
      activeSound?.dispose()
      activeSound = null
      stopTelemetryFn?.()
      stopTelemetryFn = null
      traces?.dispose()
      traces = null
    },
    dispose(clearDrafts) {
      disposed = true
      detachScrollFrame()
      unbindInputs?.()
      unbindInputs = null
      activeDecorations?.dispose()
      activeDecorations = null
      activeObserver?.disconnect()
      activeObserver = null
      detachGlossary()
      activeMemory?.dispose()
      activeMemory = null
      questions.dispose(clearDrafts)
      locks.dispose()
      activeControls?.dispose()
      activeControls = null
      activePager?.dispose()
      activePager = null
      pageControls?.dispose()
      pageControls = null
      rendered.destroy()
    },
  }
}

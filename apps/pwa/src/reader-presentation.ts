import type { AudioEngine, AudioBusName, PulseController } from '@gbe/audio'
import {
  buildAtlasEntries,
  buildMotifIndex,
  collectPresentationClasses,
  requiredCardCount,
} from '@gbe/core'
import { localizedReaderLabels } from '@gbe/format'
import type { CompiledChapter, ReaderSettings, ResolvedChapter, SaveFile } from '@gbe/format'
import { applyPresentationClasses, attachPresentationDecorations } from '@gbe/reader-dom'
import type { PresentationDecorationsHandle, RenderedChapter } from '@gbe/reader-dom'
import type { PwaMeta } from './ir-decode.ts'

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

const AUDIO_BUS_NAMES: readonly AudioBusName[] = ['ambience', 'music', 'pulse']

export function applySettingsClasses(settings: ReaderSettings): void {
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

export function renderFatalError(root: HTMLElement, message: string): void {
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

export function cardsUnlocked(save: SaveFile): boolean {
  return save.runN > 1 || save.facts['reader.finished'] === String(save.runN)
}

export function needsCards(save: SaveFile, meta: PwaMeta): boolean {
  return !save.cardsByPart[meta.partId]?.length &&
    requiredCardCount(meta.deck, meta.partId, cardsUnlocked(save)) > 0
}

export function buildSceneBySource(chapter: CompiledChapter): Int32Array {
  const sceneBySource = new Int32Array(chapter.blocks.length).fill(-1)
  for (let i = 0; i < chapter.scenes.length; i++) {
    const scene = chapter.scenes[i]!
    sceneBySource.fill(i, scene.firstBlock, scene.firstBlock + scene.blockCount)
  }
  return sceneBySource
}

export function createWindowScrollContainer() {
  return {
    get scrollTop(): number {
      return window.scrollY
    },
    set scrollTop(value: number) {
      window.scrollTo({ top: value, behavior: 'instant' })
    },
    scrollTo: (opts: ScrollToOptions) => window.scrollTo(opts),
  }
}

export interface AudioBusSyncOptions {
  meta: PwaMeta
  activeCards: readonly string[]
  soundEnabled: boolean
  activeBuses: Set<string>
  hasRendered: boolean
  audioEngine: AudioEngine
  pulseController: PulseController
  setPlaybackActive?: (active: boolean) => void
}

export function syncAudioBuses(options: AudioBusSyncOptions): void {
  const {
    meta,
    activeCards,
    soundEnabled,
    activeBuses,
    hasRendered,
    audioEngine,
    pulseController,
    setPlaybackActive,
  } = options
  const activeSet = new Set(activeCards)
  activeBuses.clear()
  for (let i = 0; i < meta.deck.cards.length; i++) {
    const card = meta.deck.cards[i]
    if (card !== undefined && activeSet.has(card.id) && card.audioBus !== null && card.audioBus.length > 0) {
      activeBuses.add(card.audioBus)
    }
  }
  setPlaybackActive?.(soundEnabled && hasRendered && (activeBuses.has('music') || activeBuses.has('ambience')))
  for (const bus of AUDIO_BUS_NAMES) {
    audioEngine.setBusEnabled(bus, soundEnabled && activeBuses.has(bus))
  }
  if (!soundEnabled || !activeBuses.has('pulse')) pulseController.clear()
}

export interface PresentationAttachOptions {
  meta: PwaMeta
  chapter: CompiledChapter
  rendered: RenderedChapter
  resolved: ResolvedChapter
  activeCards: readonly string[]
  locale: string
  simplifyVoices: boolean
  screenReaderMode: boolean
}

export function attachReaderPresentation(
  options: PresentationAttachOptions,
): PresentationDecorationsHandle {
  const {
    meta,
    chapter,
    rendered,
    resolved,
    activeCards,
    locale,
    simplifyVoices,
    screenReaderMode,
  } = options
  const classes = collectPresentationClasses(meta.deck, activeCards, { simplifyVoices })
  applyPresentationClasses(document.documentElement, classes)
  const classSet = new Set(classes)
  const motifIndex = classSet.has('card-threads') ? buildMotifIndex(chapter, resolved) : null
  const labels = meta.labels
    ? localizedReaderLabels(meta.labels, locale, meta.defaultLocale)
    : null
  const atlasEntries = classSet.has('card-atlas')
    ? buildAtlasEntries(chapter, resolved, labels ? { speakers: labels.speakerLabels, themes: labels.themeLabels } : {})
    : []
  return attachPresentationDecorations(rendered.container, rendered, {
    classes,
    faces: {
      enabled: classSet.has('card-faces'),
      screenReaderMode,
      ...(labels ? { speakerLabels: labels.speakerLabels } : {}),
    },
    voices: { enabled: classSet.has('card-voices') },
    threads:
      motifIndex !== null
        ? {
            enabled: true,
            chapter,
            resolved,
            motifIndex,
            ...(labels ? { themeLabels: labels.themeLabels } : {}),
          }
        : { enabled: false, chapter, resolved, motifIndex: { byTheme: new Map() } },
    atlas: { enabled: classSet.has('card-atlas'), entries: atlasEntries },
  })
}

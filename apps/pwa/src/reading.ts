import {
  buildReaderSnapshot, collectPresentationClasses, createChapterVisit, resolveReading, resolveReadingPosition, seenVersions,
} from '@gbe/core'
import type { BlockId, CompiledChapter, ReaderSnapshot, ReadingPosition, SaveFile, TimeState } from '@gbe/format'
import type { PacingState } from '@gbe/reader-dom'
import type { PwaMeta } from './ir-decode.ts'
import { prepareMemory } from './memory.ts'

interface Opening {
  readonly partStart: boolean
  readonly previousOpen: number
  readonly now: number
}

function resolveSessionText(
  chapter: CompiledChapter, meta: PwaMeta, snapshot: ReaderSnapshot, classes: readonly string[], opening: Opening,
) {
  const resolved = resolveReading(chapter, snapshot, classes.includes('card-recall'), meta.glossary, meta.translations)
  const memory = prepareMemory({ chapter, resolved, meta, snapshot, ...opening })
  return { resolved, memory }
}

export function beginReading(
  chapter: CompiledChapter, meta: PwaMeta, save: SaveFile, activeCards: string[], time: TimeState, now: number,
) {
  const partStart = !Object.hasOwn(save.cardsByPart, meta.partId)
  const previousOpen = save.lastOpenedAt
  const visit = createChapterVisit(chapter, save)
  const snapshot = buildReaderSnapshot({
    save, partId: meta.partId, chapterId: meta.chapterId, deck: meta.deck, laws: meta.laws,
    blockIds: meta.blockOrder, time, glossaryStage: 0, defaultLocale: meta.defaultLocale, activeCards,
  })
  snapshot.decayStages = visit.stages
  const classes = collectPresentationClasses(meta.deck, activeCards)
  const opening = { partStart, previousOpen, now }
  const { resolved, memory } = resolveSessionText(chapter, meta, snapshot, classes, opening)
  const tempo: { block: BlockId | null, words: number } = { block: null, words: 0 }
  const rememberPacing = (blocks: readonly BlockId[], state: PacingState): ReadingPosition | null => {
    if (state.effectivePace === 'flow') return null
    const block = blocks[state.revealedBlocks - 1]
    if (block === undefined) return null
    tempo.block = block
    tempo.words = state.tempoWordsRevealed
    return { block, offset: 0 }
  }
  return { visit, snapshot, resolved, classes, memory, opening, logging: save.settings.log, recapClosed: false, tempo, rememberPacing }
}

export type ReadingSession = ReturnType<typeof beginReading>

export function switchReadingLocale(session: ReadingSession, chapter: CompiledChapter, meta: PwaMeta, locale: string) {
  const next = locale || meta.defaultLocale || ''
  if (session.snapshot.locale === next) return
  const snapshot = { ...session.snapshot, locale: next }
  const { resolved, memory } = resolveSessionText(chapter, meta, snapshot, session.classes, session.opening)
  session.snapshot.locale = next
  session.resolved = resolved
  session.memory = memory
  session.tempo.block = null
  session.tempo.words = 0
}

export function resumeRecap(session: ReadingSession, position: ReadingPosition | null) {
  const first = session.resolved.blocks[0]?.id
  session.recapClosed ||= position !== null && position.block !== first
  if (session.recapClosed) session.memory.recap = null
}

export function resumePacing(session: ReadingSession, meta: PwaMeta, position: ReadingPosition | null) {
  const initialBlockId = resolveReadingPosition(position, meta.blockOrder, session.resolved)?.block ?? null
  const sameBlock = initialBlockId !== null && initialBlockId === position?.block && initialBlockId === session.tempo.block
  return { initialBlockId, initialTempoWords: sameBlock ? session.tempo.words : 1 }
}

export function mountVersions(
  host: HTMLElement, chapter: CompiledChapter, meta: PwaMeta, session: ReadingSession,
  last: boolean, getSave: () => SaveFile, finish: () => void, after: (panel: HTMLElement) => void,
) {
  const { visit, snapshot } = session
  const finished = getSave().facts['reader.finished'] === String(getSave().runN)
  if (!last && !finished) return
  const panel = document.createElement('section')
  panel.className = 'gbe-versions'
  panel.setAttribute('aria-label', 'После финала')
  const show = () => {
    panel.replaceChildren()
    after(panel)
    const heading = document.createElement('h2')
    heading.appendChild(document.createTextNode('Прочитанные версии этой главы'))
    panel.appendChild(heading)
    let count = 0
    if (getSave().settings.log && session.logging) {
      for (const [index, block] of chapter.blocks.entries()) {
        if (!visit.log.decayStage[index]) continue
        const details = document.createElement('details')
        const summary = document.createElement('summary')
        summary.appendChild(document.createTextNode('Абзац ' + (index + 1)))
        details.appendChild(summary)
        details.addEventListener('toggle', () => {
          if (!details.open) {
            details.replaceChildren(summary)
            return
          }
          if (details.childElementCount > 1 || !getSave().settings.log) return
          for (const text of seenVersions(chapter, snapshot, visit, block.id, meta.glossary, meta.translations)) {
            const paragraph = document.createElement('p')
            paragraph.appendChild(document.createTextNode(text))
            details.appendChild(paragraph)
          }
        })
        panel.appendChild(details)
        count++
      }
    }
    if (!count) panel.appendChild(document.createTextNode('Здесь пока нет прочитанных вариантов.'))
    heading.tabIndex = -1
    heading.focus()
  }
  const button = document.createElement('button')
  button.type = 'button'
  button.className = 'gbe-button'
  button.appendChild(document.createTextNode(finished ? 'После финала' : 'Завершить чтение'))
  button.addEventListener('click', () => {
    if (!finished) finish()
    show()
  })
  panel.appendChild(button)
  host.appendChild(panel)
  return panel
}

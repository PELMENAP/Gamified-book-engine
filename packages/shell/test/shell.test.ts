import { describe, expect, it } from 'vitest'
import { SAVE_SCHEMA_VERSION, SOURCE_FORMAT } from '@gbe/format'
import type { CardGroup, CardSource, DeckSource, ReaderSettings } from '@gbe/format'
import { buildSafeErrorReport, createShellState, formatCardCostLabel, formatSafeErrorReport } from '../src/index.ts'

function makeCard(
  id: string,
  group: CardGroup,
  unlockPart: number,
  excludes: readonly string[] = [],
): CardSource {
  return {
    id,
    group,
    affectsText: group === 'text' || group === 'rule',
    unlockPart,
    excludes: excludes.slice(),
    title: { ru: `Карта ${id}` },
    blurb: { ru: `Описание ${id}` },
    preview: `preview-${id}`,
    presentationClass: group === 'view' ? `view-${id}` : group === 'sense' ? `sense-${id}` : null,
    audioBus: group === 'sense' ? `bus-${id}` : null,
  }
}

function makeSettings(): ReaderSettings {
  return {
    pacing: 'authored', layout: 'pages',
    fontScale: 1,
    lineHeight: 1.65,
    font: 'default',
    theme: 'system',
    contrast: 'normal',
    sound: true,
    log: true,
    locale: 'ru',
  }
}

function makeDeck(): DeckSource {
  return {
    format: SOURCE_FORMAT,
    availableByPart: { '01': 8 },
    cards: [
      makeCard('a', 'text', 1),
      makeCard('b', 'text', 1, ['c']),
      makeCard('c', 'text', 1, ['b']),
      makeCard('d', 'view', 1),
      makeCard('e', 'view', 1),
      makeCard('f', 'sense', 1),
      makeCard('g', 'sense', 1),
      makeCard('h', 'rule', 1),
    ],
  }
}

describe('buildSafeErrorReport', () => {
  it('excludes book text, facts, highlights, chapters, and locks from payload', () => {
    const secret = 'Секретная строка из книги'
    const error = new TypeError(`Failed on «${secret}» with "quoted phrase"`)
    const report = buildSafeErrorReport(error, {
      appVersion: '1.2.3',
      runtime: 'pwa-web',
      contentVersion: 4,
      activeCardCount: 3,
      settings: makeSettings(),
      code: 'render-fail',
    })

    expect(report.format).toBe(1)
    expect(report.schemaVersion).toBe(SAVE_SCHEMA_VERSION)
    expect(report.errorName).toBe('TypeError')
    expect(report.errorCode).toBe('render-fail')
    expect(report.contentVersion).toBe(4)
    expect(report.activeCardCount).toBe(3)
    expect(report.message).not.toContain(secret)
    expect(report.message).not.toContain('quoted phrase')
    expect(report.message).toContain('[redacted]')

    const json = formatSafeErrorReport(report)
    const parsed = JSON.parse(json) as Record<string, unknown>
    expect(parsed['facts']).toBeUndefined()
    expect(parsed['highlights']).toBeUndefined()
    expect(parsed['chapters']).toBeUndefined()
    expect(parsed['locks']).toBeUndefined()
    expect(parsed['position']).toBeUndefined()
  })
})

describe('createShellState', () => {
  it('preselects previous valid set for one-tap continuation and respects MAX_ACTIVE_CARDS', () => {
    const state = createShellState({
      deck: makeDeck(),
      partId: '01',
      unlockedAll: false,
      previousSelection: ['a', 'b', 'd', 'f'],
      settings: makeSettings(),
    })

    expect(state.selectedCards.value).toEqual(['a', 'b', 'd', 'f'])
    expect(state.toggle('h')).toBe(false)
    expect(state.notice.value).toContain('не более 4')
    expect(state.selectedCards.value).toEqual(['a', 'b', 'd', 'f'])

    state.openReader()
    expect(state.screen.value).toBe('reader')
    expect(state.notice.value).toBe('')
  })

  it('opens the cards before a new part and lets the reader in only with a full hand', () => {
    const state = createShellState({
      deck: makeDeck(), partId: '01', unlockedAll: false, previousSelection: ['a', 'b', 'd'], newPart: true,
      settings: makeSettings(),
    })

    expect(state.requiredCards()).toBe(4)
    state.openReader()
    expect(state.screen.value).toBe('cards')
    state.openReader()
    expect(state.screen.value).toBe('cards')
    expect(state.handReady()).toBe(false)
    expect(state.toggle('f')).toBe(true)
    state.openReader()
    expect(state.screen.value).toBe('reader')
    expect(state.newPart.value).toBe(false)
  })

  it('shows the cards before a new part even when the previous hand is still full', () => {
    const state = createShellState({
      deck: makeDeck(), partId: '01', unlockedAll: false, previousSelection: ['a', 'b', 'd', 'f'], newPart: true,
      settings: makeSettings(),
    })

    state.openReader()
    expect(state.screen.value).toBe('cards')
    state.openReader()
    expect(state.screen.value).toBe('reader')
  })

  it('reports mutual exclusion clearly when toggling conflicting cards', () => {
    const state = createShellState({
      deck: makeDeck(),
      partId: '01',
      unlockedAll: false,
      previousSelection: ['b'],
      settings: makeSettings(),
    })

    expect(state.toggle('c')).toBe(false)
    expect(state.notice.value).toContain('несовместима')
    expect(state.selectedCards.value).toEqual(['b'])

    expect(state.toggle('b')).toBe(true)
    expect(state.toggle('c')).toBe(true)
    expect(state.selectedCards.value).toEqual(['c'])
  })

  it('swaps Sense cards anytime without affecting other slots and updates settings cleanly', () => {
    const state = createShellState({
      deck: makeDeck(),
      partId: '01',
      unlockedAll: false,
      previousSelection: ['a', 'f', 'd', 'h'],
      settings: makeSettings(),
    })

    expect(state.senseSwapCandidates().selected.map((c) => c.id)).toEqual(['f'])
    expect(state.senseSwapCandidates().alternatives.map((c) => c.id)).toEqual(['g'])

    expect(state.swapSense('f', 'g')).toBe(true)
    expect(state.selectedCards.value).toEqual(['a', 'g', 'd', 'h'])
    expect(state.swapSense('a', 'f')).toBe(false)

    state.updateSettings({
      pacing: 'flow',
      fontScale: 1.3,
      lineHeight: 1.9,
      font: 'simple',
      theme: 'sepia',
      contrast: 'high',
      sound: false,
      log: false,
      locale: 'en',
    })
    expect(state.settings.value.pacing).toBe('flow')
    expect(state.settings.value.font).toBe('simple')
    expect(state.settings.value.contrast).toBe('high')
    expect(state.settings.value.sound).toBe(false)
    expect(state.settings.value.log).toBe(false)
    expect(state.settings.value.locale).toBe('en')
  })

  it('opens and closes manual error report dialog cleanly', () => {
    const state = createShellState({
      deck: makeDeck(),
      partId: '01',
      unlockedAll: false,
      previousSelection: [],
      settings: makeSettings(),
    })

    state.recordError(new Error('storage failed'), 'idb-error')
    state.openErrorReport()
    expect(state.errorDialogOpen.value).toBe(true)
    expect(state.lastError.value?.code).toBe('idb-error')
    state.closeErrorReport()
    expect(state.errorDialogOpen.value).toBe(false)
  })

  it('surfaces preview text, word-cost labels, and zero-coverage warnings', () => {
    const costs = new Map([
      ['a', { addedWords: 12, removedWords: 0, netWords: 12, covered: true }],
      ['b', { addedWords: 0, removedWords: 8, netWords: -8, covered: true }],
      ['c', { addedWords: 0, removedWords: 0, netWords: 0, covered: false }],
    ])
    const previews = new Map([['a', 'Спокойный пример абзаца.']])
    const state = createShellState({
      deck: makeDeck(),
      partId: '01',
      unlockedAll: false,
      previousSelection: ['a'],
      settings: makeSettings(),
      cardCosts: costs,
      cardPreviews: previews,
    })

    expect(state.cardPreviews.value.get('a')).toBe('Спокойный пример абзаца.')
    expect(formatCardCostLabel(costs.get('a')!)).toBe('+12 слов')
    expect(formatCardCostLabel(costs.get('b')!)).toBe('−8 слов')
    expect(formatCardCostLabel(costs.get('c')!)).toContain('нет материала')
  })

  it('toggles screenReaderMode freely without modifying selected cards and simplifies voices', () => {
    const state = createShellState({
      deck: makeDeck(),
      partId: '01',
      unlockedAll: false,
      previousSelection: ['a', 'd', 'f'],
      settings: makeSettings(),
    })

    expect(state.screenReaderMode.value).toBe(false)
    expect(state.simplifyVoices.value).toBe(false)
    state.setScreenReaderMode(true)
    expect(state.screenReaderMode.value).toBe(true)
    expect(state.simplifyVoices.value).toBe(true)
    expect(state.selectedCards.value).toEqual(['a', 'd', 'f'])
    expect(state.notice.value).toContain('Режим скринридера включён')

    state.setScreenReaderMode(false)
    expect(state.screenReaderMode.value).toBe(false)
    expect(state.selectedCards.value).toEqual(['a', 'd', 'f'])
  })
})

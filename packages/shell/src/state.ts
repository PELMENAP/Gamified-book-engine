import { signal } from '@preact/signals'
import type { Signal } from '@preact/signals'
import {
  getAvailableCards,
  preselectCards,
  swapSenseCard,
  toggleCard,
  validateCardSelection,
} from '@gbe/core'
import type { CardId, CardSource, DeckSource, Locale, PartId, ReaderSettings } from '@gbe/format'

export type ShellScreen = 'disclosure' | 'cards' | 'reader' | 'settings'

export interface CardCostSummary {
  addedWords: number
  removedWords: number
  netWords: number
  covered: boolean
}

export interface ShellStateInit {
  deck: DeckSource
  partId: PartId
  unlockedAll: boolean
  previousSelection: readonly CardId[]
  newPart?: boolean
  settings: ReaderSettings
  simplifyVoices?: boolean
  screenReaderMode?: boolean
  cardCosts?: ReadonlyMap<string, CardCostSummary>
  cardPreviews?: ReadonlyMap<string, string>
  initialScreen?: ShellScreen
}

export interface RecordedShellError {
  error: unknown
  code: string
}

export interface ShellState {
  screen: Signal<ShellScreen>
  returnScreen: Signal<ShellScreen>
  deck: Signal<DeckSource>
  partId: Signal<PartId>
  unlockedAll: Signal<boolean>
  selectedCards: Signal<CardId[]>
  newPart: Signal<boolean>
  settings: Signal<ReaderSettings>
  simplifyVoices: Signal<boolean>
  screenReaderMode: Signal<boolean>
  cardCosts: Signal<ReadonlyMap<string, CardCostSummary>>
  cardPreviews: Signal<ReadonlyMap<string, string>>
  previewCardId: Signal<CardId | null>
  notice: Signal<string>
  exportReminder: Signal<boolean>
  offlineStatus: Signal<string>
  saveImport: Signal<{
    run: number
    highlights: number
    hasPosition: boolean
    busy: boolean
    apply(): void
    cancel(): void
  } | null>
  lastError: Signal<RecordedShellError | null>
  errorDialogOpen: Signal<boolean>
  availableCards(): CardSource[]
  senseSwapCandidates(): { selected: CardSource[]; alternatives: CardSource[] }
  cardTitle(card: CardSource, fallbackLocale?: Locale): string
  cardBlurb(card: CardSource, fallbackLocale?: Locale): string
  openDisclosure(): void
  openCards(): void
  openSettings(): void
  closeSettings(): void
  openReader(): void
  continueWithPrevious(previous: readonly CardId[]): void
  toggle(cardId: CardId): boolean
  swapSense(removeCardId: CardId, addCardId: CardId): boolean
  setPreview(cardId: CardId | null): void
  updateSettings(patch: Partial<ReaderSettings>): void
  setSimplifyVoices(value: boolean): void
  setScreenReaderMode(value: boolean): void
  setNotice(text: string): void
  recordError(error: unknown, code?: string): void
  openErrorReport(): void
  closeErrorReport(): void
}

function localizedField(map: Record<string, string>, locale: Locale, fallback: Locale, id: string): string {
  const direct = map[locale]
  if (direct !== undefined && direct.length > 0) return direct
  const fb = map[fallback]
  if (fb !== undefined && fb.length > 0) return fb
  const first = Object.values(map)[0]
  return first !== undefined && first.length > 0 ? first : id
}

export function createShellState(init: ShellStateInit): ShellState {
  const deck = signal<DeckSource>(init.deck)
  const partId = signal<PartId>(init.partId)
  const unlockedAll = signal<boolean>(init.unlockedAll)
  const initialSelection = preselectCards(init.deck, init.previousSelection, init.partId, init.unlockedAll)
  const selectedCards = signal<CardId[]>(initialSelection)
  const newPart = signal(init.newPart ?? false)
  const settings = signal<ReaderSettings>({ ...init.settings })
  const simplifyVoices = signal<boolean>(init.simplifyVoices ?? false)
  const screenReaderMode = signal<boolean>(init.screenReaderMode ?? false)
  const cardCosts = signal<ReadonlyMap<string, CardCostSummary>>(init.cardCosts ?? new Map())
  const cardPreviews = signal<ReadonlyMap<string, string>>(init.cardPreviews ?? new Map())
  const screen = signal<ShellScreen>(init.initialScreen ?? 'disclosure')
  const returnScreen = signal<ShellScreen>('disclosure')
  const initialAvailable = getAvailableCards(init.deck, init.partId, init.unlockedAll)
  const previewCardId = signal<CardId | null>(initialAvailable[0]?.id ?? null)
  const notice = signal<string>('')
  const exportReminder = signal(false)
  const offlineStatus = signal('')
  const saveImport: ShellState['saveImport'] = signal(null)
  const lastError = signal<RecordedShellError | null>(null)
  const errorDialogOpen = signal<boolean>(false)

  const availableCards = (): CardSource[] => getAvailableCards(deck.value, partId.value, unlockedAll.value)

  const cardTitle = (card: CardSource, fallbackLocale: Locale = 'ru'): string =>
    localizedField(card.title, settings.value.locale, fallbackLocale, card.id)

  const cardBlurb = (card: CardSource, fallbackLocale: Locale = 'ru'): string =>
    localizedField(card.blurb, settings.value.locale, fallbackLocale, card.id)

  const findCard = (cardId: CardId): CardSource | undefined =>
    deck.value.cards.find((item) => item.id === cardId)

  const senseSwapCandidates = (): { selected: CardSource[]; alternatives: CardSource[] } => {
    const avail = availableCards()
    const currentSet = new Set(selectedCards.value)
    const selected: CardSource[] = []
    const alternatives: CardSource[] = []
    for (let i = 0; i < avail.length; i++) {
      const card = avail[i]
      if (card === undefined || card.group !== 'sense') continue
      if (currentSet.has(card.id)) selected.push(card)
      else alternatives.push(card)
    }
    return { selected, alternatives }
  }

  const openDisclosure = (): void => {
    screen.value = 'disclosure'
    errorDialogOpen.value = false
  }

  const openCards = (): void => {
    screen.value = 'cards'
    errorDialogOpen.value = false
    const avail = availableCards()
    if (newPart.value || !avail.some(card => card.id === previewCardId.value)) {
      previewCardId.value = avail.find(card => selectedCards.value.includes(card.id))?.id ?? avail[0]?.id ?? null
    }
  }

  const openSettings = (): void => {
    if (screen.value !== 'settings') returnScreen.value = screen.value
    screen.value = 'settings'
  }

  const closeSettings = (): void => {
    screen.value = returnScreen.value
  }

  const openReader = (): void => {
    const check = validateCardSelection(deck.value, selectedCards.value, partId.value, unlockedAll.value)
    if (!check.ok) {
      selectedCards.value = preselectCards(deck.value, selectedCards.value, partId.value, unlockedAll.value)
    }
    newPart.value = false
    screen.value = 'reader'
    errorDialogOpen.value = false
  }

  const continueWithPrevious = (previous: readonly CardId[]): void => {
    selectedCards.value = preselectCards(deck.value, previous, partId.value, unlockedAll.value)
    newPart.value = false
    notice.value = `Выбрано карт: ${selectedCards.value.length}`
    screen.value = 'reader'
  }

  const toggle = (cardId: CardId): boolean => {
    previewCardId.value = cardId
    const res = toggleCard(deck.value, selectedCards.value, cardId, partId.value, unlockedAll.value)
    const card = findCard(cardId)
    const label = card !== undefined ? cardTitle(card) : cardId
    if (res.ok) {
      selectedCards.value = res.selection
      const added = res.selection.includes(cardId)
      notice.value = added ? `Карта «${label}» выбрана.` : `Карта «${label}» снята.`
      return true
    }
    const err = res.error
    if (err?.code === 'excluded') {
      const other = err.otherCardId !== undefined ? findCard(err.otherCardId) : undefined
      const otherLabel = other !== undefined ? cardTitle(other) : (err.otherCardId ?? '')
      notice.value = `Карта «${label}» несовместима с картой «${otherLabel}».`
    } else if (err?.code === 'too-many') {
      notice.value = 'Можно выбрать не более 4 карт.'
    } else if (err?.code === 'locked') {
      notice.value = `Карта «${label}» пока недоступна.`
    } else {
      notice.value = `Не удалось изменить карту «${label}».`
    }
    return false
  }

  const swapSense = (removeCardId: CardId, addCardId: CardId): boolean => {
    const res = swapSenseCard(deck.value, selectedCards.value, removeCardId, addCardId, partId.value, unlockedAll.value)
    const fromCard = findCard(removeCardId)
    const toCard = findCard(addCardId)
    const fromLabel = fromCard !== undefined ? cardTitle(fromCard) : removeCardId
    const toLabel = toCard !== undefined ? cardTitle(toCard) : addCardId
    if (res.ok) {
      selectedCards.value = res.selection
      notice.value = `Карта «${fromLabel}» заменена на «${toLabel}».`
      return true
    }
    notice.value = `Не удалось заменить карту «${fromLabel}» на «${toLabel}».`
    return false
  }

  const setPreview = (cardId: CardId | null): void => {
    previewCardId.value = cardId
  }

  const updateSettings = (patch: Partial<ReaderSettings>): void => {
    settings.value = { ...settings.value, ...patch }
    notice.value = 'Настройки обновлены.'
  }

  const setSimplifyVoices = (value: boolean): void => {
    simplifyVoices.value = value
    notice.value = value ? 'Голоса упрощены.' : 'Оформление голосов восстановлено.'
  }

  const setScreenReaderMode = (value: boolean): void => {
    screenReaderMode.value = value
    if (value) simplifyVoices.value = true
    notice.value = value ? 'Режим скринридера включён.' : 'Режим скринридера выключен.'
  }

  const setNotice = (text: string): void => {
    notice.value = text
  }

  const recordError = (error: unknown, code = 'runtime-error'): void => {
    lastError.value = { error, code }
  }

  const openErrorReport = (): void => {
    if (lastError.value === null) {
      lastError.value = { error: new Error('manual report'), code: 'manual-report' }
    }
    errorDialogOpen.value = true
  }

  const closeErrorReport = (): void => {
    errorDialogOpen.value = false
  }

  return {
    screen,
    returnScreen,
    deck,
    partId,
    unlockedAll,
    selectedCards,
    newPart,
    settings,
    simplifyVoices,
    screenReaderMode,
    cardCosts,
    cardPreviews,
    previewCardId,
    notice,
    exportReminder,
    offlineStatus,
    saveImport,
    lastError,
    errorDialogOpen,
    availableCards,
    senseSwapCandidates,
    cardTitle,
    cardBlurb,
    openDisclosure,
    openCards,
    openSettings,
    closeSettings,
    openReader,
    continueWithPrevious,
    toggle,
    swapSense,
    setPreview,
    updateSettings,
    setSimplifyVoices,
    setScreenReaderMode,
    setNotice,
    recordError,
    openErrorReport,
    closeErrorReport,
  }
}

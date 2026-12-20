import { MAX_ACTIVE_CARDS } from '@gbe/format'
import type { CardGroup } from '@gbe/format'
import type { CardCostSummary, ShellState } from './state.ts'

export interface CardPickerProps {
  state: ShellState
  previews?: Readonly<Record<string, string>> | undefined
  cardPreviews?: ReadonlyMap<string, string> | undefined
  cardCosts?: ReadonlyMap<string, CardCostSummary> | undefined
  onContinue(): void
  onBack(): void
}

export function formatCardCostLabel(cost: CardCostSummary): string {
  if (!cost.covered) return 'В этой главе нет материала для этой карты — слот лучше отдать другой.'
  if (cost.netWords > 0) return `+${cost.netWords} слов`
  if (cost.netWords < 0) return `−${Math.abs(cost.netWords)} слов`
  return 'без изменений по словам'
}

const GROUP_LABELS: Record<CardGroup, string> = {
  text: 'Текст',
  view: 'Оформление',
  sense: 'Чувства',
  rule: 'Правило',
}

export function CardPicker({ state, previews, cardPreviews, cardCosts, onContinue, onBack }: CardPickerProps) {
  const available = state.availableCards()
  const selected = state.selectedCards.value
  const selectedSet = new Set(selected)
  const previewId = state.previewCardId.value
  const previewCard = available.find((card) => card.id === previewId) ?? available[0] ?? null
  const previewMap = cardPreviews ?? state.cardPreviews.value
  const costMap = cardCosts ?? state.cardCosts.value
  const previewText =
    previewCard !== null ? (previewMap.get(previewCard.id) ?? previews?.[previewCard.id]) : undefined
  const previewCost = previewCard !== null ? costMap.get(previewCard.id) : undefined

  return (
    <section class="gbe-card" aria-labelledby="gbe-cards-heading">
      <div class="gbe-row-between">
        <h1 id="gbe-cards-heading" class="gbe-title">
          Выбор карт
        </h1>
        <p class="gbe-count" aria-live="polite">
          Выбрано: {selected.length} / {MAX_ACTIVE_CARDS}
        </p>
      </div>
      <p class="gbe-note">Любой набор сохраняет сюжет целым. Предыдущий выбор уже отмечен.</p>

      <div class="gbe-live" role="status" aria-live="polite">
        {state.notice.value}
      </div>

      <ul class="gbe-card-grid" aria-label="Доступные карты">
        {available.map((card) => {
          const isSelected = selectedSet.has(card.id)
          const title = state.cardTitle(card)
          const blurb = state.cardBlurb(card)
          const groupLabel = GROUP_LABELS[card.group]
          const hasExclusions = card.excludes.length > 0
          const cost = costMap.get(card.id)
          const uncovered = cost !== undefined && !cost.covered
          return (
            <li key={card.id} class="gbe-card-item">
              <button
                type="button"
                class={isSelected ? 'gbe-deck-button is-selected' : 'gbe-deck-button'}
                aria-pressed={isSelected}
                onClick={() => state.toggle(card.id)}
                onFocus={() => state.setPreview(card.id)}
              >
                <span class="gbe-deck-header">
                  <span class="gbe-deck-title">{title}</span>
                  <span class="gbe-badge">{groupLabel}</span>
                </span>
                <span class="gbe-deck-blurb">{blurb}</span>
                {cost !== undefined && (card.affectsText || uncovered) ? (
                  <span class="gbe-deck-meta">{uncovered ? 'Нет материала в главе' : formatCardCostLabel(cost)}</span>
                ) : null}
                {hasExclusions ? (
                  <span class="gbe-deck-meta">Есть взаимоисключение</span>
                ) : null}
              </button>
            </li>
          )
        })}
      </ul>

      {previewCard !== null ? (
        <section class="gbe-preview" aria-labelledby="gbe-preview-heading">
          <h2 id="gbe-preview-heading" class="gbe-subtitle">
            Предпросмотр: {state.cardTitle(previewCard)}
          </h2>
          <p class="gbe-note">
            {previewText !== undefined && previewText.length > 0
              ? previewText
              : 'Для этой карты в текущей главе нет отдельного примера.'}
          </p>
          {previewCost !== undefined && !previewCost.covered ? (
            <p class="gbe-deck-meta">{formatCardCostLabel(previewCost)}</p>
          ) : null}
        </section>
      ) : null}

      <div class="gbe-toolbar">
        <button type="button" class="gbe-button" onClick={onBack}>
          Назад
        </button>
        <button type="button" class="gbe-button gbe-button-primary" onClick={onContinue}>
          Продолжить
        </button>
      </div>
    </section>
  )
}

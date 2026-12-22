import type { CardGroup, CardSource } from '@gbe/format'
import { Ornament } from './ornament.tsx'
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

function costSummary(card: CardSource, cost: CardCostSummary) {
  if (!cost.covered) return 'Нет материала в главе'
  return card.affectsText ? formatCardCostLabel(cost) : 'Есть материал в главе'
}

function countWord(count: number, one: string, few: string, many: string): string {
  const tens = count % 100
  const units = count % 10
  if (units === 1 && tens !== 11) return `${count} ${one}`
  return units >= 2 && units <= 4 && (tens < 12 || tens > 14) ? `${count} ${few}` : `${count} ${many}`
}

export function CardPicker({ state, previews, cardPreviews, cardCosts, onContinue, onBack }: CardPickerProps) {
  const available = state.availableCards()
  const selected = state.selectedCards.value
  const newPart = state.newPart.value
  const required = state.requiredCards()
  const ready = state.handReady()
  const missing = Math.max(0, required - selected.length)
  const selectedSet = new Set(selected)
  const previewId = state.previewCardId.value
  const previewCard = available.find((card) => card.id === previewId) ?? available[0] ?? null
  const previewMap = cardPreviews ?? state.cardPreviews.value
  const costMap = cardCosts ?? state.cardCosts.value
  const previewText =
    previewCard !== null ? (previewMap.get(previewCard.id) ?? previews?.[previewCard.id]) : undefined
  const previewCost = previewCard !== null ? costMap.get(previewCard.id) : undefined
  const slots = Array.from({ length: required }, (_, index) =>
    available.find(card => card.id === selected[index]) ?? null)

  return (
    <section class="gbe-table" aria-labelledby="gbe-cards-heading">
      <header class="gbe-table-head">
        <h1 id="gbe-cards-heading" class="gbe-title" tabIndex={-1}>
          {newPart ? `Карты перед частью ${Number(state.partId.value)}` : 'Карты этой части'}
        </h1>
        <p class="gbe-lead">
          {newPart
            ? `Возьмите ${countWord(required, 'карту', 'карты', 'карт')}. Они решат, как будет рассказана эта часть. Сюжет останется целым с любым набором.`
            : 'Новый набор подействует, когда вы вернётесь к тексту.'}
        </p>
      </header>

      <ul class="gbe-card-grid" aria-label="Доступные карты">
        {available.map((card) => {
          const isSelected = selectedSet.has(card.id)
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
                onMouseEnter={() => state.setPreview(card.id)}
              >
                <Ornament seed={card.id} className="gbe-ornament gbe-deck-stamp" />
                <span class="gbe-deck-title">{state.cardTitle(card)}</span>
                <span class="gbe-deck-blurb">{state.cardBlurb(card)}</span>
                <span class="gbe-deck-meta">
                  {GROUP_LABELS[card.group]}
                  {cost !== undefined && (isSelected || card.affectsText || uncovered) ? ` · ${costSummary(card, cost)}` : ''}
                </span>
              </button>
            </li>
          )
        })}
      </ul>

      {previewCard !== null ? (
        <section class="gbe-preview gbe-deck-preview" aria-labelledby="gbe-preview-heading">
          <h2 id="gbe-preview-heading" class="gbe-subtitle">
            {state.cardTitle(previewCard)}
          </h2>
          <p>
            {previewText !== undefined && previewText.length > 0
              ? previewText
              : 'Для этой карты в текущей главе нет отдельного примера.'}
          </p>
          {previewCard.excludes.length > 0 ? (
            <p class="gbe-deck-meta">
              Не сочетается с картой {available.filter(card => previewCard.excludes.includes(card.id))
                .map(card => `«${state.cardTitle(card)}»`).join(', ') || 'другой части'}
            </p>
          ) : null}
          {previewCost !== undefined ? (
            <p class="gbe-deck-meta">
              {!previewCost.covered
                ? formatCardCostLabel(previewCost)
                : previewCard.affectsText
                  ? `В этой главе добавлено слов — ${previewCost.addedWords}, убрано — ${previewCost.removedWords}.`
                  : 'Карта действует в этой главе.'}
            </p>
          ) : null}
        </section>
      ) : null}

      <footer class="gbe-hand" aria-label="Ваша рука" role="group">
        <ol class="gbe-hand-slots">
          {slots.map((card, index) => (
            <li key={card?.id ?? `empty-${index}`} class={card ? 'gbe-hand-slot is-filled' : 'gbe-hand-slot'}>
              {card ? (
                <button type="button" aria-label={`Убрать карту «${state.cardTitle(card)}»`} onClick={() => state.toggle(card.id)}>
                  <Ornament seed={card.id} />
                  <span>{state.cardTitle(card)}</span>
                </button>
              ) : <span class="gbe-sr-only">Место свободно</span>}
            </li>
          ))}
        </ol>
        <p class="gbe-live gbe-hand-status" role="status" aria-live="polite">
          {state.notice.value ? `${state.notice.value} ` : ''}
          {missing > 0 ? `Осталось взять ${countWord(missing, 'карту', 'карты', 'карт')}` : 'Набор готов'}
        </p>
        <div class="gbe-toolbar">
          <button type="button" class="gbe-button gbe-button-quiet" onClick={onBack}>
            Назад
          </button>
          <button type="button" class="gbe-button gbe-button-primary" disabled={!ready} onClick={onContinue}>
            {newPart ? 'Начать часть' : 'Вернуться к тексту'}
          </button>
        </div>
      </footer>
    </section>
  )
}

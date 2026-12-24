import { toggleCard } from '@gbe/core'
import { LAW_UNSET, MAX_ACTIVE_CARDS } from '@gbe/format'
import type { StudioClientPayload } from './studio-decoder.ts'
import { StudioPredicates } from './studio-predicates.tsx'
import type { collectPredicates } from './studio-predicates.tsx'
import { SEASONS } from './studio-snapshot.ts'

export interface StudioControlsProps {
  data: StudioClientPayload
  modeLabel: string
  rebuiltAt: string
  selectedCards: readonly string[]
  cardNotice: string
  simplifyVoices: boolean
  lawValues: Readonly<Record<string, number>>
  decayStage: number
  night: boolean
  season: number
  runN: number
  glossaryStage: number
  locale: string
  predicates: ReturnType<typeof collectPredicates>
  selectedConditions: Map<string, string>
  onLoadChapter: (chapterId: string) => void
  onSelectedCardsChange: (next: string[], notice: string) => void
  onSimplifyVoicesToggle: () => void
  onLawChange: (lawId: string, value: number) => void
  onDecayChange: (stage: number) => void
  onNightToggle: () => void
  onSeasonChange: (season: number) => void
  onRunChange: (runN: number) => void
  onGlossaryStageChange: (stage: number) => void
  onLocaleChange: (locale: string) => void
  onConditionsChange: (next: Map<string, string>) => void
}

export function StudioControls(props: StudioControlsProps) {
  const { data, predicates } = props
  const selectedSet = new Set(props.selectedCards)
  const decayStages = Array.from({ length: data.maxDecayStage + 1 }, (_, i) => i)

  return (
    <aside class="studio-panel studio-controls" aria-label="Параметры варианта">
      <h1 class="studio-title">{data.title}</h1>
      <p class="studio-meta">
        {data.chapterId} · {props.modeLabel} · {props.rebuiltAt}
      </p>

      {data.chapters.length > 1 ? (
        <div class="studio-field">
          <label htmlFor="st-chapter">Глава</label>
          <select
            id="st-chapter"
            class="studio-select"
            value={data.chapterId}
            onChange={(event) => props.onLoadChapter(event.currentTarget.value)}
          >
            {data.chapters.map((id) => (
              <option key={id} value={id}>
                {id}
              </option>
            ))}
          </select>
        </div>
      ) : null}

      <section aria-label="Карты">
        <div class="studio-row">
          <h2 class="studio-subtitle">
            Карты ({props.selectedCards.length}/{MAX_ACTIVE_CARDS})
          </h2>
          <button
            type="button"
            class="studio-btn"
            onClick={() => props.onSelectedCardsChange([], 'Карты сброшены.')}
          >
            Сбросить
          </button>
        </div>
        <div class="studio-card-list">
          {data.deck.cards.map((card) => {
            const title = card.title[data.defaultLocale] ?? card.id
            const active = selectedSet.has(card.id)
            return (
              <button
                key={card.id}
                type="button"
                class={active ? 'studio-btn is-active' : 'studio-btn'}
                aria-pressed={active}
                onClick={() => {
                  const res = toggleCard(data.deck, props.selectedCards, card.id, '01', true)
                  if (res.ok) {
                    props.onSelectedCardsChange(res.selection, '')
                  } else {
                    props.onSelectedCardsChange(
                      props.selectedCards.slice(),
                      res.error?.message ?? 'Нельзя выбрать карту.',
                    )
                  }
                }}
              >
                {title}
              </button>
            )
          })}
        </div>
        {props.cardNotice.length > 0 ? (
          <p class="studio-warn" role="status" aria-live="polite">
            {props.cardNotice}
          </p>
        ) : null}
        <button
          type="button"
          class={props.simplifyVoices ? 'studio-btn is-active' : 'studio-btn'}
          aria-pressed={props.simplifyVoices}
          onClick={props.onSimplifyVoicesToggle}
        >
          Упростить голоса: {props.simplifyVoices ? 'вкл' : 'выкл'}
        </button>
      </section>

      {data.laws.map((law) => (
        <div key={law.id} class="studio-field">
          <label htmlFor={`st-law-${law.id}`}>{law.title[data.defaultLocale] ?? law.id}</label>
          <select
            id={`st-law-${law.id}`}
            class="studio-select"
            value={String(props.lawValues[law.id] ?? LAW_UNSET)}
            onChange={(event) => props.onLawChange(law.id, Number(event.currentTarget.value))}
          >
            <option value={String(LAW_UNSET)}>Не задан</option>
            {law.values.map((val, idx) => (
              <option key={val} value={String(idx + 1)}>
                {val}
              </option>
            ))}
          </select>
        </div>
      ))}

      <div class="studio-field">
        <label htmlFor="st-decay">Стадия decay</label>
        <select
          id="st-decay"
          class="studio-select"
          value={String(props.decayStage)}
          onChange={(event) => props.onDecayChange(Number(event.currentTarget.value))}
        >
          {decayStages.map((stage) => (
            <option key={stage} value={String(stage)}>
              {stage}
            </option>
          ))}
        </select>
      </div>

      <button
        type="button"
        class={props.night ? 'studio-btn is-active' : 'studio-btn'}
        aria-pressed={props.night}
        onClick={props.onNightToggle}
      >
        Ночь (time.night): {props.night ? 'да' : 'нет'}
      </button>

      <div class="studio-field">
        <label htmlFor="st-season">Сезон</label>
        <select
          id="st-season"
          class="studio-select"
          value={String(props.season)}
          onChange={(event) => props.onSeasonChange(Number(event.currentTarget.value))}
        >
          {SEASONS.map((item) => (
            <option key={item.value} value={String(item.value)}>
              {item.label}
            </option>
          ))}
        </select>
      </div>

      <div class="studio-field">
        <label htmlFor="st-run">Прохождение (run.n)</label>
        <select
          id="st-run"
          class="studio-select"
          value={String(props.runN)}
          onChange={(event) => props.onRunChange(Number(event.currentTarget.value))}
        >
          {predicates.runs.map((n) => (
            <option key={n} value={String(n)}>
              {n}
            </option>
          ))}
        </select>
      </div>

      <div class="studio-field">
        <label htmlFor="st-glossary">Стадия словаря</label>
        <select
          id="st-glossary"
          class="studio-select"
          value={String(props.glossaryStage)}
          onChange={(event) => props.onGlossaryStageChange(Number(event.currentTarget.value))}
        >
          <option value="0">0</option>
          <option value="1">1</option>
          <option value="2">2</option>
        </select>
      </div>

      {predicates.locales.length > 1 ? (
        <div class="studio-field">
          <label htmlFor="st-locale">Язык</label>
          <select
            id="st-locale"
            class="studio-select"
            value={props.locale}
            onChange={(event) => props.onLocaleChange(event.currentTarget.value)}
          >
            {predicates.locales.map((loc) => (
              <option key={loc} value={loc}>
                {loc}
              </option>
            ))}
          </select>
        </div>
      ) : null}

      <StudioPredicates
        items={predicates.items}
        selected={props.selectedConditions}
        change={props.onConditionsChange}
      />
    </aside>
  )
}

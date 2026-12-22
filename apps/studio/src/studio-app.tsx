import { useEffect, useMemo, useRef } from 'preact/hooks'
import { useSignal } from '@preact/signals'
import {
  buildAtlasEntries,
  buildMotifIndex,
  collectPresentationClasses,
  createResolvedChapter,
  resolve,
  toggleCard,
} from '@gbe/core'
import {
  LAW_UNSET,
  MAX_ACTIVE_CARDS,
  MAX_CARDS,
  SEASON_AUTUMN,
  SEASON_SPRING,
  SEASON_SUMMER,
  SEASON_WINTER,
} from '@gbe/format'
import type { ReaderSnapshot, ResolvedChapter } from '@gbe/format'
import {
  applyPresentationClasses,
  attachPresentationDecorations,
  renderChapter,
} from '@gbe/reader-dom'
import type { PresentationDecorationsHandle, RenderedChapter } from '@gbe/reader-dom'
import { decodeStudioPayload } from './studio-decoder.ts'
import type { StudioClientPayload } from './studio-decoder.ts'
import { StudioLintPanel } from './studio-lint-panel.tsx'
import { collectPredicates, localSnapshot, StudioPredicates } from './studio-predicates.tsx'
import { StudioComparison } from './studio-comparison.tsx'
import { StudioMechanisms } from './studio-mechanisms.tsx'

const SEASONS: readonly { value: number; label: string }[] = [
  { value: SEASON_WINTER, label: 'Зима' },
  { value: SEASON_SPRING, label: 'Весна' },
  { value: SEASON_SUMMER, label: 'Лето' },
  { value: SEASON_AUTUMN, label: 'Осень' },
]

function maxBlockCount(payload: StudioClientPayload): number {
  if (payload.chapter === null) return 0
  let max = payload.chapter.blocks.length - 1
  for (const mod of payload.chapter.mods) {
    for (const block of mod.blocks ?? []) {
      if (block.index > max) max = block.index
    }
  }
  return max + 1
}

function buildStudioSnapshot(
  payload: StudioClientPayload,
  selectedCards: readonly string[],
  lawValues: Readonly<Record<string, number>>,
  decayStage: number,
  night: boolean,
  season: number,
  runN: number,
  glossaryStage: number,
  locale: string,
  local: ReturnType<typeof localSnapshot>,
): ReaderSnapshot {
  let cardsMask = 0
  const selectedSet = new Set(selectedCards)
  for (let i = 0; i < payload.deck.cards.length && i < MAX_CARDS; i++) {
    const card = payload.deck.cards[i]
    if (card !== undefined && selectedSet.has(card.id)) {
      cardsMask |= 1 << i
    }
  }
  const laws = new Uint8Array(payload.laws.length)
  for (let i = 0; i < payload.laws.length; i++) {
    const law = payload.laws[i]
    if (law === undefined) continue
    laws[i] = lawValues[law.id] ?? LAW_UNSET
  }
  const decayStages = new Uint8Array(Math.max(1, maxBlockCount(payload)))
  decayStages.fill(decayStage)
  return {
    cards: cardsMask,
    laws,
    time: { night, season },
    runN,
    locale,
    ...local,
    decayStages,
    glossaryStage,
  }
}

export function StudioApp() {
  const payload = useSignal<StudioClientPayload | null>(null)
  const loadError = useSignal<string | null>(null)
  const modeLabel = useSignal<string>('загрузка…')
  const selectedCards = useSignal<string[]>([])
  const cardNotice = useSignal<string>('')
  const simplifyVoices = useSignal<boolean>(false)
  const lawValues = useSignal<Record<string, number>>({})
  const decayStage = useSignal<number>(0)
  const night = useSignal<boolean>(false)
  const season = useSignal<number>(SEASON_WINTER)
  const runN = useSignal<number>(1)
  const glossaryStage = useSignal<number>(0)
  const locale = useSignal<string>('ru')
  const selectedConditions = useSignal(new Map<string, string>())
  const preview = useSignal<ResolvedChapter | null>(null)
  const data = payload.value
  const predicates = useMemo(() => collectPredicates(
    data?.chapter ?? null, data?.defaultLocale ?? 'ru', data?.locales ?? [],
  ), [data])
  const request = useRef(0)
  const readerRef = useRef<HTMLElement | null>(null)
  const renderedRef = useRef<RenderedChapter | null>(null)
  const decoRef = useRef<PresentationDecorationsHandle | null>(null)

  const accept = (next: StudioClientPayload, mode: string): void => {
    const previous = payload.value
    const same = previous?.bookId === next.bookId && previous.chapterId === next.chapterId
    const available = collectPredicates(next.chapter, next.defaultLocale, next.locales)
    if (!same) {
      preview.value = null
      selectedConditions.value = new Map()
    } else {
      const retained = new Map<string, string>()
      for (const item of available.items) {
        const value = selectedConditions.value.get(item.key)
        if (value !== undefined && (item.field !== 'fact' || item.values.has(value))) retained.set(item.key, value)
      }
      selectedConditions.value = retained
    }
    if (!same || !available.locales.includes(locale.value)) locale.value = next.defaultLocale
    if (!available.runs.includes(runN.value)) runN.value = 1
    if (decayStage.value > next.maxDecayStage) decayStage.value = next.maxDecayStage
    payload.value = next
    modeLabel.value = mode
    loadError.value = null
  }

  const loadChapter = async (chapterId?: string): Promise<void> => {
    const id = ++request.current
    const query = chapterId !== undefined ? `?chapter=${encodeURIComponent(chapterId)}` : ''
    try {
      const apiRes = await fetch(`./api/studio${query}`, { cache: 'no-store' })
      if (request.current !== id) return
      if (apiRes.ok) {
        const decoded = decodeStudioPayload(await apiRes.text())
        if (request.current !== id) return
        if (decoded.value !== null) {
          accept(decoded.value, 'live (dev)')
          return
        }
        if (apiRes.headers.get('content-type')?.includes('application/json')) {
          loadError.value = decoded.error ?? 'Некорректные данные студии.'
          return
        }
      }
    } catch {
      if (request.current !== id) return
      modeLabel.value = 'static'
    }
    try {
      const staticRes = await fetch('./studio-data.json', { cache: 'no-store' })
      if (request.current !== id) return
      if (!staticRes.ok) {
        loadError.value = 'Не удалось загрузить данные студии.'
        return
      }
      const decoded = decodeStudioPayload(await staticRes.text())
      if (request.current !== id) return
      if (decoded.value === null) {
        loadError.value = decoded.error ?? 'Некорректные данные студии.'
        return
      }
      accept(decoded.value, 'static')
    } catch {
      if (request.current !== id) return
      loadError.value = 'Ошибка сети при загрузке студии.'
    }
  }

  useEffect(() => {
    void loadChapter()
    let es: EventSource | null = null
    try {
      if (typeof EventSource === 'function') {
        es = new EventSource('./api/studio/events')
        es.addEventListener('rebuild', () => {
          void loadChapter(payload.value?.chapterId)
        })
        es.addEventListener('error', () => {
          es?.close()
          es = null
        })
      }
    } catch {
      es = null
    }
    return () => {
      request.current++
      es?.close()
    }
  }, [])

  useEffect(() => {
    const data = payload.value
    const host = readerRef.current
    if (data === null || host === null || data.chapter === null) {
      preview.value = null
      decoRef.current?.dispose()
      decoRef.current = null
      renderedRef.current?.destroy()
      renderedRef.current = null
      return
    }
    decoRef.current?.dispose()
    renderedRef.current?.destroy()

    const snapshot = buildStudioSnapshot(
      data,
      selectedCards.value,
      lawValues.value,
      decayStage.value,
      night.value,
      season.value,
      runN.value,
      glossaryStage.value,
      locale.value,
      localSnapshot(predicates.items, selectedConditions.value),
    )
    const resolved = createResolvedChapter()
    resolve(data.chapter, snapshot, resolved, data.glossary ?? undefined, data.translations)
    preview.value = resolved
    const rendered = renderChapter(host, resolved)
    renderedRef.current = rendered

    const classes = collectPresentationClasses(data.deck, selectedCards.value, {
      simplifyVoices: simplifyVoices.value,
    })
    applyPresentationClasses(host, classes)
    const classSet = new Set(classes)
    const motifIndex = classSet.has('card-threads') ? buildMotifIndex(data.chapter, resolved) : null
    const atlasEntries = classSet.has('card-atlas') ? buildAtlasEntries(data.chapter, resolved) : []
    decoRef.current = attachPresentationDecorations(host, rendered, {
      classes,
      faces: { enabled: classSet.has('card-faces') },
      voices: { enabled: classSet.has('card-voices') },
      threads:
        motifIndex !== null
          ? { enabled: true, chapter: data.chapter, resolved, motifIndex }
          : { enabled: false, chapter: data.chapter, resolved, motifIndex: { byTheme: new Map() } },
      atlas: { enabled: classSet.has('card-atlas'), entries: atlasEntries },
    })

    return () => {
      decoRef.current?.dispose()
      decoRef.current = null
      renderedRef.current?.destroy()
      renderedRef.current = null
    }
  }, [
    payload.value,
    selectedCards.value,
    simplifyVoices.value,
    lawValues.value,
    decayStage.value,
    night.value,
    season.value,
    runN.value,
    glossaryStage.value,
    locale.value,
    selectedConditions.value,
    predicates,
  ])

  if (loadError.value !== null) {
    return (
      <section class="studio-panel studio-error">
        <h1>Студия автора</h1>
        <p>{loadError.value}</p>
      </section>
    )
  }
  if (data === null) {
    return (
      <section class="studio-panel">
        <h1>Студия автора</h1>
        <p>Загрузка…</p>
      </section>
    )
  }

  const jump = (id: string) => {
    const rendered = renderedRef.current
    if (!rendered) return
    const index = rendered.blockIds.indexOf(id)
    if (index < 0) return
    if (rendered.virtualized) rendered.mountWindow(index)
    const block = rendered.elementById.get(id)
    if (!block) return
    block.tabIndex = -1
    block.focus({ preventScroll: true })
    block.scrollIntoView({ block: 'center' })
  }
  const selectedSet = new Set(selectedCards.value)
  const decayStages = Array.from({ length: data.maxDecayStage + 1 }, (_, i) => i)
  const rebuiltAt = data.builtAtMs > 0 ? new Date(data.builtAtMs).toLocaleTimeString('ru-RU') : '—'

  return (
    <div class="studio-layout">
      <aside class="studio-panel studio-controls" aria-label="Параметры варианта">
        <h1 class="studio-title">{data.title}</h1>
        <p class="studio-meta">
          {data.chapterId} · {modeLabel.value} · {rebuiltAt}
        </p>

        {data.chapters.length > 1 ? (
          <div class="studio-field">
            <label htmlFor="st-chapter">Глава</label>
            <select
              id="st-chapter"
              class="studio-select"
              value={data.chapterId}
              onChange={(event) => void loadChapter(event.currentTarget.value)}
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
              Карты ({selectedCards.value.length}/{MAX_ACTIVE_CARDS})
            </h2>
            <button
              type="button"
              class="studio-btn"
              onClick={() => {
                selectedCards.value = []
                cardNotice.value = 'Карты сброшены.'
              }}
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
                    const res = toggleCard(data.deck, selectedCards.value, card.id, '01', true)
                    if (res.ok) {
                      selectedCards.value = res.selection
                      cardNotice.value = ''
                    } else {
                      cardNotice.value = res.error?.message ?? 'Нельзя выбрать карту.'
                    }
                  }}
                >
                  {title}
                </button>
              )
            })}
          </div>
          {cardNotice.value.length > 0 ? (
            <p class="studio-warn" role="status" aria-live="polite">
              {cardNotice.value}
            </p>
          ) : null}
          <button
            type="button"
            class={simplifyVoices.value ? 'studio-btn is-active' : 'studio-btn'}
            aria-pressed={simplifyVoices.value}
            onClick={() => {
              simplifyVoices.value = !simplifyVoices.value
            }}
          >
            Упростить голоса: {simplifyVoices.value ? 'вкл' : 'выкл'}
          </button>
        </section>

        {data.laws.map((law) => (
          <div key={law.id} class="studio-field">
            <label htmlFor={`st-law-${law.id}`}>{law.title[data.defaultLocale] ?? law.id}</label>
            <select
              id={`st-law-${law.id}`}
              class="studio-select"
              value={String(lawValues.value[law.id] ?? LAW_UNSET)}
              onChange={(event) => {
                lawValues.value = { ...lawValues.value, [law.id]: Number(event.currentTarget.value) }
              }}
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
            value={String(decayStage.value)}
            onChange={(event) => {
              decayStage.value = Number(event.currentTarget.value)
            }}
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
          class={night.value ? 'studio-btn is-active' : 'studio-btn'}
          aria-pressed={night.value}
          onClick={() => {
            night.value = !night.value
          }}
        >
          Ночь (time.night): {night.value ? 'да' : 'нет'}
        </button>

        <div class="studio-field">
          <label htmlFor="st-season">Сезон</label>
          <select
            id="st-season"
            class="studio-select"
            value={String(season.value)}
            onChange={(event) => {
              season.value = Number(event.currentTarget.value)
            }}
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
            value={String(runN.value)}
            onChange={(event) => {
              runN.value = Number(event.currentTarget.value)
            }}
          >
            {predicates.runs.map(n => <option key={n} value={String(n)}>{n}</option>)}
          </select>
        </div>

        <div class="studio-field">
          <label htmlFor="st-glossary">Стадия словаря</label>
          <select
            id="st-glossary"
            class="studio-select"
            value={String(glossaryStage.value)}
            onChange={(event) => {
              glossaryStage.value = Number(event.currentTarget.value)
            }}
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
              value={locale.value}
              onChange={(event) => {
                locale.value = event.currentTarget.value
              }}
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
          selected={selectedConditions.value}
          change={next => { selectedConditions.value = next }}
        />
      </aside>

      <section class="studio-panel studio-reader-panel" aria-label="Предпросмотр главы">
        <StudioComparison
          key={JSON.stringify([data.bookId, data.chapterId])}
          chapter={preview.value}
          jump={jump}
        />
        <StudioMechanisms
          key={JSON.stringify(['mechanisms', data.bookId, data.chapterId])}
          data={data}
          preview={preview.value}
          jump={jump}
        />
        {data.compileErrors.length > 0 ? (
          <div class="studio-error">
            <h2 class="studio-subtitle">Ошибки компиляции</h2>
            <ul>
              {data.compileErrors.map((err, idx) => (
                <li key={idx}>{err}</li>
              ))}
            </ul>
          </div>
        ) : null}
        <article ref={readerRef} class="gbe-reader" tabIndex={-1} aria-label="Текст главы" />
      </section>

      <StudioLintPanel lint={data.lint} />
    </div>
  )
}

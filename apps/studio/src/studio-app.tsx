import { useEffect, useMemo, useRef } from 'preact/hooks'
import { useSignal } from '@preact/signals'
import {
  buildAtlasEntries,
  buildMotifIndex,
  collectPresentationClasses,
  createResolvedChapter,
  resolve,
} from '@gbe/core'
import { SEASON_WINTER } from '@gbe/format'
import type { ResolvedChapter } from '@gbe/format'
import {
  applyPresentationClasses,
  attachPresentationDecorations,
  renderChapter,
} from '@gbe/reader-dom'
import type { PresentationDecorationsHandle, RenderedChapter } from '@gbe/reader-dom'
import { decodeStudioPayload } from './studio-decoder.ts'
import type { StudioClientPayload } from './studio-decoder.ts'
import { StudioControls } from './studio-controls.tsx'
import { StudioLintPanel } from './studio-lint-panel.tsx'
import { collectPredicates, localSnapshot } from './studio-predicates.tsx'
import { StudioComparison } from './studio-comparison.tsx'
import { StudioMechanisms } from './studio-mechanisms.tsx'
import { buildStudioSnapshot } from './studio-snapshot.ts'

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
    const current = payload.value
    const host = readerRef.current
    if (current === null || host === null || current.chapter === null) {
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
      current,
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
    resolve(current.chapter, snapshot, resolved, current.glossary ?? undefined, current.translations)
    preview.value = resolved
    const rendered = renderChapter(host, resolved)
    renderedRef.current = rendered

    const classes = collectPresentationClasses(current.deck, selectedCards.value, {
      simplifyVoices: simplifyVoices.value,
    })
    applyPresentationClasses(host, classes)
    const classSet = new Set(classes)
    const motifIndex = classSet.has('card-threads') ? buildMotifIndex(current.chapter, resolved) : null
    const atlasEntries = classSet.has('card-atlas') ? buildAtlasEntries(current.chapter, resolved) : []
    decoRef.current = attachPresentationDecorations(host, rendered, {
      classes,
      faces: { enabled: classSet.has('card-faces') },
      voices: { enabled: classSet.has('card-voices') },
      threads:
        motifIndex !== null
          ? { enabled: true, chapter: current.chapter, resolved, motifIndex }
          : { enabled: false, chapter: current.chapter, resolved, motifIndex: { byTheme: new Map() } },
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
  const rebuiltAt = data.builtAtMs > 0 ? new Date(data.builtAtMs).toLocaleTimeString('ru-RU') : '—'

  return (
    <div class="studio-layout">
      <StudioControls
        data={data}
        modeLabel={modeLabel.value}
        rebuiltAt={rebuiltAt}
        selectedCards={selectedCards.value}
        cardNotice={cardNotice.value}
        simplifyVoices={simplifyVoices.value}
        lawValues={lawValues.value}
        decayStage={decayStage.value}
        night={night.value}
        season={season.value}
        runN={runN.value}
        glossaryStage={glossaryStage.value}
        locale={locale.value}
        predicates={predicates}
        selectedConditions={selectedConditions.value}
        onLoadChapter={(chapterId) => void loadChapter(chapterId)}
        onSelectedCardsChange={(next, notice) => {
          selectedCards.value = next
          cardNotice.value = notice
        }}
        onSimplifyVoicesToggle={() => {
          simplifyVoices.value = !simplifyVoices.value
        }}
        onLawChange={(lawId, value) => {
          lawValues.value = { ...lawValues.value, [lawId]: value }
        }}
        onDecayChange={(stage) => {
          decayStage.value = stage
        }}
        onNightToggle={() => {
          night.value = !night.value
        }}
        onSeasonChange={(next) => {
          season.value = next
        }}
        onRunChange={(next) => {
          runN.value = next
        }}
        onGlossaryStageChange={(next) => {
          glossaryStage.value = next
        }}
        onLocaleChange={(next) => {
          locale.value = next
        }}
        onConditionsChange={(next) => {
          selectedConditions.value = next
        }}
      />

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

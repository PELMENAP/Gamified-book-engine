import type { ResolvedChapter } from '@gbe/format'
import { useSignal } from '@preact/signals'
import { useMemo } from 'preact/hooks'

interface ComparisonProps {
  chapter: ResolvedChapter | null
  jump(id: string): void
}

function visibleText(chapter: ResolvedChapter | null): Map<string, string> {
  const values = new Map<string, string>()
  if (!chapter) return values
  for (const block of chapter.blocks) {
    let text = ''
    for (let i = block.runStart; i < block.runStart + block.runCount; i++) {
      text += chapter.runs[i]?.text ?? ''
    }
    values.set(block.id, text)
  }
  return values
}

function compare(before: Map<string, string> | null, after: Map<string, string>) {
  const changes: { id: string; from: string | undefined; to: string | undefined }[] = []
  if (!before) return changes
  for (const [id, to] of after) {
    const from = before.get(id)
    if (from !== to) changes.push({ id, from, to })
  }
  for (const [id, from] of before) {
    if (!after.has(id)) changes.push({ id, from, to: undefined })
  }
  return changes
}

export function StudioComparison({ chapter, jump }: ComparisonProps) {
  const baseline = useSignal<Map<string, string> | null>(null)
  const current = useMemo(() => visibleText(chapter), [chapter])
  const prior = baseline.value
  const changes = useMemo(() => compare(prior, current), [prior, current])
  if (!chapter) return null
  return (
    <section class="studio-comparison" aria-label="Сравнение вариантов главы">
      <div class="studio-card-list">
        <button type="button" class="studio-btn" onClick={() => { baseline.value = current }}>
          {prior ? 'Запомнить текущий вариант' : 'Запомнить для сравнения'}
        </button>
        {prior ? (
          <button type="button" class="studio-btn" onClick={() => { baseline.value = null }}>
            Закрыть сравнение
          </button>
        ) : null}
      </div>
      <p class="studio-meta" role="status" aria-live="polite">
        {!prior ? 'Сравнивайте текст при разных настройках главы.' : !changes.length
          ? 'Текст совпадает. Измените условия или выберите другую карту.'
          : 'Различий по абзацам — ' + changes.length}
      </p>
      {changes.length ? (
        <ol class="studio-changes" aria-label="Изменения текста" tabIndex={0}>
          {changes.map(({ id, from, to }) => (
            <li key={id}>
              <div class="studio-row">
                <strong>{from === undefined ? 'Добавлен' : to === undefined ? 'Убран' : 'Изменён'} · ^{id}</strong>
                {to !== undefined ? (
                  <button type="button" class="studio-btn" aria-label={'К абзацу ' + id} onClick={() => jump(id)}>
                    К тексту
                  </button>
                ) : null}
              </div>
              {from !== undefined ? <p><b>Было</b> {from}</p> : null}
              {to !== undefined ? <p><b>Стало</b> {to}</p> : null}
            </li>
          ))}
        </ol>
      ) : null}
    </section>
  )
}

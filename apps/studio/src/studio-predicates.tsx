import {
  OP_COPIED, OP_FACT, OP_FACT_EQ, OP_LOCALE_EQ, OP_MARKED, OP_OPERANDS, OP_RUN_EQ, OP_SEEN,
  type CompiledChapter, type ReaderSnapshot,
} from '@gbe/format'

const labels = {
  seen: 'Прочитано',
  marked: 'Выделено',
  copied: 'Скопировано',
  fact: 'Факт',
}

type Field = keyof typeof labels

interface Predicate {
  key: string
  id: string
  field: Field
  values: Set<string>
}

export function* studioInstructions(program: Int16Array) {
  let cursor = 0
  while (cursor < program.length) {
    const op = program[cursor++]
    if (op === undefined) break
    const count = OP_OPERANDS[op]
    if (count === undefined || cursor + count > program.length) break
    const arg = count > 0 ? program[cursor] : undefined
    const second = count > 1 ? program[cursor + 1] : undefined
    cursor += count
    yield { op, arg, second }
  }
}

export function collectPredicates(chapter: CompiledChapter | null, defaultLocale: string, locales: readonly string[]) {
  const predicates = new Map<string, Predicate>()
  const languages = new Set([defaultLocale, ...locales])
  const runs = new Set([1, 2, 3])
  for (const program of chapter?.exprs ?? []) {
    for (const { op, arg, second } of studioInstructions(program)) {
      if (arg === undefined || arg < 0 || !chapter) continue
      if (op === OP_RUN_EQ) {
        runs.add(arg)
        continue
      }
      const id = chapter.strings[arg]
      if (!id) continue
      if (op === OP_LOCALE_EQ) {
        languages.add(id)
        continue
      }
      const field = op === OP_SEEN ? 'seen' : op === OP_MARKED ? 'marked' : op === OP_COPIED ? 'copied'
        : op === OP_FACT || op === OP_FACT_EQ ? 'fact' : null
      if (!field) continue
      const key = field + '.' + id
      const predicate: Predicate = predicates.get(key) ?? { key, id, field, values: new Set<string>() }
      if (op === OP_FACT_EQ) {
        const value = second === undefined ? undefined : chapter.strings[second]
        if (value) predicate.values.add(value)
      }
      if (op === OP_FACT) predicate.values.add('true')
      predicates.set(key, predicate)
    }
  }
  return {
    items: [...predicates.values()],
    locales: [...languages],
    runs: [...runs].sort((a, b) => a - b),
  }
}

export function localSnapshot(
  items: readonly Predicate[], selected: ReadonlyMap<string, string>,
): Pick<ReaderSnapshot, 'seen' | 'marked' | 'copied' | 'facts'> {
  const flags = { seen: new Set<string>(), marked: new Set<string>(), copied: new Set<string>() }
  const facts = new Map<string, string>()
  for (const item of items) {
    const value = selected.get(item.key)
    if (value === undefined) continue
    if (item.field !== 'fact') flags[item.field].add(item.id)
    else if (item.values.has(value)) facts.set(item.id, value)
  }
  return { ...flags, facts }
}

interface Props {
  items: readonly Predicate[]
  selected: ReadonlyMap<string, string>
  change(next: Map<string, string>): void
}

export function StudioPredicates({ items, selected, change }: Props) {
  if (!items.length) return null
  const update = (key: string, value: string) => {
    const next = new Map(selected)
    if (value) next.set(key, value)
    else next.delete(key)
    change(next)
  }
  return (
    <fieldset class="studio-predicates">
      <legend>Память читателя</legend>
      <p class="studio-meta">Условия из этой главы. Выбор действует только в предпросмотре.</p>
      {items.map(item => item.field === 'fact' ? (
        <label key={item.key} class="studio-field">
          {labels[item.field]} · {item.id}
          <select
            class="studio-select"
            value={selected.get(item.key) ?? ''}
            onChange={event => update(item.key, event.currentTarget.value)}
          >
            <option value="">Не задан</option>
            {[...item.values].map(value => <option key={value} value={value}>{value}</option>)}
          </select>
        </label>
      ) : (
        <label key={item.key} class="studio-flag">
          <input
            type="checkbox"
            checked={selected.has(item.key)}
            onChange={event => update(item.key, event.currentTarget.checked ? 'true' : '')}
          />
          {labels[item.field]} · {item.id}
        </label>
      ))}
      <button type="button" class="studio-btn" disabled={!selected.size} onClick={() => change(new Map())}>
        Сбросить условия
      </button>
    </fieldset>
  )
}

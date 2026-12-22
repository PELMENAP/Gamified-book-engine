import { useSignal } from '@preact/signals'
import { useMemo } from 'preact/hooks'
import {
  OP_CARD, OP_COPIED, OP_FACT, OP_FACT_EQ, OP_LAW_EQ, OP_LOCALE_EQ, OP_MARKED, OP_RUN_EQ, OP_SEASON_EQ,
  OP_SEEN, OP_TIME_NIGHT, SEASON_NAMES,
  type Block, type CompiledChapter, type Mod, type ResolvedChapter, type Scene,
} from '@gbe/format'
import type { StudioClientPayload } from './studio-decoder.ts'
import { studioInstructions } from './studio-predicates.tsx'

const categories = {
  scene: 'Сцены',
  decay: 'Изменение текста',
  glossary: 'Глоссарий',
  condition: 'Условия',
  layer: 'Слои',
  interaction: 'Допросы, замки и портрет',
  recap: 'Пересказ',
  pace: 'Темп',
  theme: 'Темы',
  cue: 'Настроение, фон и пульс',
}

type Category = keyof typeof categories
type Features = Map<Category, Set<string>>

interface Anchor {
  scene: Scene | undefined
  block: string | null
  features: Features
}

const pace = { flow: 'Прокрутка', para: 'По абзацам', word: 'По словам' }
const cues = { ambience: 'Фон', mood: 'Настроение', pulse: 'Пульс' }
const markers = { interrogation: 'Допрос', lock: 'Замок', portrait: 'Портрет' }
const operations = { replace: 'замена', remove: 'удаление', before: 'перед', after: 'после' }

function add(features: Features, category: Category, text: string) {
  const values = features.get(category) ?? new Set<string>()
  values.add(text)
  features.set(category, values)
}

function themes(mask: number) {
  const bits: number[] = []
  for (let bit = 0; bit < 32; bit++) {
    if ((mask & (1 << bit)) !== 0) bits.push(bit)
  }
  return 'Темы № ' + bits.join(', ')
}

function sceneFeatures(scene: Scene) {
  const features: Features = new Map()
  features.set('scene', new Set())
  add(features, 'pace', pace[scene.pace])
  if (scene.themes) add(features, 'theme', themes(scene.themes))
  if (scene.decay.kind === 'chapter') add(features, 'decay', 'Изменение по главе ' + scene.decay.chapter)
  if (scene.decay.kind === 'visits') add(features, 'decay', 'Изменение по визитам, шаг ' + scene.decay.step)
  return features
}

function blockFeatures(block: Block, scene: Scene | undefined) {
  const features: Features = new Map()
  if (block.kind === 'recap') add(features, 'recap', 'Пересказ')
  if (block.kind === 'interrogation' || block.kind === 'lock' || block.kind === 'portrait') {
    add(features, 'interaction', markers[block.kind])
  }
  if (block.themes && block.themes !== scene?.themes) add(features, 'theme', themes(block.themes))
  const stages = new Set<number>()
  for (const run of block.runs) {
    if (run.decayStage !== undefined) stages.add(run.decayStage)
    if (run.word !== undefined) add(features, 'glossary', 'Глоссарий № ' + run.word)
    if (run.tempo === 'word') add(features, 'pace', 'Темп по словам')
  }
  if (stages.size) add(features, 'decay', 'Стадии ' + [...stages].sort((a, b) => a - b).join(', '))
  return features
}

function inputs(data: StudioClientPayload, chapter: CompiledChapter, ref: number) {
  const program = chapter.exprs[ref]
  const names = new Set<string>()
  if (!program) return names
  for (const { op, arg } of studioInstructions(program)) {
    if (op === OP_TIME_NIGHT) names.add('Ночь')
    if (arg === undefined || arg < 0) continue
    const id = chapter.strings[arg]
    if (op === OP_CARD) names.add('Карта ' + (data.deck.cards[arg]?.id ?? arg))
    else if (op === OP_LAW_EQ) names.add('Закон ' + (data.laws[arg]?.id ?? arg))
    else if (op === OP_SEASON_EQ) names.add('Сезон ' + (SEASON_NAMES[arg] ?? arg))
    else if (op === OP_RUN_EQ) names.add('Чтение № ' + arg)
    else if (id && op === OP_SEEN) names.add('Прочитано ^' + id)
    else if (id && op === OP_MARKED) names.add('Выделено ^' + id)
    else if (id && op === OP_COPIED) names.add('Скопировано ' + id)
    else if (id && (op === OP_FACT || op === OP_FACT_EQ)) names.add('Факт ' + id)
    else if (id && op === OP_LOCALE_EQ) names.add('Язык ' + id)
  }
  return names
}

function collectAnchors(data: StudioClientPayload, chapter: CompiledChapter) {
  const anchors: Anchor[] = []
  const owners = new Map<string, Scene>()
  const byIndex = new Map<number, Scene>()
  const starts = new Map<number, Scene[]>()
  const byTarget = new Map<string, Mod[]>()
  const byBlock = new Map<number, string[]>()
  const byExpression = new Map<number, Set<string>>()
  for (const scene of chapter.scenes) {
    const group = starts.get(scene.firstBlock) ?? []
    group.push(scene)
    starts.set(scene.firstBlock, group)
    const end = Math.min(chapter.blocks.length, scene.firstBlock + scene.blockCount)
    for (let i = scene.firstBlock; i < end; i++) byIndex.set(i, scene)
  }
  for (const mod of chapter.mods) {
    const group = byTarget.get(mod.target) ?? []
    group.push(mod)
    byTarget.set(mod.target, group)
  }
  for (const cue of chapter.cues) {
    const group = byBlock.get(cue.block) ?? []
    group.push(cues[cue.kind] + ' · ' + (chapter.strings[cue.value] ?? ''))
    byBlock.set(cue.block, group)
  }

  function condition(features: Features, ref: number) {
    const names = byExpression.get(ref) ?? inputs(data, chapter, ref)
    byExpression.set(ref, names)
    if (!names.size) add(features, 'condition', 'Условие № ' + ref)
    for (const name of names) add(features, 'condition', name)
  }

  function record(block: Block, scene: Scene | undefined, features: Features) {
    if (scene) owners.set(block.id, scene)
    for (const run of block.runs) {
      if (run.when !== undefined) condition(features, run.when)
    }
    if (features.size) anchors.push({ scene, block: block.id, features })
  }

  for (let index = 0; index <= chapter.blocks.length; index++) {
    for (const scene of starts.get(index) ?? []) {
      anchors.push({ scene, block: null, features: sceneFeatures(scene) })
    }
    const block = chapter.blocks[index]
    if (!block) continue
    const scene = byIndex.get(index)
    const features = blockFeatures(block, scene)
    for (const cue of byBlock.get(index) ?? []) add(features, 'cue', cue)
    const mods = byTarget.get(block.id) ?? []
    for (const mod of mods) {
      add(features, 'layer', mod.layer + ' · ' + operations[mod.op])
      condition(features, mod.when)
    }
    record(block, scene, features)
    for (const mod of mods) {
      for (const variant of mod.blocks ?? []) {
        const extra = blockFeatures(variant, scene)
        add(extra, 'layer', mod.layer + ' · ' + operations[mod.op] + ' ^' + block.id)
        condition(extra, mod.when)
        record(variant, scene, extra)
      }
    }
  }
  return { anchors, owners }
}

interface Props {
  data: StudioClientPayload
  preview: ResolvedChapter | null
  jump(id: string): void
}

export function StudioMechanisms({ data, preview, jump }: Props) {
  const expanded = useSignal(false)
  const filter = useSignal('')
  const hiddenOnly = useSignal(false)
  const open = expanded.value
  const index = useMemo(() => open && data.chapter ? collectAnchors(data, data.chapter) : null, [open, data])
  const rows = useMemo(() => {
    if (!index || !preview || preview.chapterId !== data.chapterId) return []
    const visible = new Set<string>()
    const first = new Map<Scene, string>()
    for (const { id } of preview.blocks) {
      visible.add(id)
      const scene = index.owners.get(id)
      if (scene && !first.has(scene)) first.set(scene, id)
    }
    return index.anchors.map(({ block, scene, features }) => ({
      title: block ? (scene ? scene.id + ' · ' : '') + '^' + block : 'Сцена ' + (scene?.id ?? ''),
      target: block ? (visible.has(block) ? block : undefined) : scene && first.get(scene),
      features,
    }))
  }, [index, preview, data.chapterId])
  if (!data.chapter || !preview) return null
  const category = filter.value
  const hidden = hiddenOnly.value
  const selected = rows.filter(row => (!category || row.features.has(category as Category)) &&
    (!hidden || row.target === undefined))
  return (
    <details class="studio-mechanisms" onToggle={event => { expanded.value = event.currentTarget.open }}>
      <summary>Механики главы</summary>
      <p class="studio-meta">Показаны места разметки и параметры условий. Переход ведёт к видимому абзацу.</p>
      <div class="studio-card-list">
        <label class="studio-field">
          Механика
          <select class="studio-select" value={category} onChange={event => { filter.value = event.currentTarget.value }}>
            <option value="">Все механики</option>
            {Object.entries(categories).map(([id, title]) => <option key={id} value={id}>{title}</option>)}
          </select>
        </label>
        <label class="studio-flag">
          <input type="checkbox" checked={hidden} onChange={event => { hiddenOnly.value = event.currentTarget.checked }} />
          Только скрытые
        </label>
      </div>
      <p class="studio-meta" role="status">
        {selected.length ? 'Мест в списке — ' + selected.length : 'Нет мест с такими параметрами.'}
      </p>
      {selected.length ? (
        <ul class="studio-changes" aria-label="Сцены и абзацы" tabIndex={0}>
          {selected.map(({ title, features, target }) => (
            <li key={title}>
              <div>
                <strong>{title}</strong>
                <div class="studio-meta">{[...features.values()].flatMap(values => [...values]).join(' · ')}</div>
              </div>
              {target === undefined ? <span class="studio-meta">Скрыто</span> : (
                <button type="button" class="studio-btn" onClick={() => jump(target)} aria-label={'К тексту · ' + title}>
                  К тексту
                </button>
              )}
            </li>
          ))}
        </ul>
      ) : null}
    </details>
  )
}

import type { CompiledChapter, Interrogation, InterrogationAnswer, ResolvedChapter, SaveFile } from '@gbe/format'
import type { LiveAnnouncer, RenderedChapter } from '@gbe/reader-dom'
import type { PwaMeta } from './ir-decode.ts'
import './interrogations.css'

interface Options {
  chapter: CompiledChapter
  meta: PwaMeta
  resolved: ResolvedChapter
  rendered: RenderedChapter
  witness: boolean
  announcer: LiveAnnouncer
  drafts: Map<string, string>
  getSave(): SaveFile
  onCommit(laws: SaveFile['laws'], facts: SaveFile['facts']): void
}

function sourceElements({ rendered, chapter, resolved }: Options) {
  const elements: { element: Element; source: number }[] = []
  let lock = 0
  for (const element of rendered.container.children) {
    if (element.classList.contains('gbe-lock')) {
      while (lock < chapter.blocks.length && chapter.blocks[lock]?.kind !== 'lock') lock++
      elements.push({ element, source: lock++ })
    } else if (element.hasAttribute('data-block-index')) {
      const index = Number(element.getAttribute('data-block-index'))
      const source = resolved.blocks[index]?.source
      if (source !== undefined) elements.push({ element, source })
    }
  }
  return elements
}

function stopPacing(event: Event) {
  event.stopPropagation()
}

function createQuestion(item: Interrogation, options: Options, signal: AbortSignal) {
  const { getSave, onCommit, witness, drafts, announcer } = options
  const key = `interrogation.${item.id}`
  const { runN, facts, laws } = getSave()
  const draft = `${runN}:${item.id}`
  const law = item.answers[0]?.law?.id
  const fixed = Object.hasOwn(facts, key) || (law !== undefined && Object.hasOwn(laws, law))
  const selected = fixed ? facts[key] : drafts.get(draft)
  const group = document.createElement('fieldset')
  group.className = 'gbe-interrogation'
  group.disabled = fixed
  const legend = document.createElement('legend')
  legend.appendChild(document.createTextNode(item.question))
  const note = document.createElement('p')
  note.className = 'gbe-note'
  const status = (done: boolean) => {
    note.replaceChildren(document.createTextNode(done ? 'Ответ сохранён.' : 'Можно изменить ответ до выхода из сцены.'))
  }
  status(fixed)
  group.append(legend, note)
  const reaction = document.createElement('p')
  reaction.setAttribute('role', 'status')
  reaction.setAttribute('aria-live', 'polite')
  const showReaction = (answer: InterrogationAnswer) => {
    if (!witness) return
    reaction.hidden = !answer.reaction
    reaction.replaceChildren(document.createTextNode(answer.reaction ?? ''))
  }
  for (const answer of item.answers) {
    if (answer.witness && !witness && (!fixed || selected !== answer.id)) continue
    const label = document.createElement('label')
    const radio = document.createElement('input')
    radio.type = 'radio'
    radio.name = key
    radio.autocomplete = 'off'
    radio.checked = selected === answer.id
    if (radio.checked) showReaction(answer)
    radio.addEventListener('change', () => {
      if (!radio.checked || group.disabled || getSave().runN !== runN) return
      drafts.set(draft, answer.id)
      showReaction(answer)
      announcer.announceInterrogation('Ответ выбран. Можно изменить его до выхода из сцены.')
    }, { signal })
    label.append(radio, document.createTextNode(answer.text))
    group.appendChild(label)
  }
  if (witness) group.appendChild(reaction)
  for (const type of ['click', 'keydown', 'touchstart', 'touchend']) {
    group.addEventListener(type, stopPacing, { signal })
  }
  function commit() {
    if (group.disabled) return
    const answer = item.answers.find(option => option.id === drafts.get(draft))
    if (!answer) return
    const save = getSave()
    if (save.runN !== runN || Object.hasOwn(save.facts, key) ||
      (law !== undefined && Object.hasOwn(save.laws, law))) return
    const nextLaws = answer.law ? { ...save.laws, [answer.law.id]: answer.law.value } : save.laws
    const nextFacts = { ...save.facts, ...answer.facts, [key]: answer.id }
    onCommit(nextLaws, nextFacts)
    drafts.delete(draft)
    group.disabled = true
    status(true)
    announcer.announceInterrogation('Ответ сохранён.')
  }
  return { group, commit }
}

function isDisplayed(element: Element): boolean {
  return element.getClientRects().length > 0
}

export function mountInterrogations(options: Options) {
  const { chapter, meta, rendered } = options
  const controller = new AbortController()
  const questions: ReturnType<typeof createQuestion>[] = []
  const observers: IntersectionObserver[] = []
  if (meta.interrogations?.length) {
    const elements = sourceElements(options)
    const slots = meta.interrogations.map(item => {
      const source = chapter.blocks.findIndex(block => block.id === item.blockId)
      const block = chapter.blocks[source]
      const scene = chapter.scenes.find(entry => source >= entry.firstBlock && source < entry.firstBlock + entry.blockCount)
      if (block?.kind !== 'interrogation' || block.core || block.runs.length || !scene) {
        throw new Error('invalid-interrogation-anchor')
      }
      const question = createQuestion(item, options, controller.signal)
      questions.push(question)
      const index = elements.findIndex(entry => entry.source > source)
      const at = index < 0 ? elements.length : index
      rendered.container.insertBefore(question.group, elements[at]?.element ?? null)
      elements.splice(at, 0, { source, element: question.group })
      return { question, scene }
    })
    for (const { question, scene } of slots) {
      const end = scene.firstBlock + scene.blockCount
      const inside = elements.filter(node => node.source >= scene.firstBlock && node.source < end)
      const first = inside[0]!.element
      const last = inside[inside.length - 1]!.element
      const observer = new IntersectionObserver(() => {
        if (controller.signal.aborted || !first.isConnected || !last.isConnected) return
        const above = isDisplayed(last) && last.getBoundingClientRect().bottom <= 0
        const below = isDisplayed(first) && first.getBoundingClientRect().top >= window.innerHeight
        if (above || below || !inside.some(node => isDisplayed(node.element))) question.commit()
      })
      observer.observe(first)
      observer.observe(last)
      observer.observe(question.group)
      observers.push(observer)
    }
  }
  function commit() {
    for (const question of questions) question.commit()
  }
  return {
    commit,
    dispose(saveAnswers = true) {
      if (controller.signal.aborted) return
      if (saveAnswers) commit()
      controller.abort()
      for (const observer of observers) observer.disconnect()
      for (const question of questions) question.group.remove()
    },
  }
}

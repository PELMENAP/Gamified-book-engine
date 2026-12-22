import { isBlockId } from './ids.ts'
import { MAX_INTERROGATIONS, MAX_LAWS } from './state.ts'

export interface InterrogationAnswer {
  id: string
  text: string
  witness: boolean
  reaction?: string
  law?: { id: string; value: string }
  facts: Record<string, string>
}

export interface Interrogation {
  id: string
  with: string
  blockId: string
  question: string
  answers: InterrogationAnswer[]
}

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function name(value: unknown): value is string {
  return typeof value === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(value) &&
    !Object.hasOwn(Object.prototype, value) && value !== 'prototype'
}

function line(value: unknown): value is string {
  return typeof value === 'string' && value.length <= 4096 && value.trim().length > 0 && !/[\r\n]/.test(value)
}

export function isInterrogations(
  value: unknown,
  laws: ReadonlyMap<string, readonly string[]>,
  blocks: readonly string[],
): value is Interrogation[] {
  if (!Array.isArray(value) || value.length > MAX_INTERROGATIONS || laws.size > MAX_LAWS) return false
  const ids = new Set<string>()
  const usedLaws = new Set<string>()
  let last = -1
  for (const item of value) {
    if (!record(item) || !name(item['id']) || ids.has(item['id']) || !name(item['with']) ||
      typeof item['blockId'] !== 'string' || !isBlockId(item['blockId']) || !line(item['question'])) return false
    ids.add(item['id'])
    const index = blocks.indexOf(item['blockId'])
    if (index <= last) return false
    last = index
    const answers = item['answers']
    if (!Array.isArray(answers) || answers.length < 2 || answers.length > 32) return false
    const options = new Set<string>()
    const values = new Set<string>()
    let extra = 0
    let target: string | null | undefined
    for (const answer of answers) {
      if (!record(answer) || !name(answer['id']) || options.has(answer['id']) ||
        typeof answer['witness'] !== 'boolean' || !line(answer['text']) ||
        (answer['reaction'] !== undefined && !line(answer['reaction']))) return false
      options.add(answer['id'])
      if (answer['witness']) extra++
      const facts = answer['facts']
      if (!record(facts) || Object.keys(facts).length > 16 ||
        Object.entries(facts).some(([key, val]) => !name(key) || !name(val))) return false
      const law = answer['law']
      if (law !== undefined) {
        if (!record(law) || !name(law['id']) || !name(law['value']) ||
          !laws.get(law['id'])?.includes(law['value']) || usedLaws.has(law['id']) ||
          (target !== undefined && target !== law['id'])) return false
        target = law['id']
        if (!answer['witness']) values.add(law['value'])
      } else {
        if (target || !Object.keys(facts).length) return false
        target = null
      }
    }
    if (extra > 1 || answers.length - extra < 2) return false
    if (target) {
      if (values.size !== laws.get(target)?.length || values.size < 2) return false
      usedLaws.add(target)
    }
  }
  return true
}

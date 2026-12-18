import {
  EXPR_MAX_LENGTH,
  EXPR_MAX_STACK,
  MAX_CARDS,
  OP_AND,
  OP_CARD,
  OP_COPIED,
  OP_COUNT,
  OP_FACT,
  OP_FACT_EQ,
  OP_FALSE,
  OP_LAW_EQ,
  OP_LOCALE_EQ,
  OP_MARKED,
  OP_NOT,
  OP_OPERANDS,
  OP_OR,
  OP_POPS,
  OP_RUN_EQ,
  OP_SEASON_EQ,
  OP_SEEN,
  OP_TIME_NIGHT,
  OP_TRUE,
} from '@gbe/format'
import type { ReaderSnapshot } from '@gbe/format'

const EVAL_STACK = new Uint8Array(EXPR_MAX_STACK)

export function evaluate(program: Int16Array, snapshot: ReaderSnapshot, strings: readonly string[]): boolean {
  const length = program.length
  if (length === 0 || length > EXPR_MAX_LENGTH) return false

  let ip = 0
  let sp = 0

  while (ip < length) {
    const op = program[ip]
    ip++
    if (op === undefined || op <= 0 || op >= OP_COUNT) return false

    const operands = OP_OPERANDS[op]
    const pops = OP_POPS[op]
    if (operands === undefined || pops === undefined) return false
    if (ip + operands > length) return false
    if (sp < pops) return false
    if (sp - pops + 1 > EXPR_MAX_STACK) return false

    switch (op) {
      case OP_TRUE:
        EVAL_STACK[sp] = 1
        sp++
        break
      case OP_FALSE:
        EVAL_STACK[sp] = 0
        sp++
        break
      case OP_CARD: {
        const cardIndex = program[ip] ?? -1
        ip++
        EVAL_STACK[sp] = cardIndex >= 0 && cardIndex < MAX_CARDS && (snapshot.cards & (1 << cardIndex)) !== 0 ? 1 : 0
        sp++
        break
      }
      case OP_LAW_EQ: {
        const lawIndex = program[ip] ?? -1
        const valueIndex = program[ip + 1] ?? 0
        ip += 2
        EVAL_STACK[sp] =
          lawIndex >= 0 && lawIndex < snapshot.laws.length && valueIndex >= 1 && snapshot.laws[lawIndex] === valueIndex ? 1 : 0
        sp++
        break
      }
      case OP_TIME_NIGHT:
        EVAL_STACK[sp] = snapshot.time.night ? 1 : 0
        sp++
        break
      case OP_SEASON_EQ: {
        const season = program[ip] ?? -1
        ip++
        EVAL_STACK[sp] = snapshot.time.season === season ? 1 : 0
        sp++
        break
      }
      case OP_RUN_EQ: {
        const runValue = program[ip] ?? -1
        ip++
        EVAL_STACK[sp] = snapshot.runN === runValue ? 1 : 0
        sp++
        break
      }
      case OP_SEEN: {
        const idx = program[ip] ?? -1
        ip++
        const id = strings[idx]
        EVAL_STACK[sp] = id !== undefined && snapshot.seen.has(id) ? 1 : 0
        sp++
        break
      }
      case OP_MARKED: {
        const idx = program[ip] ?? -1
        ip++
        const id = strings[idx]
        EVAL_STACK[sp] = id !== undefined && snapshot.marked.has(id) ? 1 : 0
        sp++
        break
      }
      case OP_FACT: {
        const idx = program[ip] ?? -1
        ip++
        const id = strings[idx]
        EVAL_STACK[sp] = id !== undefined && snapshot.facts.has(id) ? 1 : 0
        sp++
        break
      }
      case OP_FACT_EQ: {
        const factIdx = program[ip] ?? -1
        const valueIdx = program[ip + 1] ?? -1
        ip += 2
        const factId = strings[factIdx]
        const expected = strings[valueIdx]
        EVAL_STACK[sp] = factId !== undefined && expected !== undefined && snapshot.facts.get(factId) === expected ? 1 : 0
        sp++
        break
      }
      case OP_COPIED: {
        const idx = program[ip] ?? -1
        ip++
        const id = strings[idx]
        EVAL_STACK[sp] = id !== undefined && snapshot.copied.has(id) ? 1 : 0
        sp++
        break
      }
      case OP_LOCALE_EQ: {
        const idx = program[ip] ?? -1
        ip++
        const locale = strings[idx]
        EVAL_STACK[sp] = locale !== undefined && snapshot.locale === locale ? 1 : 0
        sp++
        break
      }
      case OP_NOT:
        EVAL_STACK[sp - 1] = EVAL_STACK[sp - 1] === 0 ? 1 : 0
        break
      case OP_AND:
        sp--
        EVAL_STACK[sp - 1] = EVAL_STACK[sp - 1] !== 0 && EVAL_STACK[sp] !== 0 ? 1 : 0
        break
      case OP_OR:
        sp--
        EVAL_STACK[sp - 1] = EVAL_STACK[sp - 1] !== 0 || EVAL_STACK[sp] !== 0 ? 1 : 0
        break
      default:
        return false
    }
  }

  return sp === 1 && EVAL_STACK[0] !== 0
}

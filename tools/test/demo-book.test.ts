import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { compileEncryptedBook, loadBook, previewDemo } from '@gbe/compiler'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { assembleDemoBook, omitPassages } from '../lib/demo-book.ts'
import { abs } from '../lib/repo.ts'

const COMPILE_TIMEOUT_MS = 20_000
let target = ''

beforeEach(() => {
  target = mkdtempSync(join(tmpdir(), 'gbe-demo-test-'))
})

afterEach(() => {
  rmSync(target, { recursive: true, force: true })
})

test('the studio opens the demo without errors', () => {
  const { loaded, pipeline } = previewDemo(abs('book'))
  expect(loaded.errors).toEqual([])
  expect(pipeline.errors).toEqual([])
  expect(pipeline.chapter?.blocks.length).toBeGreaterThan(0)
}, COMPILE_TIMEOUT_MS)

test('the demo becomes a separate book that the encrypted build accepts', () => {
  assembleDemoBook(abs('book'), target)
  const source = loadBook(abs('book')).book
  const { book, errors } = loadBook(target)
  expect(errors).toEqual([])
  expect(book?.id).toBe(`${source?.id}-demo`)
  expect(book?.contentVersion).toBeGreaterThan(source?.contentVersion ?? 0)
  expect(() => compileEncryptedBook(target, false)).not.toThrow()
}, COMPILE_TIMEOUT_MS)

test('omitted passages disappear with their nested print text', () => {
  const omitted = { interrogation: 0, portrait: 0 }
  const source = 'До\n::portrait{id=a}\nТекст\n::print\nПечать\n::end\n::end\n::core\nПосле\n::end'
  expect(omitPassages(source, omitted)).toBe('До\n::core\nПосле\n::end')
  expect(omitted).toEqual({ interrogation: 0, portrait: 1 })
  expect(() => omitPassages('::portrait\nТекст', omitted)).toThrow('Unclosed passage')
})

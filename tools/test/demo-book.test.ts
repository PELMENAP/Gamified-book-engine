import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { compileEncryptedBook, loadBook, previewDemo } from '@gbe/compiler'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { assembleDemoBook, withDemoBook } from '../lib/demo-book.ts'
import { abs } from '../lib/repo.ts'

const COMPILE_TIMEOUT_MS = 20_000
let target = ''

beforeEach(() => {
  target = mkdtempSync(join(tmpdir(), 'gbe-demo-test-'))
})

afterEach(() => {
  rmSync(target, { recursive: true, force: true })
})

test('the studio opens every demo chapter without errors', () => {
  const { loaded, chapters } = previewDemo(abs('book'))
  expect(loaded.errors).toEqual([])
  expect(chapters.length).toBeGreaterThan(1)
  for (const id of chapters) {
    const { pipeline, chapterId } = previewDemo(abs('book'), id)
    expect(chapterId).toBe(id)
    expect(pipeline.errors).toEqual([])
    expect(pipeline.chapter?.blocks.length).toBeGreaterThan(0)
  }
  expect(previewDemo(abs('book'), 'ch99').chapterId).toBe(chapters[0])
}, COMPILE_TIMEOUT_MS)

test('a failed build leaves no temporary demo source', () => {
  let source = ''
  expect(() => withDemoBook(path => {
    source = path
    expect(existsSync(join(path, 'book.yaml'))).toBe(true)
    throw new Error('build interrupted')
  })).toThrow('build interrupted')
  expect(existsSync(source)).toBe(false)
}, COMPILE_TIMEOUT_MS)

test('the demo becomes a separate book with its question and portrait', () => {
  assembleDemoBook(abs('book'), target)
  const source = loadBook(abs('book')).book
  const { book, errors } = loadBook(target)
  expect(errors).toEqual([])
  expect(book?.id).toBe(`${source?.id}-demo`)
  expect(book?.contentVersion).toBeGreaterThan(source?.contentVersion ?? 0)
  const { chapters, portrait } = compileEncryptedBook(target, false)
  expect(chapters.flatMap(({ interrogations }) => interrogations)).not.toHaveLength(0)
  expect(portrait?.neutral).toBeTruthy()
  expect(portrait?.claims).not.toHaveLength(0)
}, COMPILE_TIMEOUT_MS)

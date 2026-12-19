import { mkdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { loadBook } from './book-loader.ts'
import { encodeCompiledChapter } from './ir-codec.ts'
import { runChapterPipeline } from './pipeline.ts'

export function exportChapterJson(bookDir: string, chapterId: string, outDir: string): number {
  const loaded = loadBook(resolve(bookDir))
  if (loaded.errors.length > 0 || loaded.book === null || loaded.deck === null) {
    for (const err of loaded.errors) process.stderr.write(`${err.file}:${err.line}:${err.col}: ${err.message}\n`)
    return 1
  }

  const result = runChapterPipeline({
    bookDir,
    chapterId,
    target: 'text',
  })
  if (result.errors.length > 0 || result.chapter === null) {
    for (const err of result.errors) process.stderr.write(`${err}\n`)
    return 1
  }

  const chapter = result.chapter
  const part = loaded.parts.find((item) => item.chapters.includes(chapter.chapterId))
  const partId = part?.id ?? loaded.book.parts[0] ?? '01'
  const title = loaded.book.title[loaded.book.defaultLocale] ?? loaded.book.id
  const targetDir = resolve(outDir)
  mkdirSync(targetDir, { recursive: true })

  writeFileSync(join(targetDir, `${chapter.chapterId}.json`), encodeCompiledChapter(chapter), 'utf8')
  const meta = {
    bookId: loaded.book.id,
    title,
    contentVersion: loaded.book.contentVersion,
    defaultLocale: loaded.book.defaultLocale,
    chapterId: chapter.chapterId,
    partId,
    deck: loaded.deck,
    laws: loaded.laws?.laws ?? [],
    blockOrder: chapter.blocks.map((block) => block.id),
  }
  writeFileSync(join(targetDir, 'meta.json'), `${JSON.stringify(meta, null, 2)}\n`, 'utf8')
  return 0
}

const isMain = process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)
if (isMain) {
  const [bookDir = 'packages/compiler/test/fixtures', chapterId = 'ch01', outDir = 'apps/pwa/public/packs'] =
    process.argv.slice(2)
  process.exitCode = exportChapterJson(bookDir, chapterId, outDir)
}

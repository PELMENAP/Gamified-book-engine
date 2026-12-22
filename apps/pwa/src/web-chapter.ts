import type { WebChapter } from '@gbe/platform'
import { decodeChapterIr, decodePwaMeta } from './ir-decode.ts'
import { validateTranslationRuns } from './translations.ts'

export function decodeWebChapter(raw: Pick<WebChapter, 'chapter' | 'meta' | 'manifest'>) {
  const decoder = new TextDecoder('utf-8', { fatal: true })
  try {
    const meta = decodePwaMeta(decoder.decode(raw.meta)).value
    const chapter = decodeChapterIr(decoder.decode(raw.chapter)).value
    if (
      !meta || !chapter ||
      meta.bookId !== raw.manifest.bookId ||
      meta.contentVersion !== raw.manifest.contentVersion ||
      chapter.contentVersion !== meta.contentVersion ||
      chapter.chapterId !== meta.chapterId ||
      chapter.blocks.length !== meta.blockOrder.length ||
      chapter.blocks.some((block, i) => block.id !== meta.blockOrder[i])
    ) throw new Error('invalid-chapter')
    validateTranslationRuns(chapter, meta.translations)
    return { meta, chapter }
  } finally {
    raw.meta.fill(0)
    raw.chapter.fill(0)
  }
}

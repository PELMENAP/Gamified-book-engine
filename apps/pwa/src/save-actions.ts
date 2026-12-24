import { migrateSave } from '@gbe/core'
import type { SaveFile } from '@gbe/format'
import { DEFAULT_SAVE_IMPORT_MAX_BYTES, downloadSaveFile, importSaveJson } from '@gbe/platform'
import { resolveSavedPosition } from './chapter-navigation.ts'
import type { PwaMeta } from './ir-decode.ts'

export type SaveImportReadResult =
  | { ok: true; candidate: SaveFile }
  | { ok: false; notice: string }

export async function readSaveImportCandidate(
  file: File,
  meta: PwaMeta,
  chapterBlocks: readonly (readonly string[])[] | undefined,
): Promise<SaveImportReadResult> {
  if (!file.size || file.size > DEFAULT_SAVE_IMPORT_MAX_BYTES) {
    return { ok: false, notice: 'Для импорта нужен непустой файл сохранения объёмом до 1 МБ.' }
  }
  const text = await file.text()
  const res = importSaveJson<SaveFile>(text, {
    validate: (parsed) => {
      const migrated = migrateSave(parsed, {
        defaultLocale: meta.defaultLocale,
        expectedBookId: meta.bookId,
      })
      return {
        save: migrated.save,
        errors: migrated.errors.map((e) => e.message),
      }
    },
  })
  if (res.save === null) {
    return { ok: false, notice: 'Импорт отклонён: некорректный файл сейва.' }
  }
  return {
    ok: true,
    candidate: {
      ...res.save,
      position: resolveSavedPosition(res.save, chapterBlocks, meta.chapterOrder),
    },
  }
}

export async function exportReaderSave(
  save: SaveFile,
  nowMs: number,
  customExport?: (save: SaveFile, now: number) => Promise<void | 'cancelled'>,
): Promise<'exported' | 'cancelled'> {
  if (customExport) {
    if (await customExport(save, nowMs) === 'cancelled') return 'cancelled'
    return 'exported'
  }
  if (!downloadSaveFile(save, nowMs)) throw new Error('export-unavailable')
  return 'exported'
}

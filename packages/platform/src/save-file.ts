import type { SaveFile } from '@gbe/format'
import type { SaveExportResult, SaveImportResult } from './ports.ts'

export const DEFAULT_SAVE_IMPORT_MAX_BYTES = 1024 * 1024
export const DEFAULT_EXPORT_INTERVAL_MS = 7 * 24 * 60 * 60 * 1000

export interface ImportSaveOptions<T> {
  maxBytes?: number
  validate: (parsed: unknown) => SaveImportResult<T>
}

export function exportSaveJson(save: SaveFile): string {
  return `${JSON.stringify(save, null, 2)}\n`
}

export function createSaveExportFilename(bookId: string, nowMs: number): string {
  const sanitized = bookId
    .replace(/[^A-Za-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64)
  const slug = sanitized.length > 0 ? sanitized : 'book'
  const date = new Date(nowMs).toISOString().slice(0, 10)
  return `gbe-save-${slug}-${date}.json`
}

export function buildSaveExport(save: SaveFile, nowMs: number): SaveExportResult {
  const content = exportSaveJson(save)
  const byteLength = new TextEncoder().encode(content).byteLength
  return {
    filename: createSaveExportFilename(save.bookId, nowMs),
    content,
    byteLength,
  }
}

export function importSaveJson<T>(rawText: string, options: ImportSaveOptions<T>): SaveImportResult<T> {
  const maxBytes = options.maxBytes ?? DEFAULT_SAVE_IMPORT_MAX_BYTES
  if (rawText.trim().length === 0) {
    return { save: null, errors: ['save file is empty'] }
  }
  const byteLength = new TextEncoder().encode(rawText).byteLength
  if (byteLength > maxBytes) {
    return { save: null, errors: [`save file size ${byteLength} exceeds limit ${maxBytes}`] }
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(rawText)
  } catch {
    return { save: null, errors: ['save file is not valid JSON'] }
  }
  try {
    const result = options.validate(parsed)
    return { save: result.save, errors: result.errors.slice() }
  } catch {
    return { save: null, errors: ['save validation failed'] }
  }
}

export function shouldPromptSaveExport(
  lastExportAt: number | null,
  lastOpenedAt: number,
  intervalMs: number = DEFAULT_EXPORT_INTERVAL_MS,
): boolean {
  if (lastOpenedAt <= 0) return false
  if (lastExportAt === null) return true
  return lastOpenedAt - lastExportAt >= intervalMs
}

export function downloadSaveFile(save: SaveFile, nowMs: number): boolean {
  if (typeof document === 'undefined' || typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') {
    return false
  }
  const exported = buildSaveExport(save, nowMs)
  const blob = new Blob([exported.content], { type: 'application/json' })
  const url = URL.createObjectURL(blob)
  try {
    const link = document.createElement('a')
    link.href = url
    link.download = exported.filename
    document.body.appendChild(link)
    link.click()
    link.remove()
    return true
  } finally {
    URL.revokeObjectURL(url)
  }
}

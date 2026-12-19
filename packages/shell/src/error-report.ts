import { SAVE_SCHEMA_VERSION } from '@gbe/format'
import type { ReaderSettings } from '@gbe/format'

export interface SafeErrorReportMeta {
  appVersion: string
  runtime: string
  contentVersion: number
  schemaVersion?: number
  activeCardCount: number
  settings: ReaderSettings
  code?: string
}

export interface SafeErrorReport {
  format: 1
  appVersion: string
  runtime: string
  errorName: string
  errorCode: string
  message: string
  contentVersion: number
  schemaVersion: number
  activeCardCount: number
  settings: {
    pacing: ReaderSettings['pacing']
    fontScale: number
    lineHeight: number
    font: ReaderSettings['font']
    theme: ReaderSettings['theme']
    contrast: ReaderSettings['contrast']
    sound: boolean
    log: boolean
    locale: string
  }
}

const MAX_MESSAGE_LEN = 160
const MAX_LABEL_LEN = 64

function sanitizeLabel(value: string, fallback: string): string {
  const cleaned = value.replace(/[^\w.\-/ ]+/g, ' ').replace(/\s+/g, ' ').trim()
  if (cleaned.length === 0) return fallback
  return cleaned.slice(0, MAX_LABEL_LEN)
}

function sanitizeMessage(raw: string): string {
  const noQuotes = raw
    .replace(/«[^»]*»/g, '[redacted]')
    .replace(/"[^"]*"/g, '[redacted]')
    .replace(/'[^']*'/g, '[redacted]')
  const noCyrillic = noQuotes.replace(/[\u0400-\u04FF]{3,}(?:[\s,.;:!?—–-]+[\u0400-\u04FF]+)*/g, '[redacted]')
  const compact = noCyrillic.replace(/[\r\n\t]+/g, ' ').replace(/\s+/g, ' ').trim()
  if (compact.length === 0) return 'unexpected error'
  return compact.slice(0, MAX_MESSAGE_LEN)
}

export function buildSafeErrorReport(error: unknown, meta: SafeErrorReportMeta): SafeErrorReport {
  const errorName = error instanceof Error ? sanitizeLabel(error.name, 'Error') : 'Error'
  const rawMessage = error instanceof Error ? error.message : typeof error === 'string' ? error : 'unexpected error'
  const errorCode = sanitizeLabel(meta.code ?? 'runtime-error', 'runtime-error')
  const runtime = sanitizeLabel(meta.runtime, 'unknown')
  const appVersion = sanitizeLabel(meta.appVersion, '0.0.0')
  const contentVersion = Number.isInteger(meta.contentVersion) && meta.contentVersion >= 0 ? meta.contentVersion : 0
  const schemaVersion =
    meta.schemaVersion !== undefined && Number.isInteger(meta.schemaVersion) && meta.schemaVersion >= 1
      ? meta.schemaVersion
      : SAVE_SCHEMA_VERSION
  const activeCardCount = Number.isInteger(meta.activeCardCount) && meta.activeCardCount >= 0 ? meta.activeCardCount : 0

  return {
    format: 1,
    appVersion,
    runtime,
    errorName,
    errorCode,
    message: sanitizeMessage(rawMessage),
    contentVersion,
    schemaVersion,
    activeCardCount,
    settings: {
      pacing: meta.settings.pacing,
      fontScale: meta.settings.fontScale,
      lineHeight: meta.settings.lineHeight,
      font: meta.settings.font,
      theme: meta.settings.theme,
      contrast: meta.settings.contrast,
      sound: meta.settings.sound,
      log: meta.settings.log,
      locale: sanitizeLabel(meta.settings.locale, 'und'),
    },
  }
}

export function formatSafeErrorReport(report: SafeErrorReport): string {
  return `${JSON.stringify(report, null, 2)}\n`
}

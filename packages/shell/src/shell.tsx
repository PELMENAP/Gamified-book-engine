import { render } from 'preact'
import { useEffect, useRef } from 'preact/hooks'
import type { Locale, ReaderSettings } from '@gbe/format'
import { CardPicker } from './card-picker.tsx'
import { ErrorDialog } from './error-dialog.tsx'
import { buildSafeErrorReport } from './error-report.ts'
import { SettingsPanel } from './settings-panel.tsx'
import type { ShellState } from './state.ts'

export interface ShellProps {
  state: ShellState
  bookTitle: string
  disclosureText: string
  privacyText: string
  hasPosition: boolean
  appVersion: string
  runtimeLabel: string
  contentVersion: number
  locales: readonly Locale[]
  previews?: Readonly<Record<string, string>> | undefined
  onMountReader(host: HTMLElement): void
  onUnmountReader(): void
  onSettingsChange(next: ReaderSettings): void
  onSimplifyVoicesChange?: ((next: boolean) => void) | undefined
  onScreenReaderModeChange?: ((next: boolean) => void) | undefined
  onClearLog(): void
  onExportSave(): void
  onImportSave(file: File): void
  onCopyErrorReport(payload: string): void
}

export function Shell({
  state,
  bookTitle,
  disclosureText,
  privacyText,
  hasPosition,
  appVersion,
  runtimeLabel,
  contentVersion,
  locales,
  previews,
  onMountReader,
  onUnmountReader,
  onSettingsChange,
  onSimplifyVoicesChange,
  onScreenReaderModeChange,
  onClearLog,
  onExportSave,
  onImportSave,
  onCopyErrorReport,
}: ShellProps) {
  const screen = state.screen.value
  const errorOpen = state.errorDialogOpen.value
  const readerHostRef = useRef<HTMLElement | null>(null)

  useEffect(() => {
    if (screen !== 'reader') {
      onUnmountReader()
      return
    }
    const host = readerHostRef.current
    if (host !== null) onMountReader(host)
    return () => {
      onUnmountReader()
    }
  }, [screen])

  const report =
    errorOpen && state.lastError.value !== null
      ? buildSafeErrorReport(state.lastError.value.error, {
          appVersion,
          runtime: runtimeLabel,
          contentVersion,
          activeCardCount: state.selectedCards.value.length,
          settings: state.settings.value,
          code: state.lastError.value.code,
        })
      : null

  return (
    <div class="gbe-shell">
      {screen === 'disclosure' ? (
        <section class="gbe-card" aria-labelledby="gbe-book-title">
          <h1 id="gbe-book-title" class="gbe-title">
            {bookTitle}
          </h1>
          <p>{disclosureText}</p>
          <p class="gbe-note">{privacyText}</p>
          <div class="gbe-live" role="status" aria-live="polite">
            {state.notice.value}
          </div>
          <div class="gbe-toolbar">
            <button type="button" class="gbe-button gbe-button-primary" onClick={() => state.openReader()}>
              {hasPosition ? 'Продолжить' : 'Читать'}
            </button>
            <button type="button" class="gbe-button" onClick={() => state.openCards()}>
              Карты ({state.selectedCards.value.length}/4)
            </button>
            <button type="button" class="gbe-button" onClick={() => state.openSettings()}>
              Настройки
            </button>
          </div>
        </section>
      ) : null}

      {screen === 'cards' ? (
        <CardPicker
          state={state}
          previews={previews}
          onBack={() => state.openDisclosure()}
          onContinue={() => state.openReader()}
        />
      ) : null}

      {screen === 'settings' ? (
        <SettingsPanel
          state={state}
          locales={locales}
          onSettingsChange={onSettingsChange}
          onSimplifyVoicesChange={onSimplifyVoicesChange}
          onScreenReaderModeChange={onScreenReaderModeChange}
          onClearLog={onClearLog}
          onExportSave={onExportSave}
          onImportSave={onImportSave}
          onOpenErrorReport={() => state.openErrorReport()}
          onClose={() => state.closeSettings()}
        />
      ) : null}

      {screen === 'reader' ? (
        <div class="gbe-reader-view">
          <h1 class="gbe-sr-only">{bookTitle}</h1>
          <nav class="gbe-toolbar" aria-label="Управление чтением">
            <button type="button" class="gbe-button" onClick={() => state.openDisclosure()}>
              К началу
            </button>
            <button type="button" class="gbe-button" onClick={() => state.openCards()}>
              Карты
            </button>
            <button type="button" class="gbe-button" onClick={() => state.openSettings()}>
              Настройки
            </button>
          </nav>
          <div class="gbe-live" role="status" aria-live="polite">
            {state.notice.value}
          </div>
          <article ref={readerHostRef} class="gbe-reader" tabIndex={-1} aria-label="Текст главы" />
        </div>
      ) : null}

      {report !== null ? (
        <ErrorDialog
          report={report}
          onCopy={onCopyErrorReport}
          onClose={() => state.closeErrorReport()}
        />
      ) : null}
    </div>
  )
}

export function renderShell(container: HTMLElement, props: ShellProps): void {
  render(<Shell {...props} />, container)
}

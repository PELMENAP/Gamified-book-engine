import { render } from 'preact'
import { useEffect, useLayoutEffect, useRef } from 'preact/hooks'
import type { Locale, ReaderSettings } from '@gbe/format'
import { CardPicker } from './card-picker.tsx'
import { ErrorDialog } from './error-dialog.tsx'
import { buildSafeErrorReport } from './error-report.ts'
import { Ornament } from './ornament.tsx'
import { SettingsPanel } from './settings-panel.tsx'
import type { ShellScreen, ShellState } from './state.ts'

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
  onDeferExport?: () => void
  onImportSave(file: File): void
  onCopyErrorReport(payload: string): void
  exit?: { label: string; run: () => void }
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
  onDeferExport,
  onImportSave,
  onCopyErrorReport,
  exit,
}: ShellProps) {
  const screen = state.screen.value
  const errorOpen = state.errorDialogOpen.value
  const pending = state.saveImport.value
  const page = screen === 'settings' && pending ? 'restore' : screen
  const reminder = screen === 'disclosure' && state.exportReminder.value && Boolean(onDeferExport)
  const shellRef = useRef<HTMLDivElement>(null)
  const readerHostRef = useRef<HTMLElement | null>(null)
  const previous = useRef<ShellScreen | 'restore' | null>(null)
  const hadReminder = useRef(false)

  useLayoutEffect(() => {
    const root = shellRef.current
    if (!root || errorOpen) return
    const from = previous.current
    const dismissed = hadReminder.current && !reminder
    previous.current = page
    hadReminder.current = reminder
    if (page === from) {
      if (page === 'disclosure' && dismissed && root.ownerDocument.activeElement === root.ownerDocument.body) {
        root.querySelector<HTMLButtonElement>('#gbe-read')?.focus()
      }
      if (page === 'restore' && pending?.busy) root.querySelector<HTMLElement>('#gbe-restore-heading')?.focus()
      return
    }
    if (page === 'reader') {
      readerHostRef.current?.focus({ preventScroll: true })
      return
    }
    const target = page === 'settings' && from === 'restore'
      ? '#gbe-import-save'
      : page === 'disclosure' && from === 'cards'
        ? state.newPart.value ? '#gbe-read' : '#gbe-open-cards'
        : page === 'disclosure' && from === 'settings'
          ? '#gbe-open-settings'
          : 'h1'
    root.querySelector<HTMLElement>(target)?.focus()
  }, [page, pending?.busy, reminder, errorOpen])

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
    <div
      class="gbe-shell"
      ref={shellRef}
      onKeyDown={event => {
        if (errorOpen || event.key !== 'Escape' || event.defaultPrevented || event.isComposing || event.repeat) return
        if (event.target instanceof HTMLSelectElement || event.target instanceof HTMLInputElement) return
        if (page !== 'settings' && page !== 'restore' && page !== 'cards') return
        event.preventDefault()
        event.stopPropagation()
        if (page === 'cards') state.openDisclosure()
        else if (!pending) state.closeSettings()
        else if (!pending.busy) pending.cancel()
      }}
    >
      {screen === 'disclosure' ? (
        <section class="gbe-card gbe-title-page" aria-labelledby="gbe-book-title">
          <Ornament seed={bookTitle} className="gbe-ornament gbe-title-stamp" />
          <h1 id="gbe-book-title" class="gbe-title" tabIndex={-1}>
            {bookTitle}
          </h1>
          <p class="gbe-lead">{disclosureText}</p>
          <p class="gbe-note">{privacyText}</p>
          {state.offlineStatus.value ? (
            <p class="gbe-note" role="status">{state.offlineStatus.value}</p>
          ) : null}
          {state.exportReminder.value && onDeferExport ? (
            <section class="gbe-preview" aria-labelledby="gbe-backup-heading">
              <h2 class="gbe-subtitle" id="gbe-backup-heading">Копия прогресса</h2>
              <p>Если браузер очистит данные сайта, файл поможет вернуться к месту чтения. Храните его у себя. В нём есть настройки и сохранённые записи журнала.</p>
              <div class="gbe-toolbar">
                <button type="button" class="gbe-button" onClick={onExportSave}>Скачать копию</button>
                <button type="button" class="gbe-button" onClick={onDeferExport}>Напомнить через неделю</button>
              </div>
            </section>
          ) : null}
          <div class="gbe-live" role="status" aria-live="polite">
            {state.notice.value}
          </div>
          <div class="gbe-toolbar">
            <button id="gbe-read" type="button" class="gbe-button gbe-button-primary" onClick={() => state.openReader()}>
              {hasPosition ? 'Продолжить' : 'Читать'}
            </button>
            {state.newPart.value ? null : (
              <button id="gbe-open-cards" type="button" class="gbe-button" onClick={() => state.openCards()}>
                Карты
              </button>
            )}
            <button id="gbe-open-settings" type="button" class="gbe-button gbe-button-quiet" onClick={() => state.openSettings()}>
              Настройки
            </button>
            {exit ? (
              <button type="button" class="gbe-button gbe-button-quiet" onClick={exit.run}>{exit.label}</button>
            ) : null}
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
          onOpenErrorReport={() => {
            state.setNotice('')
            state.openErrorReport()
          }}
          onClose={() => state.closeSettings()}
        />
      ) : null}

      {screen === 'reader' ? (
        <div class="gbe-reader-view">
          <h1 class="gbe-sr-only">{bookTitle}</h1>
          <nav class="gbe-toolbar gbe-reader-bar" aria-label="Управление чтением">
            <button type="button" class="gbe-button gbe-button-quiet" onClick={() => state.openDisclosure()}>
              К началу
            </button>
            <button type="button" class="gbe-button gbe-button-quiet" onClick={() => state.openCards()}>
              Карты
            </button>
            <button type="button" class="gbe-button gbe-button-quiet" onClick={() => state.openSettings()}>
              Настройки
            </button>
            {exit ? (
              <button type="button" class="gbe-button gbe-button-quiet" onClick={exit.run}>{exit.label}</button>
            ) : null}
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
          feedback={state.notice.value}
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

export function unmountShell(container: HTMLElement): void {
  render(null, container)
}

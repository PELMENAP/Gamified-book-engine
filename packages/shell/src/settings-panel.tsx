import type { Locale, ReaderSettings } from '@gbe/format'
import { useLayoutEffect, useRef } from 'preact/hooks'
import type { ShellState } from './state.ts'

export interface SettingsPanelProps {
  state: ShellState
  locales: readonly Locale[]
  onSettingsChange(next: ReaderSettings): void
  onSimplifyVoicesChange?: ((next: boolean) => void) | undefined
  onScreenReaderModeChange?: ((next: boolean) => void) | undefined
  onClearLog(): void
  onExportSave(): void
  onImportSave(file: File): void
  onOpenErrorReport(): void
  onClose(): void
}

const FONT_SCALES: readonly number[] = [0.9, 1, 1.15, 1.3, 1.5]
const LINE_HEIGHTS: readonly number[] = [1.4, 1.65, 1.9, 2.1]

export function SettingsPanel({
  state,
  locales,
  onSettingsChange,
  onSimplifyVoicesChange,
  onScreenReaderModeChange,
  onClearLog,
  onExportSave,
  onImportSave,
  onOpenErrorReport,
  onClose,
}: SettingsPanelProps) {
  const settings = state.settings.value
  const pending = state.saveImport.value
  const replacement = useRef<string | null>(null)
  const swapPanel = useRef<HTMLElement>(null)
  const selection = state.selectedCards.value
  useLayoutEffect(() => {
    const target = replacement.current
    if (!target) return
    replacement.current = null
    const panel = swapPanel.current
    if (!panel) return
    const select = panel.ownerDocument.getElementById('gbe-swap-' + target)
    if (select && panel.contains(select)) select.focus({ preventScroll: true })
  }, [selection])
  if (pending) {
    return (
      <section class="gbe-card" aria-labelledby="gbe-restore-heading">
        <h1 class="gbe-title" id="gbe-restore-heading" tabIndex={-1}>Заменить прогресс на этом устройстве?</h1>
        <p>Из файла будут загружены настройки, журнал и выбор карт. Текущий прогресс можно сначала сохранить отдельно.</p>
        <p>Прохождение № {pending.run}. Выделений в файле — {pending.highlights}. {pending.hasPosition ? 'Место чтения сохранено.' : 'Чтение начнётся с начала.'}</p>
        <div class="gbe-live" role="status">{pending.busy ? 'Сохранение…' : state.notice.value}</div>
        <div class="gbe-toolbar">
          <button type="button" class="gbe-button" disabled={pending.busy} onClick={pending.cancel}>Отмена</button>
          <button type="button" class="gbe-button" disabled={pending.busy} onClick={onExportSave}>Сохранить текущий прогресс</button>
          <button type="button" class="gbe-button" disabled={pending.busy} onClick={pending.apply}>Заменить прогресс</button>
        </div>
      </section>
    )
  }
  const senseSwap = state.senseSwapCandidates()

  const apply = (patch: Partial<ReaderSettings>): void => {
    state.updateSettings(patch)
    onSettingsChange(state.settings.value)
  }

  return (
    <section class="gbe-card" aria-labelledby="gbe-settings-heading">
      <div class="gbe-row-between">
        <h1 id="gbe-settings-heading" class="gbe-title" tabIndex={-1}>
          Настройки
        </h1>
        <button type="button" class="gbe-button" onClick={onClose}>
          Закрыть
        </button>
      </div>
      <p class="gbe-note">Настройки доступности всегда бесплатны и не зависят от выбранных карт.</p>
      <div class="gbe-live" role="status" aria-live="polite">
        {state.notice.value}
      </div>

      <div class="gbe-settings-grid">
        <div class="gbe-field">
          <label htmlFor="gbe-layout" class="gbe-label">
            Текст на экране
          </label>
          <select
            id="gbe-layout"
            class="gbe-select"
            value={settings.layout}
            disabled={state.screenReaderMode.value}
            onChange={(event) => {
              const value = event.currentTarget.value
              if (value === 'pages' || value === 'scroll') apply({ layout: value })
            }}
          >
            <option value="pages">По страницам</option>
            <option value="scroll">Одной лентой</option>
          </select>
        </div>

        <div class="gbe-field">
          <label htmlFor="gbe-pacing" class="gbe-label">
            Режим темпа
          </label>
          <select
            id="gbe-pacing"
            class="gbe-select"
            value={settings.pacing}
            onChange={(event) => {
              const value = event.currentTarget.value
              if (value === 'authored' || value === 'flow' || value === 'para') apply({ pacing: value })
            }}
          >
            <option value="authored">Авторский темп</option>
            <option value="flow">Без пауз</option>
            <option value="para">Всегда по абзацам</option>
          </select>
        </div>

        <div class="gbe-field">
          <label htmlFor="gbe-font-scale" class="gbe-label">
            Размер шрифта
          </label>
          <select
            id="gbe-font-scale"
            class="gbe-select"
            value={String(settings.fontScale)}
            onChange={(event) => {
              const parsed = Number(event.currentTarget.value)
              if (Number.isFinite(parsed)) apply({ fontScale: parsed })
            }}
          >
            {FONT_SCALES.map((scale) => (
              <option key={scale} value={String(scale)}>
                {Math.round(scale * 100)}%
              </option>
            ))}
          </select>
        </div>

        <div class="gbe-field">
          <label htmlFor="gbe-line-height" class="gbe-label">
            Межстрочный интервал
          </label>
          <select
            id="gbe-line-height"
            class="gbe-select"
            value={String(settings.lineHeight)}
            onChange={(event) => {
              const parsed = Number(event.currentTarget.value)
              if (Number.isFinite(parsed)) apply({ lineHeight: parsed })
            }}
          >
            {LINE_HEIGHTS.map((lh) => (
              <option key={lh} value={String(lh)}>
                {lh}
              </option>
            ))}
          </select>
        </div>

        <div class="gbe-field">
          <label htmlFor="gbe-font" class="gbe-label">
            Шрифт
          </label>
          <select
            id="gbe-font"
            class="gbe-select"
            value={settings.font}
            onChange={(event) => {
              const value = event.currentTarget.value
              if (value === 'default' || value === 'simple') apply({ font: value })
            }}
          >
            <option value="default">Обычный (с засечками)</option>
            <option value="simple">Упрощённый (без засечек)</option>
          </select>
        </div>

        <div class="gbe-field">
          <label htmlFor="gbe-theme" class="gbe-label">
            Тема
          </label>
          <select
            id="gbe-theme"
            class="gbe-select"
            value={settings.theme}
            onChange={(event) => {
              const value = event.currentTarget.value
              if (value === 'system' || value === 'light' || value === 'dark' || value === 'sepia') {
                apply({ theme: value })
              }
            }}
          >
            <option value="system">Системная</option>
            <option value="light">Светлая</option>
            <option value="dark">Тёмная</option>
            <option value="sepia">Сепия</option>
          </select>
        </div>

        <div class="gbe-field">
          <label htmlFor="gbe-contrast" class="gbe-label">
            Контраст
          </label>
          <select
            id="gbe-contrast"
            class="gbe-select"
            value={settings.contrast}
            onChange={(event) => {
              const value = event.currentTarget.value
              if (value === 'normal' || value === 'high') apply({ contrast: value })
            }}
          >
            <option value="normal">Обычный</option>
            <option value="high">Высокий</option>
          </select>
        </div>

        {locales.length > 1 ? (
          <div class="gbe-field">
            <label htmlFor="gbe-locale" class="gbe-label">
              Язык
            </label>
            <select
              id="gbe-locale"
              class="gbe-select"
              value={settings.locale}
              onChange={(event) => apply({ locale: event.currentTarget.value })}
            >
              {locales.map((loc) => (
                <option key={loc} value={loc}>
                  {loc}
                </option>
              ))}
            </select>
          </div>
        ) : null}
      </div>

      <div class="gbe-toolbar">
        <button
          type="button"
          class="gbe-button"
          aria-pressed={settings.sound}
          onClick={() => apply({ sound: !settings.sound })}
        >
          Звук: {settings.sound ? 'вкл' : 'выкл'}
        </button>
        <button
          type="button"
          class="gbe-button"
          aria-pressed={settings.log}
          onClick={() => apply({ log: !settings.log })}
        >
          Журнал: {settings.log ? 'вкл' : 'выкл'}
        </button>
        <button
          type="button"
          class="gbe-button"
          aria-pressed={state.simplifyVoices.value}
          onClick={() => {
            const next = !state.simplifyVoices.value
            state.setSimplifyVoices(next)
            onSimplifyVoicesChange?.(next)
          }}
        >
          Упростить голоса: {state.simplifyVoices.value ? 'вкл' : 'выкл'}
        </button>
        <button
          type="button"
          class="gbe-button"
          aria-pressed={state.screenReaderMode.value}
          onClick={() => {
            const next = !state.screenReaderMode.value
            state.setScreenReaderMode(next)
            onScreenReaderModeChange?.(next)
          }}
        >
          Режим скринридера: {state.screenReaderMode.value ? 'вкл' : 'выкл'}
        </button>
        <button type="button" class="gbe-button" onClick={onClearLog}>
          Отключить и очистить журнал
        </button>
      </div>

      {senseSwap.selected.length > 0 && senseSwap.alternatives.length > 0 ? (
        <section ref={swapPanel} class="gbe-preview" aria-labelledby="gbe-sense-swap-heading">
          <h2 id="gbe-sense-swap-heading" class="gbe-subtitle">
            Замена карты чувств
          </h2>
          {senseSwap.selected.map((current) => (
            <div key={current.id} class="gbe-field">
              <label htmlFor={`gbe-swap-${current.id}`} class="gbe-label">
                Заменить «{state.cardTitle(current)}» на
              </label>
              <select
                id={`gbe-swap-${current.id}`}
                class="gbe-select"
                value=""
                onChange={(event) => {
                  const target = event.currentTarget.value
                  if (target.length > 0 && state.swapSense(current.id, target)) replacement.current = target
                  event.currentTarget.value = ''
                }}
              >
                <option value="">Выберите карту чувств</option>
                {senseSwap.alternatives.map((alt) => (
                  <option key={alt.id} value={alt.id}>
                    {state.cardTitle(alt)}
                  </option>
                ))}
              </select>
            </div>
          ))}
        </section>
      ) : null}

      <div class="gbe-toolbar">
        <button type="button" class="gbe-button" onClick={onExportSave}>
          Экспорт сейва
        </button>
        <label htmlFor="gbe-import-save" class="gbe-button gbe-file-label">
          Импорт сейва
          <input
            id="gbe-import-save"
            type="file"
            accept="application/json,.json"
            class="gbe-sr-only"
            onChange={(event) => {
              const file = event.currentTarget.files?.[0]
              if (file !== undefined) onImportSave(file)
              event.currentTarget.value = ''
            }}
          />
        </label>
        <button
          type="button"
          class="gbe-button"
          aria-haspopup="dialog"
          onClick={event => {
            event.currentTarget.focus({ preventScroll: true })
            onOpenErrorReport()
          }}
        >
          Сообщить об ошибке
        </button>
      </div>
    </section>
  )
}

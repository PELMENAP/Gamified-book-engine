import { useLayoutEffect, useRef } from 'preact/hooks'
import { formatSafeErrorReport } from './error-report.ts'
import type { SafeErrorReport } from './error-report.ts'

export interface ErrorDialogProps {
  report: SafeErrorReport
  feedback?: string
  onCopy(text: string): void
  onClose(): void
}

export function ErrorDialog({ report, feedback, onCopy, onClose }: ErrorDialogProps) {
  const payload = formatSafeErrorReport(report)
  const ref = useRef<HTMLDialogElement>(null)

  useLayoutEffect(() => {
    const dialog = ref.current
    if (!dialog?.isConnected) return
    const doc = dialog.ownerDocument
    const previous = doc.activeElement
    const heading = dialog.querySelector<HTMLElement>('h2')
    if (typeof dialog.showModal === 'function') dialog.showModal()
    else dialog.setAttribute('open', '')
    heading?.focus()
    const keepFocus = (event: FocusEvent) => {
      if (event.target instanceof Node && !dialog.contains(event.target) && dialog.isConnected) heading?.focus()
    }
    doc.addEventListener('focusin', keepFocus)
    return () => {
      doc.removeEventListener('focusin', keepFocus)
      if (dialog.open && typeof dialog.close === 'function') dialog.close()
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus()
    }
  }, [])

  return (
    <dialog
      ref={ref}
      class="gbe-card gbe-dialog"
      role="dialog"
      aria-modal="true"
      aria-labelledby="gbe-error-report-title"
      aria-describedby="gbe-error-report-description"
      onCancel={event => {
        event.preventDefault()
        onClose()
      }}
      onKeyDown={event => {
        if (event.isComposing || event.defaultPrevented) return
        if (event.key === 'Escape') {
          event.preventDefault()
          event.stopPropagation()
          onClose()
          return
        }
        if (event.key !== 'Tab' || event.altKey || event.ctrlKey || event.metaKey) return
        const dialog = event.currentTarget
        const nodes = dialog.querySelectorAll<HTMLElement>('[tabindex="0"], button:not(:disabled)')
        const first = nodes[0]
        const last = nodes[nodes.length - 1]
        if (!first || !last) return
        const current = dialog.ownerDocument.activeElement
        if (event.shiftKey && (current === first || current === dialog || current === dialog.querySelector('h2'))) {
          event.preventDefault()
          last.focus()
        } else if (!event.shiftKey && current === last) {
          event.preventDefault()
          first.focus()
        }
      }}
    >
      <h2 id="gbe-error-report-title" class="gbe-subtitle" tabIndex={-1}>
        Отчёт об ошибке
      </h2>
      <p class="gbe-note" id="gbe-error-report-description">
        Отчёт можно скопировать и отправить вручную. Ниже показаны все данные отчёта. Текст книги и журнал чтения в него не входят.
      </p>
      <pre class="gbe-code-block" tabIndex={0} role="region" aria-label="Содержимое отчёта">
        <code>{payload}</code>
      </pre>
      <div class="gbe-live" role="status" aria-live="polite">{feedback}</div>
      <div class="gbe-toolbar">
        <button type="button" class="gbe-button gbe-button-primary" onClick={() => onCopy(payload)}>
          Скопировать отчёт
        </button>
        <button type="button" class="gbe-button" onClick={onClose}>
          Закрыть
        </button>
      </div>
    </dialog>
  )
}

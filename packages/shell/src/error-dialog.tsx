import { formatSafeErrorReport } from './error-report.ts'
import type { SafeErrorReport } from './error-report.ts'

export interface ErrorDialogProps {
  report: SafeErrorReport
  onCopy(text: string): void
  onClose(): void
}

export function ErrorDialog({ report, onCopy, onClose }: ErrorDialogProps) {
  const payload = formatSafeErrorReport(report)
  return (
    <section class="gbe-card gbe-dialog" role="dialog" aria-modal="true" aria-labelledby="gbe-error-report-title">
      <h2 id="gbe-error-report-title" class="gbe-subtitle">
        Отчёт об ошибке
      </h2>
      <p class="gbe-note">
        Отчёт не отправляется автоматически. Ниже показаны все данные, которые будут скопированы: без текста книги и без журнала чтения.
      </p>
      <pre class="gbe-code-block">
        <code>{payload}</code>
      </pre>
      <div class="gbe-toolbar">
        <button type="button" class="gbe-button gbe-button-primary" onClick={() => onCopy(payload)}>
          Скопировать отчёт
        </button>
        <button type="button" class="gbe-button" onClick={onClose}>
          Закрыть
        </button>
      </div>
    </section>
  )
}

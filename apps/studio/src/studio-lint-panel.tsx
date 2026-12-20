import type { StudioLintData } from './studio-decoder.ts'

export interface StudioLintPanelProps {
  lint: StudioLintData
}

export function StudioLintPanel({ lint }: StudioLintPanelProps) {
  return (
    <aside class="studio-panel studio-lint" aria-label="Отчёт линтера">
      <h2 class="studio-subtitle">
        Линтер: {lint.errorsCount} ош. / {lint.warningsCount} пред.
      </h2>
      <p class="studio-meta">
        Матрица: {lint.matrix.variantsChecked} / {lint.matrix.theoreticalVariants} (пропущено{' '}
        {lint.matrix.skippedExcluded}, {lint.matrix.durationMs.toFixed(1)} мс)
      </p>

      <h3 class="studio-subheading">Стоимость карт</h3>
      <table class="studio-table">
        <thead>
          <tr>
            <th>Карта</th>
            <th>+</th>
            <th>−</th>
            <th>Итог</th>
            <th>Покрытие</th>
          </tr>
        </thead>
        <tbody>
          {lint.cardCosts.map((cost) => (
            <tr key={cost.cardId}>
              <td>{cost.cardId}</td>
              <td>{cost.addedWords}</td>
              <td>{cost.removedWords}</td>
              <td>{cost.netWords > 0 ? `+${cost.netWords}` : String(cost.netWords)}</td>
              <td>{cost.covered ? 'да' : 'нет'}</td>
            </tr>
          ))}
        </tbody>
      </table>

      <h3 class="studio-subheading">Диагностика</h3>
      {lint.diagnostics.length === 0 ? (
        <p class="studio-meta">Замечаний нет.</p>
      ) : (
        <ul class="studio-diag-list">
          {lint.diagnostics.map((d, idx) => (
            <li key={idx} class={d.severity === 'error' ? 'studio-diag is-error' : 'studio-diag'}>
              <strong>
                {d.pos.file}:{d.pos.line}:{d.pos.col}
              </strong>{' '}
              [{d.severity}/{d.code}] {d.message}
            </li>
          ))}
        </ul>
      )}
    </aside>
  )
}

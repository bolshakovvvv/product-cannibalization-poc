import { useMemo, useState } from 'react'
import './BudgetPlanner.css'
import { calculateBudgetOptions } from './budgetMath'

export type ScoredClient = {
  clientId: string
  status: 'FOUND' | 'NOT_FOUND'
  probability: number | null
  rank: number | null
  isTop10: boolean
  sendDecision?: 'SEND' | 'DO_NOT_SEND' | null
  segment: string
}

export type ModelDetails = {
  modelVersion: string
  threshold: number
  dataCutoff: string | null
  topFeatures?: { name: string; importance: number }[] | null
}

type Share = 5 | 10 | 20 | 30
const SHARES: Share[] = [5, 10, 20, 30]
const integer = (value: number) => value.toLocaleString('ru-RU', { maximumFractionDigits: 0 })
const decimal = (value: number) => value.toLocaleString('ru-RU', { minimumFractionDigits: 1, maximumFractionDigits: 1 })
const rate = (value: number) => `${(value * 100).toLocaleString('ru-RU', { maximumFractionDigits: 2 })}%`
const rub = (value: number) => `${value.toLocaleString('ru-RU', { maximumFractionDigits: 0 })} ₽`

export default function BudgetPlanner({
  clients,
  modelInfo,
  snapshotFrom,
  snapshotTo,
  share,
  onShareChange,
  onExport,
}: {
  clients: ScoredClient[]
  modelInfo?: ModelDetails | null
  snapshotFrom?: string | null
  snapshotTo?: string | null
  share: Share
  onShareChange: (share: Share) => void
  onExport: (rows: ScoredClient[], share: number) => void
}) {
  const [marginText, setMarginText] = useState('')

  const options = useMemo(() => calculateBudgetOptions(clients, SHARES), [clients])

  const current = options.find((option) => option.percent === share)!
  const hasMargin = marginText.trim() !== ''
  const margin = hasMargin ? Number(marginText) : null
  const validMargin = margin !== null && Number.isFinite(margin) && margin >= 0

  return (
    <section className="panel budget-panel" aria-labelledby="budget-title">
      <div className="budget-heading">
        <div>
          <h2 id="budget-title">Выбор клиентов для рассылки</h2>
          <p>Первые по вероятности покупки</p>
        </div>
        <button className="secondary-button" type="button" disabled={!current.count}
          onClick={() => onExport(current.selected, share)}>Скачать CSV</button>
      </div>
      <div className="budget-controls">
        <div className="budget-percent-picker" role="group" aria-label="Доля аудитории">
          {SHARES.map((value) => (
            <button type="button" key={value} aria-pressed={share === value}
              className={share === value ? 'budget-option is-selected' : 'budget-option'}
              onClick={() => onShareChange(value)}>{value}%</button>
          ))}
        </div>
        <label className="budget-margin-input">
          <span>Маржа с покупки, ₽ <small>(необязательно)</small></span>
          <input type="number" min="0" step="100" placeholder="Например, 1500" value={marginText}
            onChange={(event) => setMarginText(event.target.value)} />
        </label>
      </div>
      <div className="budget-summary">
        <div><span>Выбрано клиентов</span><strong>{integer(current.count)}</strong></div>
        <div><span>Ожидаемые покупки</span><strong>{decimal(current.expected)}</strong></div>
        {validMargin && <div><span>Ожидаемая маржа</span><strong>{rub(current.expected * margin)}</strong></div>}
      </div>
      {hasMargin && !validMargin && <p className="budget-error">Введите маржу не меньше нуля.</p>}
      <div className="budget-details-row">
        <span>Порог отбора: {current.threshold == null ? '—' : rate(current.threshold)}</span>
        <span>{modelInfo ? `По правилу модели «Слать»: ${integer(clients.filter((client) => client.sendDecision === 'SEND').length)}` : ''}</span>
      </div>
      <details className="budget-extra">
        <summary>Сравнить все бюджеты</summary>
        <div className="budget-table-wrap">
          <table className="budget-table">
            <thead><tr><th>Доля</th><th>Клиентов</th><th>Порог</th><th>Ожидаемые покупки</th>{validMargin && <th>Ожидаемая маржа</th>}</tr></thead>
            <tbody>{options.map((option) => (
              <tr key={option.percent} className={share === option.percent ? 'is-selected' : ''}>
                <td>{option.percent}%</td><td>{integer(option.count)}</td>
                <td>{option.threshold == null ? '—' : rate(option.threshold)}</td>
                <td>{decimal(option.expected)}</td>
                {validMargin && <td>{rub(option.expected * margin)}</td>}
              </tr>
            ))}</tbody>
          </table>
        </div>
      </details>
      {modelInfo && <details className="budget-extra">
        <summary>О модели</summary>
        <div className="budget-model-info">
          <span>Версия: {modelInfo.modelVersion}</span>
          <span>Срез клиентов: {snapshotFrom ?? '—'}{snapshotTo && snapshotTo !== snapshotFrom ? ` — ${snapshotTo}` : ''}</span>
          <span>«Слать» от {rate(modelInfo.threshold)}</span>
          {modelInfo.topFeatures?.length ? (
            <span>Важные признаки: {modelInfo.topFeatures.slice(0, 3).map((feature) => feature.name).join(' · ')}</span>
          ) : <span>Важность признаков не загружена</span>}
        </div>
      </details>}
      <p className="budget-footnote">Выбор доли и рекомендация «Слать» — разные правила. Ожидаемые покупки и маржа не равны эффекту рассылки.</p>
    </section>
  )
}

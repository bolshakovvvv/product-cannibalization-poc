import { useEffect, useMemo, useState } from 'react'
import type { FormEvent } from 'react'
import './PortfolioAnalyticsPage.css'

type SourceStatus = 'WITH' | 'WITHOUT' | 'UNKNOWN'
type Assignment = 'ALL' | 'PUSH' | 'CONTROL'
type Source = 'DMS' | 'ACCIDENT'
type Dimension = 'SEGMENT' | 'AGE' | 'TENURE' | 'REGION'

type Group = { status: SourceStatus; clients: number; observed: number; buyers: number; conversion: number | null }
type Overview = {
  clients: number; observed: number; buyers: number; conversion: number | null
  withProduct: number; withoutProduct: number; unknownProduct: number
  differencePp: number | null; groups: Group[]
}
type TrendPoint = { month: string; status: SourceStatus; clients: number; observed: number; buyers: number; conversion: number | null }
type SegmentPoint = { label: string; status: SourceStatus; clients: number; observed: number; buyers: number; conversion: number | null }
type MatrixCell = { dms: boolean | null; accident: boolean | null; clients: number; observed: number; buyers: number; conversion: number | null }
type Alternative = {
  code: string; label: string; exposed: number; exposedObserved: number; exposedBuyers: number
  exposedConversion: number | null; other: number; otherObserved: number
  otherBuyers: number; otherConversion: number | null; differencePp: number | null
}
type ScenarioPoint = { code: string; label: string; clients: number; buyers: number; conversion: number | null }
type AudienceInfo = { audienceId: string; inputClients: number; foundClients: number; missingClients: number }
type Dashboard = {
  audience: AudienceInfo
  source: Source; sourceLabel: string; targetLabel: string; assignment: Assignment
  overview: Overview; trends: TrendPoint[]; segments: SegmentPoint[]; matrix: MatrixCell[]
  alternatives: Alternative[]
  scenarios: { available: boolean; clients: number; values: ScenarioPoint[]; note: string }
  passport: {
    periodStart: string | null; periodEnd: string | null; snapshots: number
    observedOutcomes: number; scenariosLoaded: boolean; unit: string
    source: string; target: string; interpretation: string
  }
  decision: { headline: string; observation: string; nextStep: string; limitation: string }
}
type Episode = {
  clientId: string; asOfAt: string; age: number | null; segment: string | null
  activeDms: boolean | null; activeAccident: boolean | null; activePolicies: number | null
  daysSinceDmsPurchase: number | null; daysSinceDmsPush: number | null
  daysSinceOncoPush: number | null; oncoPushes30d: number | null
  allPushes7d: number | null; previousPushProduct: string | null
  previousDmsPush14d: boolean | null; control: boolean | null
  purchased30d: boolean | null; observationNote: string
}

const sourceNames: Record<Source, string> = { DMS: 'ДМС', ACCIDENT: 'Несчастные случаи' }
const fmtCount = (value: number | null | undefined) => value == null ? '—' : value.toLocaleString('ru-RU')
const fmtRate = (value: number | null | undefined) => value == null ? 'Нет данных' : `${(value * 100).toLocaleString('ru-RU', { maximumFractionDigits: 2 })}%`
const fmtDelta = (value: number | null | undefined) => value == null ? 'Нет данных' : `${value > 0 ? '+' : ''}${value.toLocaleString('ru-RU', { maximumFractionDigits: 2 })} п.п.`
const yn = (value: boolean | null | undefined) => value == null ? 'Неизвестно' : value ? 'Да' : 'Нет'

function TrendChart({ points }: { points: TrendPoint[] }) {
  const months = [...new Set(points.map((point) => point.month))].sort()
  if (!months.length) return <p className="portfolio-empty">Нет данных за выбранный период.</p>

  const W = 720
  const H = 250
  const p = { l: 54, r: 18, t: 15, b: 42 }
  const width = W - p.l - p.r
  const height = H - p.t - p.b
  const values = points.filter((point) => point.conversion != null).map((point) => point.conversion as number)
  const ceiling = Math.max(0.02, Math.ceil(Math.max(0, ...values) * 100 / 2) * 0.02)
  const x = (index: number) => p.l + (months.length <= 1 ? width / 2 : width * index / (months.length - 1))
  const y = (value: number) => p.t + height * (1 - value / ceiling)
  const series = ([
    ['WITH', '#2563eb'],
    ['WITHOUT', '#16a085'],
  ] as const).map(([status, color]) => ({
    status,
    color,
    values: months.map((month) => points.find((pt) => pt.month === month && pt.status === status)),
  }))
  return (
    <div className="portfolio-chart-wrap">
      <svg className="portfolio-chart" role="img" aria-label="Динамика наблюдаемой конверсии по месяцам" viewBox={`0 0 ${W} ${H}`}>
        {[0, 0.25, 0.5, 0.75, 1].map((fraction) => (
          <g key={fraction}>
            <line x1={p.l} y1={y(ceiling * fraction)} x2={W - p.r} y2={y(ceiling * fraction)} stroke="#e7edf5" />
            <text x={p.l - 10} y={y(ceiling * fraction) + 4} textAnchor="end" fontSize="12" fill="#64748b">{Math.round(ceiling * fraction * 100)}%</text>
          </g>
        ))}
        {months.map((month, i) => <text key={month} x={x(i)} y={H - 12} textAnchor="middle" fontSize="12" fill="#64748b">{month.slice(5)}.{month.slice(2, 4)}</text>)}
        {series.map((item) => {
          const runs: { x: number; y: number; month: string; point: TrendPoint }[][] = []
          for (let i = 0; i < item.values.length; i++) {
            const point = item.values[i]
            if (point?.conversion == null) continue
            const run = runs.at(-1)
            if (i > 0 && item.values[i - 1]?.conversion != null && run) run.push({ x: x(i), y: y(point.conversion), month: months[i], point })
            else runs.push([{ x: x(i), y: y(point.conversion), month: months[i], point }])
          }
          return <g key={item.status}>
            {runs.map((run, i) => <polyline key={i} points={run.map((v) => `${v.x},${v.y}`).join(' ')} fill="none" stroke={item.color} strokeWidth="3" strokeLinejoin="round" strokeLinecap="round" />)}
            {runs.flat().map((point) => <circle key={point.month} cx={point.x} cy={point.y} r="4" fill={item.color} stroke="white" strokeWidth="1.5"><title>{point.month} · {item.status === 'WITH' ? 'С продуктом' : 'Без продукта'} · {fmtRate(point.point.conversion)} · {fmtCount(point.point.observed)} наблюдений</title></circle>)}
          </g>
        })}
      </svg>
      <div className="portfolio-legend"><span><i className="portfolio-dot is-blue"/>С продуктом A</span><span><i className="portfolio-dot is-green"/>Без продукта A</span></div>
    </div>
  )
}

function escapeCell(value: string) {
  const safe = /^[=+@\-\t\r]/.test(value) ? `'${value}` : value
  return `"${safe.replaceAll('"', '""')}"`
}

function downloadSummary(data: Dashboard) {
  const entries = [
    ['Показатель', 'Значение'],
    ['Аудитория', data.audience.audienceId],
    ['ID в CSV', String(data.audience.inputClients)],
    ['Найдено в базе', String(data.audience.foundClients)],
    ['Не найдено', String(data.audience.missingClients)],
    ['Продукт A', data.sourceLabel],
    ['Целевой продукт', data.targetLabel],
    ['Клиентов', String(data.overview.clients)],
    ['С продуктом A', String(data.overview.withProduct)],
    ['Без продукта A', String(data.overview.withoutProduct)],
    ['Наблюдаемые покупки Y_30d', String(data.overview.buyers)],
    ['Общая наблюдаемая конверсия', data.overview.conversion == null ? '' : String(data.overview.conversion)],
    ['Разница конверсий, п.п.', data.overview.differencePp == null ? '' : String(data.overview.differencePp)],
    ['Первый срез', data.passport.periodStart ?? ''],
    ['Последний срез', data.passport.periodEnd ?? ''],
    ['Комментарий', data.decision.limitation],
  ]
  const content = `\ufeff${entries.map((row) => row.map(escapeCell).join(';')).join('\r\n')}`
  const blob = new Blob([content], { type: 'text/csv;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = `portfolio-${data.source.toLowerCase()}-onco.csv`
  link.click()
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}

export default function PortfolioAnalyticsPage({
  onOpenClient,
  preferredAudience,
}: {
  onOpenClient: (id: string) => void
  preferredAudience: { audienceId: string; filename: string } | null
}) {
  const [audiences, setAudiences] = useState<AudienceInfo[]>([])
  const [selectedAudienceId, setSelectedAudienceId] = useState(preferredAudience?.audienceId ?? '')
  const [audiencesLoading, setAudiencesLoading] = useState(true)
  const [audiencesError, setAudiencesError] = useState('')
  const [source, setSource] = useState<Source>('DMS')
  const [assignment, setAssignment] = useState<Assignment>('ALL')
  const [dimension, setDimension] = useState<Dimension>('SEGMENT')
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [segment, setSegment] = useState('')
  const [refresh, setRefresh] = useState(0)
  const [data, setData] = useState<Dashboard | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [episodeId, setEpisodeId] = useState('')
  const [episode, setEpisode] = useState<Episode | null>(null)
  const [episodeError, setEpisodeError] = useState('')
  const [episodeLoading, setEpisodeLoading] = useState(false)

  useEffect(() => {
    if (preferredAudience?.audienceId) setSelectedAudienceId(preferredAudience.audienceId)
  }, [preferredAudience?.audienceId])

  useEffect(() => {
    const controller = new AbortController()
    fetch('/api/analytics/portfolio/audiences', { signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error(`Не удалось получить аудитории (HTTP ${response.status})`)
        return response.json() as Promise<AudienceInfo[]>
      })
      .then((items) => {
        if (controller.signal.aborted) return
        setAudiences(items)
        if (items.length === 1) setSelectedAudienceId((current) => current || items[0].audienceId)
      })
      .catch((cause) => {
        if (!controller.signal.aborted) setAudiencesError(cause instanceof Error ? cause.message : 'Не удалось получить список аудиторий')
      })
      .finally(() => { if (!controller.signal.aborted) setAudiencesLoading(false) })
    return () => controller.abort()
  }, [])

  const availableAudiences = useMemo(() => {
    if (preferredAudience && !audiences.some((item) => item.audienceId === preferredAudience.audienceId)) {
      return [{ audienceId: preferredAudience.audienceId, inputClients: 0, foundClients: 0, missingClients: 0 }, ...audiences]
    }
    return audiences
  }, [audiences, preferredAudience])

  useEffect(() => {
    setData(null)
    setEpisode(null)
    setEpisodeError('')
    if (!selectedAudienceId) {
      setLoading(false)
      setError('')
      return
    }
    const controller = new AbortController()
    const params = new URLSearchParams({ source, assignment, dimension, audienceId: selectedAudienceId })
    if (from) params.set('from', from)
    if (to) params.set('to', to)
    if (segment.trim()) params.set('segment', segment.trim())
    setLoading(true)
    setError('')
    fetch(`/api/analytics/portfolio/dashboard?${params}`, { signal: controller.signal, headers: { Accept: 'application/json' } })
      .then(async (response) => {
        if (!response.ok) {
          const message = await response.text()
          throw new Error(`Ошибка API ${response.status}${message ? ': ' + message.slice(0, 120) : ''}`)
        }
        return response.json() as Promise<Dashboard>
      })
      .then((result) => { if (!controller.signal.aborted) setData(result) })
      .catch((cause) => { if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : 'Не удалось получить аналитику') })
      .finally(() => { if (!controller.signal.aborted) setLoading(false) })
    return () => controller.abort()
  }, [selectedAudienceId, source, assignment, dimension, from, to, segment, refresh])

  const segments = useMemo(() => {
    const map = new Map<string, { with?: SegmentPoint; without?: SegmentPoint; unknown?: SegmentPoint; total: number }>()
    for (const point of data?.segments ?? []) {
      const existing = map.get(point.label) ?? { total: 0 }
      if (point.status === 'WITH') existing.with = point
      else if (point.status === 'WITHOUT') existing.without = point
      else existing.unknown = point
      existing.total += point.clients
      map.set(point.label, existing)
    }
    return [...map.entries()].map(([label, row]) => ({ label, ...row })).sort((a, b) => b.total - a.total).slice(0, 15)
  }, [data?.segments])

  const signals = segments.filter((r) => (r.with?.observed ?? 0) >= 30 && (r.without?.observed ?? 0) >= 30
    && r.with?.conversion != null && r.without?.conversion != null && r.with.conversion < r.without.conversion).length

  async function findEpisode(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!episodeId.trim() || !selectedAudienceId) return
    setEpisode(null)
    setEpisodeError('')
    setEpisodeLoading(true)
    try {
      const response = await fetch(`/api/analytics/portfolio/clients/${encodeURIComponent(episodeId.trim())}/episode?audienceId=${encodeURIComponent(selectedAudienceId)}`)
      if (response.status === 404) throw new Error('Клиент не входит в выбранную аудиторию или отсутствует в базе')
      if (!response.ok) throw new Error(`Ошибка HTTP ${response.status}`)
      setEpisode(await response.json() as Episode)
    } catch (cause) {
      setEpisodeError(cause instanceof Error ? cause.message : 'Не удалось получить данные')
    } finally {
      setEpisodeLoading(false)
    }
  }

  const groupWith = data?.overview.groups.find((group) => group.status === 'WITH')
  const groupWithout = data?.overview.groups.find((group) => group.status === 'WITHOUT')

  return <section className="portfolio-dashboard" aria-label="Продуктовая аналитика">
    <div className="portfolio-audience-selector">
      <div className="portfolio-field portfolio-audience-field">
        <label htmlFor="portfolio-audience">Загруженная аудитория</label>
        <select id="portfolio-audience" value={selectedAudienceId} onChange={(event) => setSelectedAudienceId(event.target.value)}>
          <option value="">Выберите аудиторию</option>
          {availableAudiences.map((item) => <option key={item.audienceId} value={item.audienceId}>
            {preferredAudience?.audienceId === item.audienceId ? preferredAudience.filename + ' · ' : ''}
            {item.audienceId.slice(0, 8)} · {fmtCount(item.inputClients)} ID
          </option>)}
        </select>
      </div>
      <p>Показатели рассчитываются только по ID выбранной аудитории, а не по всей базе.</p>
      {audiencesLoading && <small>Загружаем список аудиторий…</small>}
      {audiencesError && <p className="portfolio-error" role="alert">{audiencesError}</p>}
    </div>
    {!selectedAudienceId ? <div className="portfolio-empty portfolio-select-placeholder">Сначала загрузите CSV во вкладке «Аудитории» или выберите аудиторию из списка выше.</div> : <>
    <div className="portfolio-toolbar">
      <div className="portfolio-field">
        <label htmlFor="portfolio-source">Продукт A</label>
        <select id="portfolio-source" value={source} onChange={(event) => setSource(event.target.value as Source)}>
          <option value="DMS">ДМС</option>
          <option value="ACCIDENT">Страхование от НС</option>
        </select>
      </div>
      <div className="portfolio-field">
        <label htmlFor="portfolio-target">Продукт Б</label>
        <select id="portfolio-target" value="ONCO" disabled><option value="ONCO">Онкострахование</option></select>
      </div>
      <div className="portfolio-field">
        <label htmlFor="portfolio-assignment">Назначение</label>
        <select id="portfolio-assignment" value={assignment} onChange={(event) => setAssignment(event.target.value as Assignment)}>
          <option value="ALL">Все в аудитории</option><option value="PUSH">Назначен пуш</option><option value="CONTROL">Контроль</option>
        </select>
      </div>
      <div className="portfolio-field portfolio-segment-field"><label htmlFor="portfolio-segment">Сегмент (точное название)</label><input id="portfolio-segment" type="text" placeholder="Все сегменты" value={segment} maxLength={100} onChange={(event) => setSegment(event.target.value)} /></div>
      <div className="portfolio-field portfolio-date"><label htmlFor="portfolio-from">С</label><input id="portfolio-from" type="date" value={from} max={to || undefined} onChange={(event) => setFrom(event.target.value)} /></div>
      <div className="portfolio-field portfolio-date"><label htmlFor="portfolio-to">По</label><input id="portfolio-to" type="date" value={to} min={from || undefined} onChange={(event) => setTo(event.target.value)} /></div>
      <button type="button" className="portfolio-secondary portfolio-refresh" disabled={loading} onClick={() => setRefresh((value) => value + 1)}>Обновить</button>
    </div>

    <div className="portfolio-context"><strong>{sourceNames[source]} → Онкострахование</strong><span>Направление анализа: наличие продукта A и покупка продукта Б в течение 30 дней. Синтетические данные.</span></div>

    {error && <div className="portfolio-error" role="alert">{error}</div>}
    {data && <div className="portfolio-audience-summary">
      <strong>Аудитория {data.audience.audienceId.slice(0, 8)}</strong>
      <span>{fmtCount(data.audience.inputClients)} ID загружено · {fmtCount(data.audience.foundClients)} найдено · {fmtCount(data.audience.missingClients)} нет в базе</span>
      {data.overview.clients !== data.audience.foundClients && <small>После применения дополнительных фильтров в расчёте осталось {fmtCount(data.overview.clients)} клиентов.</small>}
    </div>}
    {loading && <div className="portfolio-loading" role="status">Загружаем показатели…</div>}
    {!loading && data && <>
      <div className="portfolio-metrics" aria-label="Основные показатели">
        <div className="portfolio-metric"><span>Клиентов в выборке</span><strong>{fmtCount(data.overview.clients)}</strong><small>Последний срез на клиента</small></div>
        <div className="portfolio-metric"><span>С продуктом A</span><strong>{fmtCount(data.overview.withProduct)}</strong><small>{sourceNames[source]} · активный полис</small></div>
        <div className="portfolio-metric"><span>Покупок онко за 30 дней</span><strong>{fmtCount(data.overview.buyers)}</strong><small>Из {fmtCount(data.overview.observed)} известных исходов</small></div>
        <div className="portfolio-metric portfolio-metric-focus"><span>Разница конверсий</span><strong>{fmtDelta(data.overview.differencePp)}</strong><small>С продуктом A минус без него</small></div>
      </div>

      <div className="portfolio-columns">
        <article className="portfolio-panel">
          <div className="portfolio-panel-heading"><div><h2>Сравнение групп</h2><p>Наблюдаемые покупки онкострахования, Y_30d</p></div></div>
          <div className="portfolio-comparison">
            {[{ label: 'С продуктом A', row: groupWith, color: 'blue' }, { label: 'Без продукта A', row: groupWithout, color: 'green' }].map((item) => <div key={item.label} className="portfolio-comparison-row">
              <div><strong>{item.label}</strong><small>{fmtCount(item.row?.buyers)} покупок из {fmtCount(item.row?.observed)} исходов</small></div>
              <div className="portfolio-rate-bar"><span className={item.color} style={{ width: `${Math.min(100, (item.row?.conversion ?? 0) * 1000)}%` }}/></div>
              <b>{fmtRate(item.row?.conversion)}</b>
            </div>)}
          </div>
          <p className="portfolio-footnote">{data.overview.unknownProduct > 0 ? `${fmtCount(data.overview.unknownProduct)} клиентов с неизвестным наличием продукта. ` : ''}Сравнение не учитывает различия между группами.</p>
        </article>
        <article className="portfolio-panel">
          <div className="portfolio-panel-heading"><div><h2>Показатели портфеля</h2><p>Что можно вычислить из текущего набора</p></div></div>
          <dl className="portfolio-facts"><div><dt>Покрытие исходами</dt><dd>{fmtRate(data.overview.clients ? data.overview.observed / data.overview.clients : null)}</dd></div>
            <div><dt>Без продукта A</dt><dd>{fmtCount(data.overview.withoutProduct)}</dd></div>
            <div><dt>Сегментов с отрицательной разницей</dt><dd>{fmtCount(signals)}</dd></div>
            <div><dt>Прекращения полисов</dt><dd className="portfolio-muted">Нет событий в БД</dd></div></dl>
          <p className="portfolio-footnote">Число сигналов — количество сравнимых сегментов, где конверсия группы с продуктом ниже. Это не число подтверждённых случаев каннибализации.</p>
        </article>
      </div>

      <div className="portfolio-columns">
        <article className="portfolio-panel">
          <div className="portfolio-panel-heading"><div><h2>Динамика по времени</h2><p>По месяцу клиентского среза, а не дате покупки</p></div></div>
          <TrendChart points={data.trends}/>
        </article>
        <article className="portfolio-panel">
          <div className="portfolio-panel-heading"><div><h2>Матрица продуктовых сочетаний</h2><p>ДМС × НС; доля покупок онкострахования</p></div></div>
          <div className="portfolio-matrix">
            <div className="portfolio-matrix-label"/><div className="portfolio-matrix-label">НС: есть</div><div className="portfolio-matrix-label">НС: нет</div>
            {[true, false].map((dms) => <div className="portfolio-matrix-line" key={String(dms)}>
              <div className="portfolio-matrix-label">ДМС: {dms ? 'есть' : 'нет'}</div>
              {[true, false].map((accident) => {
                const cell = data.matrix.find((m) => m.dms === dms && m.accident === accident)
                const conversion = cell?.conversion
                return <div key={String(accident)} className="portfolio-matrix-cell" style={{ backgroundColor: conversion == null ? '#f3f5f8' : `rgba(37,99,235,${Math.min(.4, .06 + conversion * 2.8)})` }}>
                  <strong>{fmtRate(conversion)}</strong><span>{fmtCount(cell?.clients)} клиентов</span><small>{fmtCount(cell?.buyers)} покупок</small>
                </div>
              })}
            </div>)}
          </div>
          <p className="portfolio-footnote">Пересечение наличия действующих полисов. Оно не означает, что клиент покупал эти продукты одновременно. Неизвестные значения в матрицу не включены.</p>
        </article>
      </div>

      <article className="portfolio-panel">
        <div className="portfolio-panel-heading"><div><h2>Разбор по сегментам</h2><p>В каждой группе — фактические покупки, а не вероятность модели</p></div>
          <div className="portfolio-select-wrap"><label htmlFor="portfolio-dimension">Разрез</label><select id="portfolio-dimension" value={dimension} onChange={(e) => setDimension(e.target.value as Dimension)}>
            <option value="SEGMENT">Клиентский сегмент</option><option value="AGE">Возраст</option><option value="TENURE">Стаж в банке</option><option value="REGION">Регион</option>
          </select></div>
        </div>
        <div className="portfolio-table-scroll"><table className="portfolio-table"><thead><tr><th>Группа</th><th>Клиентов</th><th>С продуктом A</th><th>Без продукта A</th><th>Разница</th></tr></thead><tbody>
          {segments.map((row) => {
            const delta = row.with?.conversion != null && row.without?.conversion != null
              ? (row.with.conversion - row.without.conversion) * 100 : null
            return <tr key={row.label}><td>{row.label}</td><td>{fmtCount(row.total)}</td><td>{fmtRate(row.with?.conversion)}<small>n={fmtCount(row.with?.observed)}</small></td>
              <td>{fmtRate(row.without?.conversion)}<small>n={fmtCount(row.without?.observed)}</small></td>
              <td className={delta != null && delta < 0 ? 'portfolio-negative' : ''}>{fmtDelta(delta)}</td></tr>
          })}
          {segments.length === 0 && <tr><td colSpan={5}>Нет данных</td></tr>}
        </tbody></table></div>
        <p className="portfolio-footnote">При малых группах доли нестабильны. Наблюдаемые различия не доказывают влияние продукта.</p>
      </article>

      <div className="portfolio-columns">
        <article className="portfolio-panel">
          <div className="portfolio-panel-heading"><div><h2>Альтернативные объяснения</h2><p>Проверка связанных с результатом признаков</p></div></div>
          <div className="portfolio-table-scroll"><table className="portfolio-table"><thead><tr><th>Фактор</th><th>Есть</th><th>Нет</th><th>Разница</th></tr></thead><tbody>
            {data.alternatives.map((row) => <tr key={row.code}><td>{row.label}</td><td>{fmtRate(row.exposedConversion)}<small>n={fmtCount(row.exposedObserved)}</small></td>
              <td>{fmtRate(row.otherConversion)}<small>n={fmtCount(row.otherObserved)}</small></td><td>{fmtDelta(row.differencePp)}</td></tr>)}
          </tbody></table></div>
          <p className="portfolio-footnote">Проверки однофакторные: различия по ним могут объясняться другими характеристиками клиентов. Цены и расторжения отсутствуют.</p>
        </article>
        <article className="portfolio-panel">
          <div className="portfolio-panel-heading"><div><h2>Сравнение сценариев</h2><p>Контрольные исходы синтетического генератора</p></div></div>
          {data.scenarios.available ? <div className="portfolio-scenarios">{data.scenarios.values.map((scenario) => {
            const baseline = data.scenarios.values.find((item) => item.code === 'NEUTRAL')?.conversion
            const difference = scenario.conversion != null && baseline != null ? (scenario.conversion - baseline) * 100 : null
            return <div key={scenario.code} className="portfolio-scenario"><div><strong>{scenario.label}</strong><span>{fmtCount(scenario.buyers)} покупок</span></div><b>{fmtRate(scenario.conversion)}</b><div className="portfolio-scenario-track"><i style={{ width: `${Math.min(100, (scenario.conversion ?? 0) * 1000)}%` }}/></div><small>{scenario.code === 'NEUTRAL' ? 'Опорный сценарий' : `К базовому: ${fmtDelta(difference)}`}</small></div>
          })}</div>
            : <p className="portfolio-empty">{data.scenarios.note}</p>}
          <p className="portfolio-footnote">{data.scenarios.note}</p>
        </article>
      </div>

      <div className="portfolio-columns">
        <article className="portfolio-panel">
          <div className="portfolio-panel-heading"><div><h2>Клиентский эпизод</h2><p>События, восстановимые из признаков</p></div></div>
          <form className="portfolio-search" onSubmit={(event) => void findEpisode(event)}><input placeholder="SYN_C0006672" aria-label="Идентификатор клиента" value={episodeId} onChange={(e) => setEpisodeId(e.target.value)} required /><button className="portfolio-action" disabled={episodeLoading}>{episodeLoading ? 'Ищем…' : 'Найти'}</button></form>
          {episodeError && <p className="portfolio-error">{episodeError}</p>}
          {episode && <div className="portfolio-episode"><div className="portfolio-episode-head"><strong>{episode.clientId}</strong><button className="portfolio-link" type="button" onClick={() => onOpenClient(episode.clientId)}>Открыть карточку клиента</button></div>
            <dl className="portfolio-facts"><div><dt>Дата среза T0 (UTC)</dt><dd>{episode.asOfAt}</dd></div><div><dt>Возраст / сегмент</dt><dd>{episode.age ?? '—'} / {episode.segment ?? '—'}</dd></div>
              <div><dt>Активный ДМС / НС</dt><dd>{yn(episode.activeDms)} / {yn(episode.activeAccident)}</dd></div>
              <div><dt>Прошло с ДМС-пуша</dt><dd>{episode.daysSinceDmsPush == null ? '—' : `${episode.daysSinceDmsPush} дн.`}</dd></div>
              <div><dt>Прошло с онко-пуша</dt><dd>{episode.daysSinceOncoPush == null ? '—' : `${episode.daysSinceOncoPush} дн.`}</dd></div>
              <div><dt>Текущее назначение</dt><dd>{episode.control == null ? '—' : episode.control ? 'Контроль' : 'Пуш'}</dd></div>
              <div><dt>Покупка за 30 дней</dt><dd>{yn(episode.purchased30d)}</dd></div></dl>
            <p className="portfolio-footnote">{episode.observationNote}</p></div>}
        </article>
        <article className="portfolio-panel portfolio-decision">
          <div className="portfolio-panel-heading"><div><h2>Карточка решения</h2><p>Что можно заключить из выбранного среза</p></div></div>
          <h3>{data.decision.headline}</h3><p>{data.decision.observation}</p>
          <h4>Следующий шаг</h4><p>{data.decision.nextStep}</p>
          <p className="portfolio-footnote">{data.decision.limitation}</p>
          <button type="button" className="portfolio-secondary" onClick={() => downloadSummary(data)}>Экспортировать сводку CSV</button>
        </article>
      </div>
      <details className="portfolio-panel portfolio-passport"><summary>Паспорт расчёта</summary>
        <dl className="portfolio-facts"><div><dt>Данные</dt><dd>{data.passport.source}</dd></div><div><dt>Целевая переменная</dt><dd>{data.passport.target}</dd></div>
          <div><dt>Период срезов</dt><dd>{data.passport.periodStart ?? '—'} — {data.passport.periodEnd ?? '—'}</dd></div>
          <div><dt>Единица анализа</dt><dd>{data.passport.unit}</dd></div>
          <div><dt>Клиентов</dt><dd>{fmtCount(data.passport.snapshots)}</dd></div><div><dt>Исходов</dt><dd>{fmtCount(data.passport.observedOutcomes)}</dd></div>
          <div><dt>Сценарные данные</dt><dd>{data.passport.scenariosLoaded ? 'Загружены' : 'Не загружены'}</dd></div></dl>
        <p className="portfolio-footnote">{data.passport.interpretation}</p>
      </details>
    </>}
    </>}
  </section>
}

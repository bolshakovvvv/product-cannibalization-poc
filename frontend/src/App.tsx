import { useMemo, useState } from 'react'
import type { ChangeEvent, FormEvent, ReactNode } from 'react'
import './App.css'
import PortfolioAnalyticsPage from './PortfolioAnalyticsPage'

type ClientCard = {
  clientId: string
  snapshotId: string
  asOfAt: string
  profile: {
    age: number | null
    gender: string | null
    region: string | null
    segment: string | null
    payrollClient: boolean | null
    bankTenureMonths: number | null
    familyOrChildren: boolean | null
  }
  insurance: {
    activeDms: boolean | null
    activeAccidentPolicy: boolean | null
    activePolicyCount: number | null
    hadInsurancePolicy: boolean | null
    daysSinceDmsPurchase: number | null
  }
  communications: {
    oncoPushes30d: number | null
    allProductPushes7d: number | null
    allProductPushes30d: number | null
    daysSinceOncoPush: number | null
    daysSinceDmsPush: number | null
    openRate180d: number | null
    ctr180d: number | null
    previousPushProduct: string | null
  }
  spending: {
    medicalSpend90d: number | null
    pharmacySpend90d: number | null
    avgMonthlySpend: number | null
  }
}

type AudienceUploadResponse = {
  audienceId: string
  filename: string
  inputRowCount: number
  uniqueClientCount: number
  duplicateCount: number
  foundCount: number
  notFoundCount: number
}

type AudienceMember = {
  clientId: string
  status: 'FOUND' | 'NOT_FOUND'
  snapshotId: string | null
}

type AudiencePrediction = AudienceMember & {
  probability: number | null
  rank: number | null
  isTop10: boolean
  segment: 'TOP_10' | 'OTHER' | 'HIGH' | 'MEDIUM' | 'LOW' | 'NO_DATA'
}

type ClientPrediction = {
  clientId: string
  mode: 'MOCK' | 'ML'
  probability: number
  segment: 'UNRANKED' | 'HIGH' | 'MEDIUM' | 'LOW'
}

type AudienceAnalysis = {
  audienceId: string
  mode: string
  summary: {
    totalClients: number
    analyzedClients: number
    averageProbability: number | null
    highCount: number
    mediumCount: number
    lowCount: number
    top10Count: number
    otherCount: number
    top10AverageProbability: number | null
  }
  predictions: AudiencePrediction[]
}

const moneyFormatter = new Intl.NumberFormat('ru-RU', {
  style: 'currency',
  currency: 'RUB',
  maximumFractionDigits: 2,
})

const percentFormatter = new Intl.NumberFormat('ru-RU', {
  style: 'percent',
  maximumFractionDigits: 1,
})

function yesNo(value: boolean | null | undefined): string {
  if (value == null) return 'Нет данных'
  return value ? 'Да' : 'Нет'
}

function money(value: number | null | undefined): string {
  return value == null ? 'Нет данных' : moneyFormatter.format(value)
}

function percent(value: number | null | undefined): string {
  return value == null ? 'Нет данных' : percentFormatter.format(value)
}

function Field({
                 label,
                 value,
               }: {
  label: string
  value: ReactNode
}) {
  return (
      <div className="detail-field">
        <dt>{label}</dt>
        <dd>{value ?? 'Нет данных'}</dd>
      </div>
  )
}

function number(value: number, digits = 1): string {
  return new Intl.NumberFormat('ru-RU', {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  }).format(value)
}

function safeProbability(value: number | null | undefined): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 1
}

function exportCsv(filename: string, rows: AudiencePrediction[]) {
  // Quotes and a leading apostrophe protect the spreadsheet from CSV formula injection.
  const escapeCsv = (value: string | number | boolean | null) => {
    let str = value == null ? '' : String(value)
    if (/^[=+@\-\t\r]/.test(str)) str = "'" + str
    return `"${str.replace(/"/g, '""')}"`
  }
  const data = [
    ['client_id', 'status', 'rank', 'probability', 'is_top10', 'segment'],
    ...rows.map((p) => [p.clientId, p.status, p.rank, p.probability, p.isTop10, p.segment]),
  ]
  const csv = '\ufeff' + data.map((row) => row.map((v) => escapeCsv(v)).join(',')).join('\r\n')
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8;' }))
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  document.body.appendChild(link)
  link.click()
  link.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

function App() {
  const [activeTab, setActiveTab] = useState<'client' | 'audience' | 'portfolio'>('audience')

  const [clientId, setClientId] = useState('')
  const [client, setClient] = useState<ClientCard | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [clientPrediction, setClientPrediction] = useState<ClientPrediction | null>(null)
  const [clientPredicting, setClientPredicting] = useState(false)
  const [clientPredictionError, setClientPredictionError] = useState('')

  const [csvFile, setCsvFile] = useState<File | null>(null)
  const [audience, setAudience] = useState<AudienceUploadResponse | null>(null)
  const [members, setMembers] = useState<AudienceMember[]>([])
  const [audienceLoading, setAudienceLoading] = useState(false)
  const [audienceError, setAudienceError] = useState('')
  const [analysis, setAnalysis] = useState<AudienceAnalysis | null>(null)
  const [analyzing, setAnalyzing] = useState(false)
  const [analysisError, setAnalysisError] = useState('')

  async function loadClient(id: string) {
    if (!id || loading) return

    setLoading(true)
    setClient(null)
    setError('')
    setClientPrediction(null)
    setClientPredictionError('')

    try {
      const response = await fetch(
        `/api/clients/${encodeURIComponent(id)}`,
        {
          headers: { Accept: 'application/json' },
          signal: AbortSignal.timeout(15000),
        },
      )

      if (response.status === 404) {
        setError('Данные клиента не найдены. Проверьте ID.')
        return
      }

      if (!response.ok) {
        setError('Не удалось получить данные. Попробуйте ещё раз.')
        return
      }

      const data: ClientCard = await response.json()
      setClient(data)
    } catch {
      setError('Сервер не ответил. Попробуйте повторить поиск.')
    } finally {
      setLoading(false)
    }
  }

  function findClient(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    void loadClient(clientId.trim())
  }

  function openClient(id: string) {
    setClientId(id)
    setActiveTab('client')
    void loadClient(id)
  }

  async function uploadAudience(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!csvFile || audienceLoading) return

    setAudienceLoading(true)
    setAudienceError('')
    setAudience(null)
    setMembers([])
    setAnalysis(null)
    setAnalysisError('')

    try {
      const formData = new FormData()
      formData.append('file', csvFile)

      const uploadResponse = await fetch('/api/audiences', {
        method: 'POST',
        body: formData,
      })
      if (!uploadResponse.ok) throw new Error('Не удалось загрузить CSV.')

      const result: AudienceUploadResponse = await uploadResponse.json()
      setAudience(result)

      const membersResponse = await fetch(`/api/audiences/${result.audienceId}/members`)
      if (!membersResponse.ok) throw new Error('Аудитория создана, но список клиентов не получен.')

      const data: AudienceMember[] = await membersResponse.json()
      setMembers(data)
    } catch (error) {
      setAudienceError(error instanceof Error ? error.message : 'Не удалось загрузить аудиторию.')
    } finally {
      setAudienceLoading(false)
    }
  }

  async function analyzeAudience() {
    if (!audience || audienceLoading || analyzing) return

    setAnalyzing(true)
    setAnalysis(null)
    setAnalysisError('')

    try {
      const response = await fetch(`/api/audiences/${audience.audienceId}/analyze`, {
        method: 'POST',
        headers: { Accept: 'application/json' },
      })
      if (!response.ok) {
        const message = response.status === 504
          ? 'Превышено время ожидания ответа сервера (504). Большую аудиторию нужно рассчитывать фоновым заданием.'
          : response.status === 502
            ? 'Шлюз не смог получить ответ сервера (502). Проверьте состояние Java и ML-сервиса.'
            : `Не удалось рассчитать прогнозы (HTTP ${response.status}). Проверьте журналы Java и ML-сервиса.`
        throw new Error(message)
      }

      const result: AudienceAnalysis = await response.json()
      setAnalysis(result)
    } catch (error) {
      setAnalysisError(error instanceof Error ? error.message : 'Ошибка анализа аудитории.')
    } finally {
      setAnalyzing(false)
    }
  }

  async function predictClient() {
    if (!client || clientPredicting) return

    const id = client.clientId
    setClientPredicting(true)
    setClientPredictionError('')

    try {
      const response = await fetch(`/api/clients/${encodeURIComponent(id)}/predict`, {
        method: 'POST',
        headers: { Accept: 'application/json' },
      })
      if (!response.ok) throw new Error('Не удалось рассчитать прогноз клиента.')

      const result: ClientPrediction = await response.json()
      setClientPrediction(result)
    } catch (error) {
      setClientPredictionError(error instanceof Error ? error.message : 'Ошибка расчёта прогноза.')
    } finally {
      setClientPredicting(false)
    }
  }

  // Если прогноз уже рассчитан для аудитории, показываем его в карточке клиента.
  const fromAudience = client && analysis?.predictions.find(
    (prediction) => prediction.clientId === client.clientId && prediction.probability !== null,
  )
  const shownPrediction = client && clientPrediction?.clientId === client.clientId
    ? clientPrediction
    : fromAudience

  const segmentName: Record<AudiencePrediction['segment'] | ClientPrediction['segment'], string> = {
    TOP_10: 'Топ-10% аудитории',
    OTHER: 'Вне топ-10%',
    UNRANKED: 'Без ранга (один клиент)',
    HIGH: 'Высокий (MOCK)',
    MEDIUM: 'Средний (MOCK)',
    LOW: 'Низкий (MOCK)',
    NO_DATA: 'Нет данных',
  }

  const [clientFilter, setClientFilter] = useState('')
  const [segmentFilter, setSegmentFilter] = useState('all')
  const [minProbability, setMinProbability] = useState('')
  const [page, setPage] = useState(1)
  const pageSize = 50

  const scored = useMemo(() =>
    analysis?.predictions.filter((p) => p.status === 'FOUND' && safeProbability(p.probability)) ?? [],
  [analysis])
  const priority = useMemo(() => scored.filter((p) => p.isTop10), [scored])
  const rest = useMemo(() => scored.filter((p) => !p.isTop10), [scored])
  const expected = scored.reduce((sum, p) => sum + (p.probability ?? 0), 0)
  const priorityExpected = priority.reduce((sum, p) => sum + (p.probability ?? 0), 0)
  const avgPriority = priority.length ? priorityExpected / priority.length : null
  const avgRest = rest.length ? rest.reduce((sum, p) => sum + (p.probability ?? 0), 0) / rest.length : null
  const coverage = audience && audience.uniqueClientCount
    ? (analysis ? scored.length : audience.foundCount) / audience.uniqueClientCount
    : null

  const histogram = useMemo(() => {
    const bins = [
      { label: '0–2%', min: 0, max: .02, count: 0 },
      { label: '2–5%', min: .02, max: .05, count: 0 },
      { label: '5–10%', min: .05, max: .10, count: 0 },
      { label: '10–20%', min: .10, max: .20, count: 0 },
      { label: '20%+', min: .20, max: Infinity, count: 0 },
    ]
    for (const p of scored) {
      const bin = bins.find((b) => (p.probability ?? 0) >= b.min && (p.probability ?? 0) < b.max)
      if (bin) bin.count += 1
    }
    return bins
  }, [scored])

  const displayedMembers = useMemo(() => {
    const source: (AudienceMember | AudiencePrediction)[] = analysis ? analysis.predictions : members
    const normalizedQuery = clientFilter.trim().toLowerCase()
    const threshold = minProbability.trim() === '' ? null : Number(minProbability) / 100
    return source.filter((p) => {
      if (normalizedQuery && !p.clientId.toLowerCase().includes(normalizedQuery)) return false
      if (segmentFilter === 'found' && p.status !== 'FOUND') return false
      if (segmentFilter === 'missing' && p.status !== 'NOT_FOUND') return false
      if (segmentFilter === 'top' && (!('isTop10' in p) || !p.isTop10)) return false
      if (segmentFilter === 'other' && (!('segment' in p) || p.segment !== 'OTHER')) return false
      if (threshold !== null && (!('probability' in p) || !safeProbability(p.probability) || p.probability < threshold)) return false
      return true
    })
  }, [members, analysis, clientFilter, segmentFilter, minProbability])

  const pageCount = Math.max(1, Math.ceil(displayedMembers.length / pageSize))
  const currentPage = Math.min(page, pageCount)
  const pagedMembers = displayedMembers.slice((currentPage - 1) * pageSize, currentPage * pageSize)

  function exportPriority() {
    if (!analysis || !priority.length) return
    exportCsv(`audience-top10-${analysis.audienceId.slice(0, 8)}.csv`, priority)
  }

  function exportFiltered() {
    if (!analysis) return
    const values = displayedMembers.filter((p): p is AudiencePrediction => 'segment' in p)
    if (!values.length) return
    exportCsv(`audience-filtered-${analysis.audienceId.slice(0, 8)}.csv`, values)
  }

  return (
    <main className="workspace">
      <header className="workspace-header">
        <div className="brand-row">
          <div className="brand-lockup">
            <span className="brand-text"><strong>Аналитика предложений</strong><small>Страховые продукты</small></span>
          </div>
          <details className="methodology-details">
            <summary>О методике</summary>
            {activeTab === 'portfolio' ? (
              <div className="methodology-panel">
                <strong>Наблюдаемая продуктовая аналитика</strong>
                <dl>
                  <div><dt>Горизонт</dt><dd>30 дней после T0</dd></div>
                  <div><dt>Показатель</dt><dd>Фактический Y_30d в синтетике</dd></div>
                  <div><dt>Модель ML</dt><dd>Не используется</dd></div>
                </dl>
                <p>Сравниваем наличие страхового продукта на дату среза с последующей покупкой онкострахования. Динамика группируется по дате среза.</p>
                <p>Различия между группами не являются оценкой причинного влияния продукта или рассылки.</p>
              </div>
            ) : (
              <div className="methodology-panel">
                <strong>Прогноз покупки онкострахования</strong>
                <dl>
                  <div><dt>Горизонт</dt><dd>30 дней</dd></div>
                  <div><dt>Модель</dt><dd>v4-rf · 46 признаков</dd></div>
                  <div><dt>Данные</dt><dd>Синтетические</dd></div>
                </dl>
                <p>Рейтинг формируется внутри загруженной аудитории. Сумма прогнозных вероятностей — оценка, а не фактическое число покупок.</p>
                <p>Модель не измеряет причинный эффект коммуникаций или каннибализацию продуктов. Результаты предназначены для проверки прототипа, не для решений по реальным клиентам.</p>
              </div>
            )}
          </details>
        </div>
        <div className="page-heading">
          <div>
            <p className="overline">{activeTab === 'portfolio' ? 'ПРОДУКТОВЫЙ ПОРТФЕЛЬ' : 'ОНКОСТРАХОВАНИЕ'}</p>
            <h1>{activeTab === 'audience' ? 'Анализ аудитории' : activeTab === 'portfolio' ? 'Анализ продуктов' : 'Карточка клиента'}</h1>
            <p className="subtitle">{activeTab === 'portfolio' ? 'Наблюдаемая динамика страхового портфеля' : 'Прогноз покупки на горизонте 30 дней'}</p>
          </div>
          {(analysis?.mode === 'MOCK' || clientPrediction?.mode === 'MOCK') && <span className="mode-notice">Тестовый расчёт</span>}
        </div>
      </header>

      <nav className="tabs" aria-label="Разделы приложения">
        <button type="button" className={`tab ${activeTab === 'audience' ? 'tab-active' : ''}`}
          aria-current={activeTab === 'audience' ? 'page' : undefined} onClick={() => setActiveTab('audience')}>Аудитории</button>
        <button type="button" className={`tab ${activeTab === 'client' ? 'tab-active' : ''}`}
          aria-current={activeTab === 'client' ? 'page' : undefined} onClick={() => setActiveTab('client')}>Клиенты</button>
        <button type="button" className={`tab ${activeTab === 'portfolio' ? 'tab-active' : ''}`}
          aria-current={activeTab === 'portfolio' ? 'page' : undefined} onClick={() => setActiveTab('portfolio')}>Продуктовая аналитика</button>
      </nav>

      {activeTab === 'portfolio' ? (
        <PortfolioAnalyticsPage
          onOpenClient={openClient}
          preferredAudience={audience ? { audienceId: audience.audienceId, filename: audience.filename } : null}
        />
      ) : activeTab === 'audience' ? (
        <div className="audience-workspace">
          <section className="panel upload-panel" aria-labelledby="upload-title">
            <div className="section-heading">
              <div>
                <p className="overline">ЗАГРУЗКА ДАННЫХ</p>
                <h2 id="upload-title">Загрузить аудиторию</h2>
                <p className="card-caption">CSV с колонкой <code>client_id</code>. Повторяющиеся идентификаторы исключаются автоматически.</p>
              </div>
            </div>
            <form className="upload-form" onSubmit={uploadAudience}>
              <div className="upload-field">
                <label htmlFor="audience-file">Файл клиентов</label>
                <input id="audience-file" type="file" accept=".csv,text/csv"
                  disabled={audienceLoading} onChange={(event: ChangeEvent<HTMLInputElement>) => {
                    setCsvFile(event.target.files?.[0] ?? null)
                    setAudience(null); setMembers([]); setAnalysis(null)
                    setClientFilter(''); setSegmentFilter('all'); setMinProbability(''); setPage(1)
                    setAudienceError(''); setAnalysisError('')
                  }}/>
              </div>
              <button className="primary-button" type="submit" disabled={!csvFile || audienceLoading}>
                {audienceLoading ? 'Загружаем…' : 'Загрузить аудиторию'}
              </button>
            </form>
            {audienceLoading && <p className="hint" role="status">Сверяем идентификаторы с базой клиентов…</p>}
            {audienceError && <p className="error" role="alert">{audienceError}</p>}
          </section>

          {audience ? (
            <>
              <section aria-label="Показатели аудитории" className="metric-strip">
                <div className="metric"><span className="metric-label">Уникальных ID</span><strong>{audience.uniqueClientCount.toLocaleString('ru-RU')}</strong><span className="metric-detail">{audience.filename}</span></div>
                <div className="metric"><span className="metric-label">Покрытие данных</span><strong>{coverage == null ? '—' : percent(coverage)}</strong><span className="metric-detail">{audience.foundCount} найдено · {audience.notFoundCount} не найдено</span></div>
                <div className="metric"><span className="metric-label">Средний прогноз</span><strong>{analysis ? percent(analysis.summary.averageProbability) : '—'}</strong><span className="metric-detail">{analysis ? 'По клиентам с прогнозом' : 'Ожидает расчёта'}</span></div>
                <div className="metric metric-highlight"><span className="metric-label">Топ-10% аудитории</span><strong>{analysis?.mode === 'ML' ? priority.length : '—'}</strong><span className="metric-detail">{analysis?.mode === 'ML' ? 'По рейтингу аудитории' : 'Ожидает расчёта'}</span></div>
              </section>

              <div className="audience-analytics-link">
                <button type="button" className="primary-button" onClick={() => setActiveTab('portfolio')}>
                  Продуктовая аналитика этой аудитории
                </button>
              </div>
              <section className="panel" aria-labelledby="analyze-title">
                <div className="section-heading analysis-head">
                  <div><p className="overline">ПРОГНОЗ</p><h2 id="analyze-title">Прогноз для аудитории</h2>
                    <p className="card-caption">{analysis ? `Обработано ${scored.length} из ${audience.uniqueClientCount} ID` : 'Рассчитайте прогнозы для найденных клиентов.'}</p>
                  </div>
                  <button type="button" className="primary-button" onClick={() => void analyzeAudience()} disabled={analyzing || audience.foundCount === 0}>
                    {analyzing ? 'Рассчитываем…' : analysis ? 'Пересчитать прогнозы' : 'Рассчитать прогнозы'}
                  </button>
                </div>
                {analysisError && <p className="error" role="alert">{analysisError}</p>}
                {analyzing && <p className="hint" role="status">Выполняется расчёт…</p>}
                {analysis && (
                  <>
                    <div className="analysis-callouts">
                      <div className="analysis-callout"><span>Прогнозируемые покупки</span><strong>{number(expected)}</strong><small>Сумма вероятностей по аудитории</small></div>
                      <div className="analysis-callout"><span>Покупки · топ-10%</span><strong>{analysis.mode === 'ML' ? number(priorityExpected) : '—'}</strong><small>Сумма вероятностей группы</small></div>
                      <div className="analysis-callout"><span>Доля покупок · топ-10%</span><strong>{analysis.mode === 'ML' && expected > 0 ? percent(priorityExpected / expected) : '—'}</strong><small>От общей суммы вероятностей</small></div>
                    </div>
                    <div className="chart-grid">
                      <section className="chart-card" aria-labelledby="distribution-title">
                        <div className="chart-title-row"><div><h3 id="distribution-title">Распределение прогнозов</h3><p>Количество клиентов по диапазонам вероятности</p></div><span className="chart-suffix">КЛИЕНТЫ</span></div>
                        <div className="histogram" role="img" aria-label={histogram.map((b) => `${b.label}: ${b.count}`).join('; ')}>
                          {histogram.map((bin) => <div className="histogram-row" key={bin.label}>
                            <span>{bin.label}</span><div className="histogram-track"><div className="histogram-fill" style={{ width: `${scored.length ? Math.max(bin.count ? 2 : 0, bin.count / Math.max(1, ...histogram.map((b) => b.count)) * 100) : 0}%` }} /></div><strong>{bin.count}</strong>
                          </div>)}
                        </div>
                      </section>
                      <section className="chart-card" aria-labelledby="compare-title">
                        <div className="chart-title-row"><div><h3 id="compare-title">Сравнение групп</h3><p>Средняя прогнозная вероятность покупки</p></div><span className="chart-suffix">% ПРОГНОЗА</span></div>
                        {analysis.mode === 'ML' ? (
                          <div className="comparison">
                            {[{ label: 'Топ-10%', value: avgPriority, count: priority.length, cls: 'top' }, { label: 'Остальные', value: avgRest, count: rest.length, cls: 'rest' }].map((item) => <div className="comparison-group" key={item.label}>
                              <div className="comparison-meta"><span>{item.label} <small>· {item.count} клиентов</small></span><strong>{item.value == null ? '—' : percent(item.value)}</strong></div>
                              <div className="comparison-track"><div className={`comparison-fill ${item.cls}`} style={{ width: `${item.value == null ? 0 : Math.min(100, item.value / Math.max(avgPriority ?? 0, avgRest ?? 0, 0.000001) * 100)}%` }} /></div>
                            </div>)}
                            <p className="chart-note">Шкала нормирована на максимум группы.</p>
                          </div>
                        ) : <div className="chart-empty">Сравнение топ-10% доступно только в режиме ML.</div>}
                      </section>
                    </div>
                  </>
                )}
              </section>

              <section className="panel table-panel" aria-labelledby="audience-list-title">
                <div className="section-heading table-heading">
                  <div><p className="overline">РЕЗУЛЬТАТЫ</p><h2 id="audience-list-title">Клиенты аудитории</h2><p className="card-caption">{displayedMembers.length} записей показано из {analysis?.predictions.length ?? members.length}</p></div>
                  <div className="export-actions">
                    <button type="button" className="secondary-button" disabled={!analysis || !displayedMembers.length} onClick={exportFiltered}>Экспорт выборки</button>
                    <button type="button" className="outline-button" disabled={analysis?.mode !== 'ML' || !priority.length} onClick={exportPriority}>Скачать топ-10%</button>
                  </div>
                </div>
                <div className="table-filters">
                  <div className="filter-item filter-search"><label htmlFor="client-filter">Поиск по ID</label><input id="client-filter" value={clientFilter} onChange={(e: ChangeEvent<HTMLInputElement>) => {setClientFilter(e.target.value);setPage(1)}} placeholder="Например, SYN_C000…" /></div>
                  <div className="filter-item"><label htmlFor="segment-filter">Группа</label><select id="segment-filter" value={segmentFilter} onChange={(e: ChangeEvent<HTMLSelectElement>) => {setSegmentFilter(e.target.value);setPage(1)}}>
                    <option value="all">Все клиенты</option><option value="found">Найденные</option><option value="missing">Без данных</option>
                    {analysis?.mode === 'ML' && <><option value="top">Топ-10%</option><option value="other">Остальные</option></>}
                  </select></div>
                  <div className="filter-item filter-small"><label htmlFor="min-probability">Прогноз от, %</label><input id="min-probability" type="number" min="0" max="100" step="0.1" inputMode="decimal" value={minProbability} onChange={(e: ChangeEvent<HTMLInputElement>) => {setMinProbability(e.target.value);setPage(1)}} placeholder="Любой" disabled={!analysis} /></div>
                  <button className="reset-button" type="button" onClick={() => {setClientFilter('');setSegmentFilter('all');setMinProbability('');setPage(1)}}>Сбросить</button>
                </div>
                <div className="audience-table-wrapper">
                  <table className="audience-table">
                    <thead><tr><th scope="col">Ранг</th><th scope="col">Клиент</th><th scope="col">Вероятность покупки</th><th scope="col">Группа</th><th scope="col">Данные</th><th scope="col"><span className="sr-only">Действие</span></th></tr></thead>
                    <tbody>
                      {pagedMembers.map((member) => <tr key={member.clientId} className={'isTop10' in member && member.isTop10 ? 'priority-row' : ''}>
                        <td className="rank-cell">{'rank' in member ? member.rank ?? '—' : '—'}</td>
                        <td className="client-id-cell">{member.clientId}</td>
                        <td className="numeric-cell">{'probability' in member && safeProbability(member.probability) ? percent(member.probability) : '—'}</td>
                        <td>{'segment' in member && member.segment === 'TOP_10' ? <span className="tag tag-priority">Топ-10%</span> : 'segment' in member && member.segment === 'OTHER' ? <span className="tag tag-neutral">Остальные</span> : 'segment' in member && member.segment !== 'NO_DATA' ? <span className="tag tag-neutral">{segmentName[member.segment]}</span> : <span className="muted">—</span>}</td>
                        <td><span className={`status-inline ${member.status === 'FOUND' ? 'status-found' : 'status-missing'}`}>{member.status === 'FOUND' ? 'Найден' : 'Не найден'}</span></td>
                        <td>{member.status === 'FOUND' ? <button type="button" className="table-action" onClick={() => openClient(member.clientId)}>Подробнее <span aria-hidden="true">↗</span></button> : '—'}</td>
                      </tr>)}
                      {!displayedMembers.length && <tr><td colSpan={6} className="table-empty">Клиенты по выбранным фильтрам не найдены.</td></tr>}
                    </tbody>
                  </table>
                </div>
                <div className="table-footer"><span>Сортировка по рейтингу · показано {displayedMembers.length ? (currentPage-1)*pageSize+1 : 0}–{Math.min(currentPage*pageSize,displayedMembers.length)} из {displayedMembers.length}</span>
                  <div className="page-controls"><button type="button" disabled={currentPage <= 1} onClick={() => setPage(currentPage - 1)}>← Назад</button><span>{currentPage} / {pageCount}</span><button type="button" disabled={currentPage >= pageCount} onClick={() => setPage(currentPage + 1)}>Вперёд →</button></div>
                </div>
              </section>
            </>
          ) : <section className="empty-board" aria-label="Начало работы">
            <h2>Нет загруженной аудитории</h2>
            <p>Добавьте CSV с идентификаторами клиентов, чтобы рассчитать прогнозы и сформировать список приоритетных клиентов.</p>
          </section>}
        </div>
      ) : (
        <div className="client-workspace">
          <section className="panel" aria-labelledby="search-title">
            <div className="section-heading"><div><p className="overline">ПОИСК КЛИЕНТА</p><h2 id="search-title">Карточка и индивидуальный прогноз</h2></div></div>
            <form onSubmit={findClient}><label htmlFor="client-id">ID клиента</label><div className="search-row">
              <input id="client-id" placeholder="SYN_C0006672" value={clientId} maxLength={100} autoComplete="off" disabled={loading} required
                onChange={(event: ChangeEvent<HTMLInputElement>) => {setClientId(event.target.value);setClient(null);setError('');setClientPrediction(null);setClientPredictionError('')}}/>
              <button className="primary-button" type="submit" disabled={loading || !clientId.trim()}>{loading ? 'Загружаем…' : 'Найти клиента'}</button>
            </div></form>
            {loading && <p className="hint" role="status">Получаем данные из базы…</p>}
            {error && <p className="error" role="alert">{error}</p>}
          </section>
          {client ? <div className="dashboard">
            <div>
              <section className="panel">
                <div className="section-heading"><div><p className="overline">КАРТОЧКА КЛИЕНТА</p><h2 className="client-title">{client.clientId}</h2><p className="card-caption">Срез: {new Date(client.asOfAt).toLocaleString('ru-RU', {timeZone:'Europe/Moscow'})} (МСК)</p></div><span className="tag tag-priority">Найден</span></div>
                <h3>Профиль</h3><dl className="details-grid">
                  <Field label="Возраст, лет" value={client.profile?.age}/><Field label="Пол" value={client.profile?.gender}/><Field label="Регион" value={client.profile?.region}/><Field label="Клиентский сегмент" value={client.profile?.segment}/><Field label="Стаж в банке, мес." value={client.profile?.bankTenureMonths}/><Field label="Зарплатный клиент" value={yesNo(client.profile?.payrollClient)}/><Field label="Семья / дети" value={yesNo(client.profile?.familyOrChildren)}/>
                </dl>
                <h3>Страхование</h3><dl className="details-grid">
                  <Field label="Активный ДМС" value={yesNo(client.insurance?.activeDms)}/><Field label="Страховка от несчастных случаев" value={yesNo(client.insurance?.activeAccidentPolicy)}/><Field label="Активных полисов" value={client.insurance?.activePolicyCount}/><Field label="Были страховые продукты" value={yesNo(client.insurance?.hadInsurancePolicy)}/><Field label="Дней с покупки ДМС" value={client.insurance?.daysSinceDmsPurchase}/>
                </dl>
                <details className="technical-details"><summary>Технические сведения</summary><p>ID снимка: <code>{client.snapshotId}</code></p></details>
              </section>
              <section className="panel"><h2>Коммуникации</h2><p className="card-caption">История взаимодействия на дату среза</p>
                <div className="client-metrics"><div className="client-metric"><strong>{client.communications?.oncoPushes30d ?? '—'}</strong><span>Пушей онко · 30 дней</span></div><div className="client-metric"><strong>{client.communications?.allProductPushes7d ?? '—'}</strong><span>Все пуши · 7 дней</span></div><div className="client-metric"><strong>{client.communications?.allProductPushes30d ?? '—'}</strong><span>Все пуши · 30 дней</span></div></div>
                <dl className="details-grid"><Field label="Дней с пуша онко" value={client.communications?.daysSinceOncoPush}/><Field label="Дней с пуша ДМС" value={client.communications?.daysSinceDmsPush}/><Field label="Открытия · 180 дней" value={percent(client.communications?.openRate180d)}/><Field label="CTR · 180 дней" value={percent(client.communications?.ctr180d)}/><Field label="Предыдущий продукт" value={client.communications?.previousPushProduct}/></dl>
              </section>
              <section className="panel"><h2>Расходы</h2><dl className="details-grid"><Field label="Медицинские траты · 90 дней" value={money(client.spending?.medicalSpend90d)}/><Field label="Аптеки · 90 дней" value={money(client.spending?.pharmacySpend90d)}/><Field label="Средние месячные траты" value={money(client.spending?.avgMonthlySpend)}/></dl></section>
            </div>
            <aside><section className="panel prediction-panel"><p className="overline">МОДЕЛЬ / 30 ДНЕЙ</p><h2>Прогноз покупки</h2><div className="prediction-number">{shownPrediction?.probability != null ? percent(shownPrediction.probability) : '—'}</div>
              <p className="prediction-subtitle">{shownPrediction ? segmentName[shownPrediction.segment] : 'Расчёт ещё не выполнен'}</p>
              <div className="prediction-rule"/>
              <p className="prediction-description">{shownPrediction ? (('mode' in shownPrediction ? shownPrediction.mode : analysis?.mode) === 'ML' ? 'Вероятность покупки в течение 30 дней' : 'Тестовый расчёт без ML-модели') : 'Расчёт вероятности покупки в течение 30 дней'}</p>
              <button className="primary-button full-width" type="button" onClick={() => void predictClient()} disabled={clientPredicting}>{clientPredicting ? 'Рассчитываем…' : shownPrediction ? 'Пересчитать' : 'Рассчитать прогноз'}</button>
              {clientPredictionError && <p className="error" role="alert">{clientPredictionError}</p>}
            </section></aside>
          </div> : !loading && !error ? <div className="empty-board"><h2>Найдите клиента</h2><p>Введите идентификатор или перейдите из таблицы аудитории.</p></div> : null}
        </div>
      )}
    </main>
  )
}

export default App

import { useMemo, useState } from 'react'
import type { ChangeEvent, FormEvent, ReactNode } from 'react'
import './App.css'
import PortfolioAnalyticsPage from './PortfolioAnalyticsPage'
import BudgetPlanner from './BudgetPlanner'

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

type ModelInfo = {
  modelVersion: string
  threshold: number
  dataCutoff: string | null
  topFeatures?: { name: string; importance: number }[] | null
}

type AudiencePrediction = AudienceMember & {
  probability: number | null
  rank: number | null
  isTop10: boolean
  sendDecision?: 'SEND' | 'DO_NOT_SEND' | null
  segment: 'TOP_10' | 'OTHER' | 'HIGH' | 'MEDIUM' | 'LOW' | 'NO_DATA'
}

type ClientPrediction = {
  clientId: string
  mode: 'MOCK' | 'ML'
  probability: number
  segment: 'UNRANKED' | 'HIGH' | 'MEDIUM' | 'LOW'
  sendDecision?: 'SEND' | 'DO_NOT_SEND' | null
  modelInfo?: ModelInfo | null
}

type ClientExplanation = {
  clientId: string
  modelVersion: string
  probability: number
  referenceProbability: number
  method: 'permutation_shap_approx'
  sampleCount: number
  topFeatures: {
    name: string
    value: string | number | boolean | null
    contribution: number
    direction: 'UP' | 'DOWN' | 'NEUTRAL'
  }[]
}

type AudienceAnalysis = {
  audienceId: string
  mode: string
  modelInfo?: ModelInfo | null
  snapshotFrom?: string | null
  snapshotTo?: string | null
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
    ['client_id', 'status', 'rank', 'probability', 'is_top10', 'send_decision'],
    ...rows.map((p) => [p.clientId, p.status, p.rank, p.probability, p.isTop10, p.sendDecision ?? '']),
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
  const [clientExplanation, setClientExplanation] = useState<ClientExplanation | null>(null)
  const [explaining, setExplaining] = useState(false)
  const [explanationError, setExplanationError] = useState('')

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
    setClientExplanation(null)
    setExplanationError('')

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
      setBudgetShare(10)
      if (result.mode === 'ML') setSegmentFilter('budget')
      setPage(1)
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
    setClientExplanation(null)
    setExplanationError('')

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

  async function explainClient() {
    if (!client || explaining) return
    const id = client.clientId
    setExplaining(true)
    setExplanationError('')
    setClientExplanation(null)
    try {
      const response = await fetch(`/api/clients/${encodeURIComponent(id)}/explain`, {
        method: 'POST',
        headers: { Accept: 'application/json' },
        signal: AbortSignal.timeout(60000),
      })
      if (!response.ok) throw new Error('Не удалось получить объяснение прогноза.')
      const result: ClientExplanation = await response.json()
      if (result.clientId !== id || result.topFeatures?.length !== 3) {
        throw new Error('Сервис вернул некорректное объяснение.')
      }
      setClientExplanation(result)
    } catch (error) {
      setExplanationError(error instanceof Error ? error.message : 'Ошибка объяснения прогноза.')
    } finally {
      setExplaining(false)
    }
  }

  function formatExplanationValue(name: string, value: string | number | boolean | null): string {
    if (value === null) return 'нет данных'
    if (typeof value === 'boolean') return value ? 'да' : 'нет'
    if (typeof value === 'number') {
      if (/Open rate|CTR|Доля медицинских трат|Рост медицинских трат/i.test(name)) {
        return `${(value * 100).toLocaleString('ru-RU', { maximumFractionDigits: 1 })}%`
      }
      return value.toLocaleString('ru-RU', { maximumFractionDigits: 2 })
    }
    return value
  }

  const fromAudience = client && analysis?.predictions.find(
    (prediction) => prediction.clientId === client.clientId && prediction.probability !== null,
  )
  const shownPrediction = client && clientPrediction?.clientId === client.clientId
    ? clientPrediction
    : fromAudience
  const clientModelInfo = client && clientPrediction?.clientId === client.clientId
    ? clientPrediction.modelInfo
    : fromAudience ? analysis?.modelInfo : null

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
  const [budgetShare, setBudgetShare] = useState<5 | 10 | 20 | 30>(10)
  const [page, setPage] = useState(1)
  const pageSize = 50

  const scored = useMemo(() =>
    analysis?.predictions.filter((p) => p.status === 'FOUND' && safeProbability(p.probability)) ?? [],
    [analysis],
  )

  const displayedMembers = useMemo(() => {
    const source: (AudienceMember | AudiencePrediction)[] = analysis ? analysis.predictions : members
    const normalizedQuery = clientFilter.trim().toLowerCase()
    return source.filter((p) => {
      if (normalizedQuery && !p.clientId.toLowerCase().includes(normalizedQuery)) return false
      if (segmentFilter === 'found' && p.status !== 'FOUND') return false
      if (segmentFilter === 'missing' && p.status !== 'NOT_FOUND') return false
      if (segmentFilter === 'top' && (!('isTop10' in p) || !p.isTop10)) return false
      if (segmentFilter === 'budget' && (!('rank' in p) || p.rank == null || p.rank > Math.ceil(scored.length * budgetShare / 100))) return false
      if (segmentFilter === 'other' && (!('segment' in p) || p.segment !== 'OTHER')) return false
      if (segmentFilter === 'send' && (!('sendDecision' in p) || p.sendDecision !== 'SEND')) return false
      if (segmentFilter === 'no-send' && (!('sendDecision' in p) || p.sendDecision !== 'DO_NOT_SEND')) return false
      return true
    })
  }, [members, analysis, clientFilter, segmentFilter, scored.length, budgetShare])

  const pageCount = Math.max(1, Math.ceil(displayedMembers.length / pageSize))
  const currentPage = Math.min(page, pageCount)
  const pagedMembers = displayedMembers.slice((currentPage - 1) * pageSize, currentPage * pageSize)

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
            <span className="brand-text"><strong>Страховые предложения</strong></span>
          </div>
          <details className="methodology-details">
            <summary>О расчёте</summary>
            <div className="methodology-panel">
              <p>{activeTab === 'portfolio'
                ? 'Сравнение покупок за 30 дней по группам клиентов.'
                : 'Прогноз покупки за 30 дней и отбор по рейтингу или порогу модели.'}</p>
              <p>Данные синтетические. Различия не подтверждают причинный эффект.</p>
            </div>
          </details>
        </div>
        <div className="page-heading">
          <div>
                        <h1>{activeTab === 'audience' ? 'Анализ аудитории' : activeTab === 'portfolio' ? 'Анализ продуктов' : 'Карточка клиента'}</h1>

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
                <h2 id="upload-title">Загрузить CSV</h2>
                <p className="card-caption">Столбец <code>client_id</code></p>
              </div>
            </div>
            <form className="upload-form" onSubmit={uploadAudience}>
              <div className="upload-field">
                <label htmlFor="audience-file">Файл клиентов</label>
                <input id="audience-file" type="file" accept=".csv,text/csv"
                  disabled={audienceLoading} onChange={(event: ChangeEvent<HTMLInputElement>) => {
                    setCsvFile(event.target.files?.[0] ?? null)
                    setAudience(null); setMembers([]); setAnalysis(null)
                    setClientFilter(''); setSegmentFilter('all'); setBudgetShare(10); setPage(1)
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
              <div className="audience-upload-status">
                <strong>{audience.filename}</strong>
                <span>Найдено {audience.foundCount.toLocaleString('ru-RU')} из {audience.uniqueClientCount.toLocaleString('ru-RU')}
                  {audience.notFoundCount ? ` · Не найдено ${audience.notFoundCount.toLocaleString('ru-RU')}` : ''}</span>
                <button type="button" className="table-action" onClick={() => setActiveTab('portfolio')}>Анализ продуктов</button>
              </div>
              <section className="panel" aria-labelledby="analyze-title">
                <div className="section-heading analysis-head">
                  <div><h2 id="analyze-title">Прогноз покупки</h2></div>
                  <button type="button" className="primary-button" onClick={() => void analyzeAudience()} disabled={analyzing || audience.foundCount === 0}>
                    {analyzing ? 'Рассчитываем…' : analysis ? 'Пересчитать прогнозы' : 'Рассчитать прогнозы'}
                  </button>
                </div>
                {analysisError && <p className="error" role="alert">{analysisError}</p>}
                {analyzing && <p className="hint" role="status">Выполняется расчёт…</p>}
              </section>
              {analysis?.mode === 'ML' && (
                <BudgetPlanner
                  clients={scored}
                  modelInfo={analysis.modelInfo}
                  snapshotFrom={analysis.snapshotFrom}
                  snapshotTo={analysis.snapshotTo}
                  share={budgetShare}
                  onShareChange={(share) => { setBudgetShare(share); setPage(1) }}
                  onExport={(selected, share) => exportCsv(`audience-top${share}-${analysis.audienceId.slice(0, 8)}.csv`, selected as AudiencePrediction[])}
                />
              )}
              <section className="panel table-panel" aria-labelledby="audience-list-title">
                <div className="section-heading table-heading">
                  <div><h2 id="audience-list-title">Клиенты</h2><p className="card-caption">{displayedMembers.length} из {analysis?.predictions.length ?? members.length}</p></div>
                  <div className="export-actions">
                    <button type="button" className="secondary-button" disabled={!analysis || !displayedMembers.length} onClick={exportFiltered}>Скачать таблицу</button>
                  </div>
                </div>
                <div className="table-filters">
                  <div className="filter-item filter-search"><label htmlFor="client-filter">Поиск по ID</label><input id="client-filter" value={clientFilter} onChange={(e: ChangeEvent<HTMLInputElement>) => {setClientFilter(e.target.value);setPage(1)}} placeholder="Например, SYN_C000…" /></div>
                  <div className="filter-item"><label htmlFor="segment-filter">Группа</label><select id="segment-filter" value={segmentFilter} onChange={(e: ChangeEvent<HTMLSelectElement>) => {setSegmentFilter(e.target.value);setPage(1)}}>
                    <option value="all">Все клиенты</option>
                    {analysis?.mode === 'ML' && <option value="budget">Выбранные {budgetShare}%</option>}
                    {analysis?.modelInfo && <><option value="send">Слать</option><option value="no-send">Не слать</option></>}
                    <option value="missing">Без данных</option>
                  </select></div>
                  <button className="reset-button" type="button" onClick={() => {setClientFilter('');setSegmentFilter('all');setPage(1)}}>Сбросить</button>
                </div>
                <div className="audience-table-wrapper">
                  <table className="audience-table">
                    <thead><tr><th scope="col">Ранг</th><th scope="col">Клиент</th><th scope="col">Вероятность покупки</th><th scope="col">Топ-10%</th><th scope="col">Слать / не слать</th><th scope="col">Данные</th><th scope="col"><span className="sr-only">Действие</span></th></tr></thead>
                    <tbody>
                      {pagedMembers.map((member) => <tr key={member.clientId} className={'isTop10' in member && member.isTop10 ? 'priority-row' : ''}>
                        <td className="rank-cell">{'rank' in member ? member.rank ?? '—' : '—'}</td>
                        <td className="client-id-cell">{member.clientId}</td>
                        <td className="numeric-cell">{'probability' in member && safeProbability(member.probability) ? percent(member.probability) : '—'}</td>
                        <td>{'isTop10' in member && member.isTop10 ? <span className="tag tag-priority">Да</span> : 'probability' in member && member.probability != null ? '—' : '—'}</td>
                        <td>{'sendDecision' in member && member.sendDecision === 'SEND' ? <span className="tag tag-send">Слать</span> : 'sendDecision' in member && member.sendDecision === 'DO_NOT_SEND' ? <span className="tag tag-neutral">Не слать</span> : <span className="muted">—</span>}</td>
                        <td><span className={`status-inline ${member.status === 'FOUND' ? 'status-found' : 'status-missing'}`}>{member.status === 'FOUND' ? 'Найден' : 'Не найден'}</span></td>
                        <td>{member.status === 'FOUND' ? <button type="button" className="table-action" onClick={() => openClient(member.clientId)}>Подробнее <span aria-hidden="true">↗</span></button> : '—'}</td>
                      </tr>)}
                      {!displayedMembers.length && <tr><td colSpan={7} className="table-empty">Клиенты по выбранным фильтрам не найдены.</td></tr>}
                    </tbody>
                  </table>
                </div>
                <div className="table-footer"><span>Показано {displayedMembers.length ? (currentPage-1)*pageSize+1 : 0}–{Math.min(currentPage*pageSize,displayedMembers.length)} из {displayedMembers.length}</span>
                  <div className="page-controls"><button type="button" disabled={currentPage <= 1} onClick={() => setPage(currentPage - 1)}>← Назад</button><span>{currentPage} / {pageCount}</span><button type="button" disabled={currentPage >= pageCount} onClick={() => setPage(currentPage + 1)}>Вперёд →</button></div>
                </div>
              </section>
            </>
          ) : <section className="empty-board" aria-label="Начало работы">
            <h2>Нет загруженной аудитории</h2>
            <p>Загрузите CSV с идентификаторами клиентов.</p>
          </section>}
        </div>
      ) : (
        <div className="client-workspace">
          <section className="panel" aria-labelledby="search-title">
            <div className="section-heading"><div><p className="overline">ПОИСК КЛИЕНТА</p><h2 id="search-title">Карточка и индивидуальный прогноз</h2></div></div>
            <form onSubmit={findClient}><label htmlFor="client-id">ID клиента</label><div className="search-row">
              <input id="client-id" placeholder="SYN_C0006672" value={clientId} maxLength={100} autoComplete="off" disabled={loading} required
                onChange={(event: ChangeEvent<HTMLInputElement>) => {setClientId(event.target.value);setClient(null);setError('');setClientPrediction(null);setClientPredictionError('');setClientExplanation(null);setExplanationError('')}}/>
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
              <section className="panel"><h2>Коммуникации</h2>
                <div className="client-metrics"><div className="client-metric"><strong>{client.communications?.oncoPushes30d ?? '—'}</strong><span>Пушей онко · 30 дней</span></div><div className="client-metric"><strong>{client.communications?.allProductPushes7d ?? '—'}</strong><span>Все пуши · 7 дней</span></div><div className="client-metric"><strong>{client.communications?.allProductPushes30d ?? '—'}</strong><span>Все пуши · 30 дней</span></div></div>
                <dl className="details-grid"><Field label="Дней с пуша онко" value={client.communications?.daysSinceOncoPush}/><Field label="Дней с пуша ДМС" value={client.communications?.daysSinceDmsPush}/><Field label="Открытия · 180 дней" value={percent(client.communications?.openRate180d)}/><Field label="CTR · 180 дней" value={percent(client.communications?.ctr180d)}/><Field label="Предыдущий продукт" value={client.communications?.previousPushProduct}/></dl>
              </section>
              <section className="panel"><h2>Расходы</h2><dl className="details-grid"><Field label="Медицинские траты · 90 дней" value={money(client.spending?.medicalSpend90d)}/><Field label="Аптеки · 90 дней" value={money(client.spending?.pharmacySpend90d)}/><Field label="Средние месячные траты" value={money(client.spending?.avgMonthlySpend)}/></dl></section>
            </div>
            <aside><section className="panel prediction-panel"><p className="overline">МОДЕЛЬ / 30 ДНЕЙ</p><h2>Прогноз покупки</h2><div className="prediction-number">{shownPrediction?.probability != null ? percent(shownPrediction.probability) : '—'}</div>
              <p className="prediction-subtitle">{shownPrediction ? segmentName[shownPrediction.segment] : 'Расчёт ещё не выполнен'}</p>
              <div className="prediction-rule"/>
              {shownPrediction?.sendDecision && <div className="prediction-decision">
                <span>По порогу модели</span>
                <strong className={shownPrediction.sendDecision === 'SEND' ? 'decision-send' : ''}>{shownPrediction.sendDecision === 'SEND' ? 'Слать' : 'Не слать'}</strong>
              </div>}
              {clientModelInfo && <div className="prediction-meta">
                <span>{clientModelInfo.modelVersion}</span>
                <span>Порог {percent(clientModelInfo.threshold)}</span>
                <span>Данные {client.asOfAt.slice(0, 10)}</span>
              </div>}
              <button className="primary-button full-width" type="button" onClick={() => void predictClient()} disabled={clientPredicting}>{clientPredicting ? 'Рассчитываем…' : shownPrediction ? 'Пересчитать' : 'Рассчитать прогноз'}</button>
              {clientPredictionError && <p className="error" role="alert">{clientPredictionError}</p>}
              {shownPrediction && analysis?.mode !== 'MOCK' && clientPrediction?.mode !== 'MOCK' && <>
                <button className="secondary-button full-width explanation-button" type="button" onClick={() => void explainClient()} disabled={explaining || clientPredicting}>
                  {explaining ? 'Объясняем прогноз…' : 'Почему такой прогноз?'}
                </button>
                {explanationError && <p className="error" role="alert">{explanationError}</p>}
                {clientExplanation?.clientId === client.clientId && <div className="client-explanation">
                  <h3>Три главных фактора для этого клиента</h3>
                  <ul className="explanation-list">
                    {clientExplanation.topFeatures.map((feature) => <li key={feature.name}>
                      <span className="explanation-label">{feature.name}<small>У клиента: {formatExplanationValue(feature.name, feature.value)}</small></span>
                      <strong className={feature.direction === 'UP' ? 'explanation-up' : 'explanation-down'}>
                        {feature.contribution >= 0 ? '+' : '−'}{(Math.abs(feature.contribution) * 100).toLocaleString('ru-RU', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} п.п.
                      </strong>
                    </li>)}
                  </ul>
                  <p className="hint">Приближённый вклад в вероятность относительно профилей обучающей выборки. Не причинный эффект.</p>
                </div>}
              </>}
            </section></aside>
          </div> : !loading && !error ? <div className="empty-board"><h2>Найдите клиента</h2><p>Введите идентификатор или перейдите из таблицы аудитории.</p></div> : null}
        </div>
      )}
    </main>
  )
}

export default App

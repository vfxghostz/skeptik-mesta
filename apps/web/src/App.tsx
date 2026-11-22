import {
  isPlannerPoint, plannerBusinessTypes, plannerScales, plannerZones,
  type PlannerBusinessId, type PlannerResult, type PlannerScale, type PlannerZoneId, type Position,
} from "@skeptik/core"
import clsx from "clsx"
import {
  ArrowRight, ArrowUp, ArrowUpRight, CalendarDays, Check, CircleHelp, FileText,
  Fingerprint, Layers3, LocateFixed, MapPin, Printer, ScanLine, TriangleAlert,
} from "lucide-react"
import { useEffect, useRef, useState, type FormEvent, type RefObject } from "react"
import { PlannerMap } from "./components/PlannerMap"
import { Button, Dialog } from "./components/ui"
import { PlannerRequestError, requestPlanner } from "./plannerApi"
import "./planner.css"

declare const __GETLAYERS_ATMOSPHERE__: boolean

const maximumDescriptionLength = 600
const noEvents: PlannerResult["events"] = []
const dateFormat = new Intl.DateTimeFormat("ru-RU", { dateStyle: "long", timeZone: "UTC" })
const factorStatus = {
  flag: { label: "Риск", icon: TriangleAlert },
  observed: { label: "По данным", icon: Check },
  modeled: { label: "Расчёт", icon: Layers3 },
  "needs-check": { label: "Нужно проверить", icon: CircleHelp },
}

function readableDate(value?: string) {
  if (!value) return null
  const parsed = new Date(value)
  return Number.isFinite(parsed.getTime()) ? dateFormat.format(parsed) : value
}

function Hero() {
  const [reducedMotion, setReducedMotion] = useState(() => window.matchMedia("(prefers-reduced-motion: reduce)").matches)
  useEffect(() => {
    const query = window.matchMedia("(prefers-reduced-motion: reduce)")
    const change = () => setReducedMotion(query.matches)
    query.addEventListener("change", change)
    return () => query.removeEventListener("change", change)
  }, [])

  return (
    <section className="hero" aria-labelledby="page-title">
      <div className="hero-landscape" aria-hidden>
        {__GETLAYERS_ATMOSPHERE__ && !reducedMotion ? (
          <iframe className="hero-atmosphere" src={`${import.meta.env.BASE_URL}getlayers/atmosphere.html`}
            title="Фоновая анимация GetLayers" tabIndex={-1} sandbox="allow-scripts" />
        ) : null}
        <div className="hero-graticule" />
      </div>
      <div className="site-width hero-inner">
        <div className="hero-copy">
          <h1 id="page-title">Проверьте точку<br /> до аренды</h1>
          <p className="hero-lead">Опишите бизнес и укажите место. Посмотрим, какие риски района могут иметь значение для вашего формата.</p>
        </div>
      </div>
    </section>
  )
}

function SourceLink({ source }: { source: PlannerResult["sources"][number] }) {
  const date = readableDate(source.date)
  return (
    <a className="planner-source" href={source.url} target="_blank" rel="noreferrer">
      <FileText size={17} aria-hidden />
      <span><strong>{source.title}</strong>{date ? <small>{date}</small> : null}</span>
      <ArrowUpRight size={16} aria-hidden />
    </a>
  )
}

function Report({ result, mode, activeYear, events, heading }: {
  result: PlannerResult
  mode: "server" | "offline"
  activeYear: number | null
  events: PlannerResult["events"]
  heading: RefObject<HTMLHeadingElement | null>
}) {
  const criticalCount = result.factors.filter(factor => factor.status === "flag" && factor.critical).length
  const sources = new Map(result.sources.map(source => [source.id, source]))

  return (
    <section className="planner-report" id="planner-report" aria-labelledby="planner-report-title">
      <div className="planner-report-top">
        <div>
          <p className="planner-report-context">{result.businessLabel} · {result.scaleKm} × {result.scaleKm} км</p>
          <h2 id="planner-report-title" ref={heading} tabIndex={-1}>Разбор точки</h2>
          <p className="planner-report-mode">
            {mode === "offline" ? "Расчёт на сохранённых данных" : "Расчёт сервера"}
            {criticalCount ? ` · Критических рисков: ${criticalCount}` : ""}
          </p>
        </div>
        <div className="planner-report-controls">
          <a href="#planner-map-title" className="button button--outline"><ArrowUp size={16} aria-hidden /> К карте</a>
          <Button onClick={() => window.print()}><Printer size={17} aria-hidden /> PDF</Button>
        </div>
      </div>

      {result.assistant ? (
        <div className="planner-model-summary">
          <Fingerprint size={18} aria-hidden />
          <div><h3>Пояснение Gemini</h3><p>{result.assistant.summary}</p></div>
        </div>
      ) : null}

      <div className="planner-report-columns">
        <div>
          <h3 className="planner-report-subhead">Что влияет на точку</h3>
          <ul className="planner-factors">
            {result.factors.map(factor => {
              const status = factorStatus[factor.status]
              const Icon = status.icon
              const source = factor.sourceId ? sources.get(factor.sourceId) : undefined
              return (
                <li key={factor.id} className={clsx("planner-factor", `planner-factor--${factor.status}`)}>
                  <div className="planner-factor-icon"><Icon size={17} aria-hidden /></div>
                  <div className="planner-factor-copy">
                    <div className="planner-factor-title">
                      <h4>{factor.label}</h4>
                      {factor.critical ? <span>Критичное условие</span> : null}
                    </div>
                    <p>{factor.detail}</p>
                    {source ? <a href={source.url} rel="noreferrer" target="_blank">Открыть источник <ArrowUpRight size={13} aria-hidden /></a> : null}
                  </div>
                  <div className="planner-factor-value"><strong>{factor.value}</strong><small>{status.label}</small></div>
                </li>
              )
            })}
          </ul>
        </div>
        <aside>
          <h3 className="planner-report-subhead">События района{activeYear ? ` · ${activeYear}` : ""}</h3>
          {events.length ? (
            <ol className="planner-events">
              {events.map(event => (
                <li key={event.id}>
                  <span>{event.year ? `${event.year} · ` : ""}{event.status === "official" ? "Опубликовано" : "План"}</span>
                  <h4>{event.title}</h4>
                  <p>{event.detail}</p>
                  {sources.get(event.sourceId) ? <a href={sources.get(event.sourceId)?.url} rel="noreferrer" target="_blank">Документ <ArrowUpRight size={13} aria-hidden /></a> : null}
                </li>
              ))}
            </ol>
          ) : <p className="planner-report-empty">Для выбранного периода в наборе данных нет событий.</p>}
          <h3 className="planner-report-subhead planner-source-heading">Источники</h3>
          <div className="planner-sources">{result.sources.map(source => <SourceLink key={source.id} source={source} />)}</div>
        </aside>
      </div>
    </section>
  )
}

export function App() {
  const [description, setDescription] = useState("")
  const [zoneId, setZoneId] = useState<PlannerZoneId | "">("")
  const [point, setPoint] = useState<Position | null>(null)
  const [scaleKm, setScaleKm] = useState<PlannerScale | null>(null)
  const [businessTypeId, setBusinessTypeId] = useState<PlannerBusinessId | "">("")
  const [latitudeText, setLatitudeText] = useState("")
  const [longitudeText, setLongitudeText] = useState("")
  const [year, setYear] = useState<number | null>(null)
  const [reply, setReply] = useState<{ result: PlannerResult; mode: "server" | "offline" } | null>(null)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState("")
  const [pointError, setPointError] = useState("")
  const [methodOpen, setMethodOpen] = useState(false)
  const businessSelect = useRef<HTMLSelectElement>(null)
  const descriptionField = useRef<HTMLTextAreaElement>(null)
  const reportHeading = useRef<HTMLHeadingElement>(null)
  const methodButton = useRef<HTMLButtonElement>(null)
  const request = useRef<AbortController | null>(null)
  const zone = plannerZones.find(item => item.id === zoneId) ?? null
  const activeEvents = reply?.result.events.filter(event => !year || event.year === year) ?? noEvents
  const years = [...new Set([...(zone?.years ?? []), ...(reply?.result.events.flatMap(event => event.year ? [event.year] : []) ?? [])])].sort((first, second) => first - second)

  useEffect(() => () => request.current?.abort(), [])

  function clearAnalysis() {
    request.current?.abort()
    request.current = null
    setReply(null)
    setError("")
    setPending(false)
    setYear(null)
  }

  function selectZone(value: string) {
    const selected = plannerZones.find(item => item.id === value)
    clearAnalysis()
    setZoneId(selected?.id ?? "")
    setPoint(null)
    setScaleKm(null)
    setLatitudeText("")
    setLongitudeText("")
    setPointError("")
  }

  function placePoint(position: Position) {
    const selected: Position = [Number(position[0].toFixed(6)), Number(position[1].toFixed(6))]
    if (!zone || !isPlannerPoint(zone.id, selected)) {
      setPointError("Выберите точку внутри зоны анализа.")
      return
    }
    clearAnalysis()
    setPoint(selected)
    setLongitudeText(selected[0].toFixed(6))
    setLatitudeText(selected[1].toFixed(6))
    setPointError("")
  }

  function readCoordinates() {
    const longitude = Number(longitudeText.replace(",", "."))
    const latitude = Number(latitudeText.replace(",", "."))
    if (!longitudeText.trim() || !latitudeText.trim() || !Number.isFinite(longitude) || !Number.isFinite(latitude)) {
      setPointError("Введите широту и долготу в десятичных градусах.")
      return
    }
    placePoint([longitude, latitude])
  }

  async function analyze(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!zone || !point || !scaleKm || !description.trim() || request.current) return
    const active = new AbortController()
    request.current = active
    setError("")
    setReply(null)
    setPending(true)
    try {
      const response = await requestPlanner({
        description: description.trim(),
        zoneId: zone.id,
        point,
        scaleKm,
        ...(businessTypeId ? { businessTypeId } : {}),
      }, active.signal)
      if (!active.signal.aborted) {
        setReply(response)
        setYear(null)
        window.requestAnimationFrame(() => reportHeading.current?.focus())
      }
    } catch (issue) {
      if (!active.signal.aborted) {
        setError(issue instanceof Error ? issue.message : "Анализ не завершился. Попробуйте снова.")
        if (issue instanceof PlannerRequestError && issue.code === "choose-business-type") businessSelect.current?.focus()
        if (issue instanceof PlannerRequestError && issue.code === "clarify-business") descriptionField.current?.focus()
      }
    } finally {
      if (request.current === active) {
        request.current = null
        setPending(false)
      }
    }
  }

  const canAnalyze = !!point && !!zone && !!scaleKm && !!description.trim()
  return (
    <>
      <header className="page-header">
        <div className="site-width header-inner">
          <a className="brand" href="#page-title">
            <span className="brand-mark"><ScanLine size={21} strokeWidth={1.7} aria-hidden /></span>
            Скептик места
          </a>
          <Button ref={methodButton} variant="ghost" className="method-button" onClick={() => setMethodOpen(true)}>Методика <ArrowUpRight size={15} aria-hidden /></Button>
        </div>
      </header>
      <main>
        <Hero />
        <div className="site-width planner-workspace">
          <section className="workbench planner-workbench" aria-labelledby="planner-map-title">
            <div className="scenario-main">
              <div className="map-toolbar planner-map-toolbar">
                <div>
                  <h2 id="planner-map-title">Карта района</h2>
                  {zone ? <p>{zone.city} · {zone.name}</p> : null}
                </div>
                <div className="planner-location">
                  <label htmlFor="planner-zone">Зона анализа</label>
                  <select id="planner-zone" value={zoneId} onChange={event => selectZone(event.currentTarget.value)}>
                    <option value="">Выберите зону</option>
                    {plannerZones.map(zone => <option key={zone.id} value={zone.id}>{zone.city} · {zone.name}</option>)}
                  </select>
                </div>
              </div>
              <PlannerMap zone={zone} point={point} scaleKm={scaleKm} events={activeEvents} onPointChange={placePoint} />
              {reply && years.length ? (
                <div className="planner-time-layer">
                  <div className="planner-year">
                    <label htmlFor="planner-event-year"><CalendarDays size={15} aria-hidden /> Год события</label>
                    <select id="planner-event-year" value={year ?? ""} onChange={event => setYear(event.currentTarget.value ? Number(event.currentTarget.value) : null)}>
                      <option value="">Все годы</option>
                      {years.map(value => <option key={value} value={value}>{value}</option>)}
                    </select>
                  </div>
                  <a href="#planner-report">К отчёту <ArrowRight size={14} aria-hidden /></a>
                </div>
              ) : null}
              {zone ? (
                <div className="planner-coordinates">
                  <details>
                    <summary><LocateFixed size={15} aria-hidden /> Ввести координаты</summary>
                    <div className="planner-coordinate-fields">
                      <label>Широта<input type="text" inputMode="decimal" placeholder="Широта" value={latitudeText}
                        onChange={event => setLatitudeText(event.currentTarget.value)} /></label>
                      <label>Долгота<input type="text" inputMode="decimal" placeholder="Долгота" value={longitudeText}
                        onChange={event => setLongitudeText(event.currentTarget.value)} /></label>
                      <Button variant="outline" onClick={readCoordinates}>Поставить точку</Button>
                    </div>
                  </details>
                  {pointError ? <p className="planner-error" role="alert">{pointError}</p> : null}
                  {point ? <p className="planner-point-live" role="status"><MapPin size={15} aria-hidden /> {point[1].toFixed(5)}, {point[0].toFixed(5)}</p> : null}
                </div>
              ) : null}
            </div>

            <form className="planner-form" onSubmit={analyze} aria-label="Ввод для анализа">
              <h2>О вашем бизнесе</h2>
              <div className="planner-description">
                <label htmlFor="business-description">Описание бизнеса</label>
                <textarea id="business-description" ref={descriptionField} required maxLength={maximumDescriptionLength}
                  placeholder="Опишите формат, покупателей и важные условия" value={description} onChange={event => {
                    clearAnalysis()
                    setDescription(event.currentTarget.value)
                  }} />
                <span>{description.length} / {maximumDescriptionLength}</span>
              </div>
              <div className="planner-business-select">
                <label htmlFor="planner-business-type">Тип бизнеса</label>
                <select id="planner-business-type" ref={businessSelect} value={businessTypeId} onChange={event => {
                  clearAnalysis()
                  setBusinessTypeId(plannerBusinessTypes.find(type => type.id === event.currentTarget.value)?.id ?? "")
                }}>
                  <option value="">Выберите или оставьте для определения</option>
                  {plannerBusinessTypes.map(type => <option key={type.id} value={type.id}>{type.label}</option>)}
                </select>
              </div>
              {point ? (
                <fieldset className="planner-scale">
                  <legend>Размер зоны анализа</legend>
                  <div>
                    {plannerScales.map(scale => (
                      <label key={scale}>
                        <input type="radio" name="zone-scale" value={scale} checked={scaleKm === scale} onChange={() => {
                          clearAnalysis()
                          setScaleKm(scale)
                        }} /><span>{scale} × {scale} км</span>
                      </label>
                    ))}
                  </div>
                </fieldset>
              ) : null}
              <Button variant="solid" type="submit" className="planner-submit" disabled={!canAnalyze || pending}>
                {pending ? "Анализируем…" : "Проверить точку"} <ArrowRight size={17} aria-hidden />
              </Button>
              {error ? <p className="planner-error" role="alert">{error}</p> : null}
              {pending ? <p className="planner-form-hint" role="status">Сверяем параметры с данными района.</p> : null}
              {!pending && !error && !canAnalyze ? (
                <p className="planner-form-hint">Для расчёта нужны описание, зона, точка на карте и масштаб.</p>
              ) : null}
            </form>
          </section>
          {reply ? <Report result={reply.result} mode={reply.mode}
            activeYear={year} events={activeEvents} heading={reportHeading} /> : null}
        </div>
      </main>
      <Dialog open={methodOpen} onOpenChange={open => {
        setMethodOpen(open)
        if (!open) window.requestAnimationFrame(() => methodButton.current?.focus())
      }} title="Как работает разбор" description="Проверка одной точки для указанного бизнеса.">
        <div className="method-content">
          <ol>
            <li>Опишите бизнес и задайте точку на карте, чтобы определить область расчёта.</li>
            <li>Сервис сопоставит ваши условия с доступными данными и отдельно отметит, где требуется проверка на месте.</li>
            <li>Опубликованные события района можно отфильтровать по году и открыть их источники.</li>
          </ol>
        </div>
      </Dialog>
    </>
  )
}

import { scenarioCase, type Assessment, type RiskStatus, type ScenarioKey } from "@skeptik/core"
import clsx from "clsx"
import {
  ArrowRight, ArrowUpRight, Check, ChevronRight, CircleHelp,
  FileText, GitBranch, MapPin, RefreshCw, ScanLine, Sparkles, TriangleAlert,
} from "lucide-react"
import { useEffect, useRef, useState, type FormEvent } from "react"
import { ScenarioMap } from "./components/ScenarioMap"
import { Button, Dialog } from "./components/ui"
import { isStaticDemo, useAssessment } from "./api"

declare const __GETLAYERS_ATMOSPHERE__: boolean

const formatNumber = new Intl.NumberFormat("ru-RU")
const formatDate = new Intl.DateTimeFormat("ru-RU", { dateStyle: "long", timeZone: "UTC" })
const formatDay = new Intl.DateTimeFormat("ru-RU", { day: "numeric", month: "long", timeZone: "UTC" })
const maximumExtraDistance = 400
const riskLabels: Record<RiskStatus, string> = {
  fail: "Критический риск",
  pass: "В пределах порога",
  "needs-check": "Нужна проверка",
}
const caseScenarios: Array<{ key: ScenarioKey; label: string }> = [
  { key: "baseline", label: "До работ" },
  { key: "works", label: "С объездом" },
]

function meters(value: number | null) {
  return value === null ? "Нет расчёта" : `${formatNumber.format(value)} м`
}

function distanceDelta(value: number | null) {
  return value === null ? "Нет расчёта" : `${value > 0 ? "+" : ""}${meters(value)}`
}

function Status({ value }: { value: RiskStatus }) {
  const Icon = value === "fail" ? TriangleAlert : value === "pass" ? Check : CircleHelp
  return <span className={clsx("risk-status", `risk-status--${value}`)}><Icon size={15} aria-hidden />{riskLabels[value]}</span>
}

function Hero() {
  const [reducedMotion, setReducedMotion] = useState(() => window.matchMedia("(prefers-reduced-motion: reduce)").matches)
  useEffect(() => {
    const query = window.matchMedia("(prefers-reduced-motion: reduce)")
    const onChange = () => setReducedMotion(query.matches)
    query.addEventListener("change", onChange)
    return () => query.removeEventListener("change", onChange)
  }, [])

  return (
    <section className="hero" aria-labelledby="page-title">
      <div className="hero-landscape" aria-hidden>
        {__GETLAYERS_ATMOSPHERE__ && !reducedMotion ? (
          <iframe
            className="hero-atmosphere"
            src={`${import.meta.env.BASE_URL}getlayers/atmosphere.html`}
            title="Фоновая анимация GetLayers"
            tabIndex={-1}
            sandbox="allow-scripts"
          />
        ) : null}
        <div className="hero-graticule" />
      </div>
      <div className="site-width hero-inner">
        <div className="hero-copy">
          <p className="hero-location"><MapPin size={15} aria-hidden />{scenarioCase.location}</p>
          <h1 id="page-title">Проверьте точку до аренды</h1>
          <p className="hero-lead">Сравните прямой заезд с объездом и проверьте, выдержит ли точка ваше условие перед арендой.</p>
        </div>
        <div className="hero-event">
          <span>С {formatDay.format(new Date(scenarioCase.source.effectiveDate))}</span>
          <strong>Ограничение на проспекте Алатау</strong>
        </div>
      </div>
    </section>
  )
}

function ScenarioSwitch({ value, onChange }: { value: ScenarioKey; onChange: (scenario: ScenarioKey) => void }) {
  return (
    <div className="scenario-switch" role="group" aria-label="Сценарий дорожного движения">
      {caseScenarios.map(({ key, label }) => (
        <button key={key} type="button" aria-pressed={value === key} onClick={() => onChange(key)}>
          <span className={clsx("route-dot", `route-dot--${key}`)} aria-hidden />
          {label}
        </button>
      ))}
    </div>
  )
}

function RiskPanel({ result, onThreshold, onEvidence, mode }: {
  result: Assessment
  onThreshold: (value: number) => void
  onEvidence: () => void
  mode: ReturnType<typeof useAssessment>["mode"]
}) {
  return (
    <aside className="risk-panel" aria-label="Оценка риска">
      <div className="risk-heading" aria-live="polite">
        <Status value={result.status} />
        <h3>{result.title}</h3>
        <p>{result.summary}</p>
      </div>
      <div className="assessment-origin" role="status" data-mode={mode}>
        <span className="assessment-origin-dot" aria-hidden />
        {mode === "server" ? "Рассчитано сервером" : mode === "checking" ? "Сверяем с сервером" : "Локальный офлайн-расчёт"}
      </div>

      <dl className="distance-grid" aria-label="Расчёт расстояния">
        <div>
          <dt>Длина пути</dt>
          <dd data-testid="route-distance">{meters(result.distanceMeters)}</dd>
        </div>
        <div>
          <dt>К прежнему пути</dt>
          <dd className={result.status === "fail" ? "metric-alarm" : undefined} data-testid="route-delta">
            {distanceDelta(result.extraMeters)}
          </dd>
        </div>
      </dl>

      <div className="threshold-control">
        <div className="threshold-heading">
          <label htmlFor="extra-distance">Допустимое удлинение</label>
          <output htmlFor="extra-distance">{meters(result.maxExtraMeters)}</output>
        </div>
        <input
          id="extra-distance"
          type="range"
          min={0}
          max={maximumExtraDistance}
          step={10}
          value={result.maxExtraMeters}
          aria-valuetext={meters(result.maxExtraMeters)}
          onChange={event => onThreshold(event.currentTarget.valueAsNumber)}
        />
        <div className="threshold-scale" aria-hidden><span>0 м</span><span>{maximumExtraDistance} м</span></div>
      </div>

      <Button className="evidence-button" onClick={onEvidence}>
        <FileText size={17} aria-hidden /> Расчёт и источник <ArrowUpRight size={17} aria-hidden />
      </Button>
    </aside>
  )
}

type SourceCheck = "initial" | "checking" | "verified" | "changed" | "unavailable"

const sourceCheckMessages: Record<SourceCheck, string> = {
  initial: "Сохранённая выдержка доступна офлайн.",
  checking: "Открываем публикацию через сервер.",
  verified: "Публикация доступна. Дата и описание участка совпадают.",
  changed: "Страница доступна. Описание участка или дата требуют ручной сверки.",
  unavailable: "Живая сверка недоступна. Показана сохранённая выдержка.",
}

function SourcePanel() {
  const [status, setStatus] = useState<SourceCheck>("initial")
  const source = scenarioCase.source

  async function check() {
    setStatus("checking")
    try {
      const response = await fetch("/api/cases/alatau/source-check", { signal: AbortSignal.timeout(6_000) })
      const payload: { status?: unknown } = response.ok ? await response.json() : {}
      const result = payload.status
      setStatus(result === "verified" || result === "changed" ? result : "unavailable")
    } catch {
      setStatus("unavailable")
    }
  }

  return (
    <section className="source-panel" aria-labelledby="source-panel-title">
      <div className="source-panel-text">
        <p className="source-panel-meta"><FileText size={15} aria-hidden /> {source.publisher} · {formatDate.format(new Date(source.publishedAt))}</p>
        <h2 id="source-panel-title">Событие из документа</h2>
        <p>{source.fact}</p>
      </div>
      <div className="source-panel-controls">
        <div className="source-actions">
          <a className="button button--outline" href={source.url} rel="noreferrer" target="_blank">Открыть объявление <ArrowUpRight size={15} aria-hidden /></a>
          {!isStaticDemo && (
            <Button variant="ghost" onClick={check} disabled={status === "checking"}>
              <RefreshCw size={15} aria-hidden /> Сверить публикацию
            </Button>
          )}
        </div>
        <p className="source-check-status" data-status={status} role="status">{sourceCheckMessages[status]}</p>
      </div>
    </section>
  )
}

function Evidence({ result }: { result: Assessment }) {
  const source = scenarioCase.source
  return (
    <div className="evidence-content">
      <section aria-labelledby="calculation-title">
        <h3 id="calculation-title">Что посчитано</h3>
        <p>Пути начинаются и заканчиваются в одних и тех же точках. Порог можно изменить вручную.</p>
        <dl className="evidence-metrics">
          <div><dt>До работ</dt><dd>{meters(result.baselineDistanceMeters)}</dd></div>
          <div><dt>В выбранном сценарии</dt><dd>{meters(result.distanceMeters)}</dd></div>
          <div><dt>Допустимое удлинение</dt><dd>{meters(result.maxExtraMeters)}</dd></div>
        </dl>
      </section>
      <section aria-labelledby="source-title">
        <h3 id="source-title">Что подтверждает источник</h3>
        <p className="source-date">{source.publisher} · {formatDate.format(new Date(source.publishedAt))}</p>
        <p>{source.fact}</p>
        <p>{source.scope}</p>
        <div className="source-actions">
          <a className="button button--outline" href={source.url} rel="noreferrer" target="_blank">Объявление <ArrowUpRight size={15} aria-hidden /></a>
          <a className="button button--ghost" href={source.diagramUrl} rel="noreferrer" target="_blank">Схема объезда <ArrowUpRight size={15} aria-hidden /></a>
        </div>
      </section>
      <section aria-labelledby="field-check-title">
        <h3 id="field-check-title">Что проверить на месте</h3>
        <ul>{result.criteria.filter(item => item.status === "needs-check").map(item => (
          <li key={item.id}>{item.summary}</li>
        ))}</ul>
      </section>
    </div>
  )
}

interface AssistantResult {
  status: "live" | "demo"
  model: string | null
  criteria: string[]
  explanation: string
  evidenceIds: string[]
  reason: string | null
}

function Assistant({ result }: { result: Assessment }) {
  const [businessDescription, setBusinessDescription] = useState("Небольшой магазин, куда покупатели заезжают на машине по дороге домой.")
  const [kind, setKind] = useState<"criteria" | "review">("criteria")
  const [pending, setPending] = useState(false)
  const [answer, setAnswer] = useState<AssistantResult | null>(null)
  const [availability, setAvailability] = useState<"checking" | "configured" | "gemini" | "local" | "local-unavailable" | "demo" | "offline">("checking")
  const activeRequest = useRef<AbortController | null>(null)

  useEffect(() => {
    const request = new AbortController()
    void (async () => {
      try {
        const response = await fetch("/api/health", {
          signal: AbortSignal.any([request.signal, AbortSignal.timeout(2_000)]),
        })
        const data: { assistant?: unknown; provider?: unknown } = response.ok ? await response.json() : {}
        if (!request.signal.aborted) {
          setAvailability(data.provider === "local"
            ? data.assistant === "live" ? "local" : "local-unavailable"
            : data.provider === "gemini" ? "gemini" : data.assistant === "live" ? "configured" : data.assistant === "demo" ? "demo" : "offline")
        }
      } catch {
        if (!request.signal.aborted) setAvailability("offline")
      }
    })()
    return () => request.abort()
  }, [])

  useEffect(() => () => activeRequest.current?.abort(), [])

  async function run(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const description = businessDescription.trim()
    if (description.length < 5 || activeRequest.current) return
    const request = new AbortController()
    activeRequest.current = request
    setPending(true)
    setAnswer(null)
    try {
      const response = await fetch("/api/assistant", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kind, businessDescription: description, scenario: result.scenario, maxExtraMeters: result.maxExtraMeters }),
        signal: AbortSignal.any([request.signal, AbortSignal.timeout(availability === "local" || availability === "checking" ? 115_000 : 45_000)]),
      })
      if (!response.ok) throw new Error("Assistant unavailable")
      setAnswer(await response.json() as AssistantResult)
    } catch {
      if (!request.signal.aborted) setAnswer({
        status: "demo",
        model: null,
        criteria: result.criteria.map(item => item.label),
        explanation: result.summary,
        evidenceIds: [scenarioCase.source.id],
        reason: "Сервер помощника недоступен. Показаны критерии текущего примера.",
      })
    } finally {
      activeRequest.current = null
      if (!request.signal.aborted) setPending(false)
    }
  }

  return (
    <div className="assistant">
      <p className="answer-note" role="status">
        {availability === "checking" ? "Проверяем подключение помощника." :
          availability === "configured" ? "Ключ OpenAI настроен. Модель вызывается по кнопке." :
          availability === "gemini" ? "Описание будет отправлено в Gemini по кнопке. Адрес и контактные данные не нужны." :
          availability === "local" ? "Qwen работает на этом компьютере. Описание бизнеса обрабатывается локально." :
          availability === "local-unavailable" ? "Локальная модель ещё запускается или недоступна. Доступен расчёт кейса." :
          availability === "demo" ? "Ключ OpenAI отсутствует. Доступны критерии из локального кейса." :
          "Помощник работает с локальным кейсом. Сервер недоступен."}
      </p>
      <form onSubmit={run}>
        <label htmlFor="business-description">Как работает ваш бизнес</label>
        <textarea id="business-description" rows={3} minLength={5} maxLength={600}
          required value={businessDescription} onChange={event => setBusinessDescription(event.currentTarget.value)} />
        <fieldset className="assistant-mode">
          <legend className="sr-only">Что поручить помощнику</legend>
          <label><input type="radio" name="assistant-mode" checked={kind === "criteria"} onChange={() => setKind("criteria")} /> Предложить критерии</label>
          <label><input type="radio" name="assistant-mode" checked={kind === "review"} onChange={() => setKind("review")} /> Проверить вывод</label>
        </fieldset>
        <Button type="submit" variant="solid" disabled={pending || businessDescription.trim().length < 5}>
          <Sparkles size={16} aria-hidden />{pending ? "Готовим ответ…" : "Получить разбор"}
        </Button>
      </form>
      <div aria-live="polite" aria-busy={pending}>
        {answer ? (
          <section className="assistant-output" aria-label="Ответ помощника">
            <h3>{answer.status === "live" ? answer.model || "Ответ модели" : "Локальный разбор"}</h3>
            {answer.reason ? <p className="answer-note">{answer.reason}</p> : null}
            <p>{answer.explanation}</p>
            {answer.criteria.length ? <ul>{answer.criteria.map((criterion, index) => <li key={index}>{criterion}</li>)}</ul> : null}
            {answer.evidenceIds.includes(scenarioCase.source.id) ? (
              <a href={scenarioCase.source.url} rel="noreferrer" target="_blank">
                Объявление акимата <ArrowUpRight size={14} aria-hidden />
              </a>
            ) : null}
          </section>
        ) : null}
      </div>
    </div>
  )
}

export function App() {
  const [scenario, setScenario] = useState<ScenarioKey>("works")
  const [maxExtraMeters, setMaxExtraMeters] = useState(scenarioCase.defaultMaxExtraMeters)
  const [modal, setModal] = useState<"evidence" | "method" | "assistant" | null>(null)
  const previousFocus = useRef<HTMLElement | null>(null)
  const { result, mode } = useAssessment(scenario, maxExtraMeters)

  function openModal(value: "evidence" | "method" | "assistant") {
    previousFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
    setModal(value)
  }

  function handleDialog(open: boolean) {
    if (!open) {
      setModal(null)
      window.requestAnimationFrame(() => previousFocus.current?.focus())
    }
  }

  return (
    <>
      <header className="page-header">
        <div className="site-width header-inner">
          <a className="brand" href="#page-title">
            <span className="brand-mark"><ScanLine size={21} strokeWidth={1.7} aria-hidden /></span>
            Скептик места
          </a>
          <Button variant="ghost" className="method-button" onClick={() => openModal("method")}>Методика <ArrowUpRight size={15} aria-hidden /></Button>
        </div>
      </header>

      <main>
        <Hero />
        <div className="site-width workspace">
          <section id="scenario" className="workbench" aria-labelledby="scenario-title">
            <div className="scenario-main">
              <div className="map-toolbar">
                <div>
                  <p className="map-context"><GitBranch size={14} aria-hidden /> Демонстрационный кейс</p>
                  <h2 id="scenario-title">{scenarioCase.title}</h2>
                </div>
                <ScenarioSwitch value={scenario} onChange={setScenario} />
              </div>
              <ScenarioMap scenario={scenario} route={result.route} onEvidence={() => openModal("evidence")} />
              <div className="map-legend" aria-label="Условные обозначения карты">
                <span><i className="legend-line legend-line--baseline" aria-hidden /> Прежний путь</span>
                {scenario === "works" ? (
                  <>
                    <span><i className="legend-line legend-line--detour" aria-hidden /> Объезд</span>
                    <span><i className="legend-line legend-line--closure" aria-hidden /> Участок работ</span>
                  </>
                ) : null}
              </div>
            </div>
            <RiskPanel result={result} mode={mode} onThreshold={setMaxExtraMeters} onEvidence={() => openModal("evidence")} />
          </section>

          <SourcePanel />

          <section className="after-scene" aria-labelledby="check-heading">
            <div>
              <h2 id="check-heading">Что проверить перед арендой</h2>
              <p>Уточните, можно ли повернуть к входу и остановиться рядом. Если заезд важен в определённые часы, проверьте поток на месте.</p>
            </div>
            {!isStaticDemo && (
              <Button className="assistant-trigger" onClick={() => openModal("assistant")}>
                <Sparkles size={17} aria-hidden /> Настроить под бизнес <ArrowRight size={16} aria-hidden />
              </Button>
            )}
          </section>

          <footer className="page-footer">
            <span>Условный магазин. Маршруты и порог заданы для демонстрации.</span>
            <button type="button" onClick={() => openModal("evidence")}>Источники <ChevronRight size={15} aria-hidden /></button>
          </footer>
        </div>
      </main>

      <Dialog open={modal === "evidence"} onOpenChange={handleDialog} title="Расчёт и источник"
        description="Условия сценария, документ и проверки на месте">
        <Evidence result={result} />
      </Dialog>
      <Dialog open={modal === "method"} onOpenChange={handleDialog} title="Как мы проверяем точку"
        description="Пример на ограничении движения в Алматы">
        <div className="method-content">
          <ol>
            <li><strong>Условие владельца.</strong> Сколько лишних метров на заезде допустимо для его бизнеса.</li>
            <li><strong>Событие из документа.</strong> Акимат изменил схему движения на время строительства станции.</li>
            <li><strong>Сопоставление.</strong> Код сравнивает длину двух маршрутов и показывает риск, если порог превышен.</li>
          </ol>
          <h3>Допущения кейса</h3>
          <ul>{scenarioCase.assumptions.map(assumption => <li key={assumption}>{assumption}</li>)}</ul>
        </div>
      </Dialog>
      {!isStaticDemo && (
        <Dialog open={modal === "assistant"} onOpenChange={handleDialog} title="Настроить под бизнес"
          description="Помощник предлагает вопросы для оценки точки. Расчёт расстояния остаётся привязан к выбранному сценарию.">
          <Assistant result={result} />
        </Dialog>
      )}
    </>
  )
}

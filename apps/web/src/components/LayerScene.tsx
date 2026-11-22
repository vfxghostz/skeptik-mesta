import type { PlannerLayer, PlannerResult, PlannerZone } from "@skeptik/core"
import clsx from "clsx"
import {
  ArrowUpRight, ChevronDown, Crosshair, FileText, Layers3, Pause, Pencil,
  Play, RotateCcw,
} from "lucide-react"
import { useEffect, useMemo, useState, type CSSProperties } from "react"
import { PlannerMap, type AtlasFeature } from "./PlannerMap"
import { Button } from "./ui"

const maximumVisible = 5
const statusNames: Record<PlannerLayer["status"], string> = {
  fact: "Данные",
  model: "Расчётная схема",
  plan: "План",
  "needs-check": "Нужна проверка",
}

function orderedLayers(result: PlannerResult) {
  const available = new Map(result.layers.map(layer => [layer.id, layer]))
  const ordered: PlannerLayer[] = []
  for (const id of result.assistant?.layerIds ?? []) {
    const layer = available.get(id)
    if (layer) {
      ordered.push(layer)
      available.delete(id)
    }
  }
  const drawable = [...available.values()].filter(layer => layer.features.features.length)
  const other = [...available.values()].filter(layer => !layer.features.features.length)
  return [...ordered, ...drawable, ...other]
}

function mapFeatures(layers: PlannerLayer[], shown: string[], year: number): AtlasFeature[] {
  return layers.filter(layer => shown.includes(layer.id)).flatMap(layer =>
    layer.features.features.flatMap((feature, index) => {
      const properties = feature.properties
      if ((properties.year && properties.year > year) || (properties.endYear && year > properties.endYear)) return []
      return [{
        id: `${layer.id}:${index}`,
        layerId: layer.id,
        geometry: feature.geometry,
        label: properties.label,
        detail: properties.detail,
        sourceId: properties.sourceId ?? layer.sourceId,
        year: properties.year,
        style: properties.style,
        color: layer.color,
        status: layer.status,
      }]
    }),
  )
}

function layerColor(color: string): CSSProperties {
  return { "--layer-ink": color } as CSSProperties
}

export function LayerScene({ result, zone, onEdit, reportOpen, onReport, mode }: {
  result: PlannerResult
  zone: PlannerZone
  onEdit: () => void
  reportOpen: boolean
  onReport: () => void
  mode: "server" | "offline"
}) {
  const layers = useMemo(() => orderedLayers(result), [result])
  const firstForecast = result.forecasts.find(f => f.id === result.assistant?.forecastId) ?? result.forecasts[0]
  const [forecastId, setForecastId] = useState(firstForecast?.id)
  const forecast = result.forecasts.find(item => item.id === forecastId)
  const years = useMemo(() => [...new Set([
    zone.years[0],
    ...result.forecasts.flatMap(item => item.points.flatMap((point, index, list) =>
      index === 0 || point.value !== list[index - 1].value ? [point.year] : [])),
    ...layers.flatMap(layer => layer.features.features.flatMap(feature => feature.properties.year ? [feature.properties.year] : [])),
  ])].filter(year => year >= zone.years[0]).sort((a, b) => a - b), [zone, result.forecasts, layers])
  const ordered = firstForecast ? [...layers.filter(l => l.id === firstForecast.layerId), ...layers.filter(l => l.id !== firstForecast.layerId)] : layers
  const primary = ordered.slice(0, Math.min(maximumVisible, result.assistant?.layerIds?.length || 3))
  const extra = ordered.slice(primary.length)
  const [shown, setShown] = useState(() => primary.map(layer => layer.id))
  const [activeLayerId, setActiveLayerId] = useState(primary[0]?.id)
  const [featureId, setFeatureId] = useState<string>()
  const [yearIndex, setYearIndex] = useState(0)
  const [playing, setPlaying] = useState(false)
  const [limitNotice, setLimitNotice] = useState("")
  const year = years[yearIndex] ?? years[0] ?? new Date().getFullYear()
  const metric = forecast?.points.filter(point => point.year <= year).at(-1)?.value
  const leader = result.assistant
  const ranked = (leader?.weights ?? []).map((weight, index) => ({ weight, factor: result.factorContext[index] }))
    .filter(item => item.weight > 0 && item.factor)
    .sort((a, b) => b.weight - a.weight || Number(b.factor.id === leader?.focusFactorId) - Number(a.factor.id === leader?.focusFactorId))
  function changeForecast(id: string) {
    const next = result.forecasts.find(item => item.id === id)
    if (!next) return
    setForecastId(id)
    setShown(ids => [next.layerId, ...ids.filter(layer => layer !== next.layerId)].slice(0, maximumVisible))
    setActiveLayerId(next.layerId)
    setFeatureId(undefined)
  }
  const features = useMemo(() => mapFeatures(layers, shown, year), [layers, shown, year])
  const picked = features.find(item => item.id === featureId)
  const selectedLayer = layers.find(layer => layer.id === (picked?.layerId ?? activeLayerId))
  const matchedFactor = selectedLayer?.factorId ? result.factors.find(factor => factor.id === selectedLayer.factorId) : undefined
  const sourceId = picked?.sourceId ?? selectedLayer?.sourceId ?? matchedFactor?.sourceId
  const source = result.sources.find(item => item.id === sourceId)
  const featureCount = features.filter(feature => feature.layerId === selectedLayer?.id).length
  const firstFeatureYear = selectedLayer?.features.features.flatMap(feature => feature.properties.year ? [feature.properties.year] : []).sort((a, b) => a - b)[0]

  useEffect(() => {
    if (!playing || years.length < 2) return
    const timer = window.setTimeout(() => {
      const next = Math.min(yearIndex + 1, years.length - 1)
      setYearIndex(next)
      if (next === years.length - 1) setPlaying(false)
    }, 1560)
    return () => window.clearTimeout(timer)
  }, [playing, yearIndex, years.length])

  function pickYear(index: number) {
    setPlaying(false)
    setYearIndex(index)
  }

  function togglePlay() {
    if (playing) {
      setPlaying(false)
    } else {
      if (yearIndex >= years.length - 1) setYearIndex(0)
      setPlaying(true)
    }
  }

  function toggleLayer(layer: PlannerLayer) {
    if (shown.includes(layer.id)) {
      setShown(ids => ids.filter(id => id !== layer.id))
      if (picked?.layerId === layer.id) setFeatureId(undefined)
      setLimitNotice("")
      return
    }
    if (shown.length >= maximumVisible) {
      setLimitNotice("Выключите один слой, чтобы включить другой.")
      return
    }
    setShown(ids => [...ids, layer.id])
    setActiveLayerId(layer.id)
    setFeatureId(undefined)
    setLimitNotice("")
  }

  function layerItem(layer: PlannerLayer) {
    const active = shown.includes(layer.id)
    return (
      <li key={layer.id} className={clsx("scene-layer-row", selectedLayer?.id === layer.id && "is-inspected")} style={layerColor(layer.color)}>
        <button className="scene-layer-summary" type="button" onClick={() => {
          setFeatureId(undefined)
          setActiveLayerId(layer.id)
        }} aria-label={`Открыть слой «${layer.label}»`}>
          <i aria-hidden /><span>{layer.label}</span>
        </button>
        <button className="scene-layer-toggle" type="button" role="switch" aria-checked={active}
          aria-label={`Показать слой «${layer.label}»`} onClick={() => toggleLayer(layer)}>
          <i aria-hidden />
        </button>
      </li>
    )
  }

  return (
    <section className="layer-scene" aria-labelledby="scene-title">
      <div className="scene-head">
        <div>
          <p className="scene-location">{zone.city} · {zone.name}</p>
          <h1 id="scene-title" tabIndex={-1}>Прогноз точки</h1>
          <p className="scene-context">{result.businessLabel} · {result.scaleKm} × {result.scaleKm} км</p>
        </div>
        <div className="scene-head-actions">
          <Button variant="ghost" onClick={onEdit}><Pencil size={15} aria-hidden /> Изменить ввод</Button>
          <Button onClick={onReport} aria-expanded={reportOpen} aria-controls="planner-report"><FileText size={16} aria-hidden /> Полный отчёт</Button>
        </div>
      </div>

      <div className="scene-stage">
        <div className="scene-map-pane">
          <div className="scene-map-frame">
            <PlannerMap zone={zone} point={result.point} scaleKm={result.scaleKm} sceneFeatures={features}
              selectedFeatureId={picked?.id} onFeatureClick={id => {
                const feature = features.find(item => item.id === id)
                if (!feature) return
                setFeatureId(feature.id)
                setActiveLayerId(feature.layerId)
              }} />
            {forecast && <div className="scene-metric" aria-live="polite"><span>{forecast.label}</span>
              <strong key={forecast.id + year}>{metric == null ? "—" : metric.toLocaleString("ru-RU")} <small>{forecast.unit}</small></strong>
              <em>{year === years[0] ? "Исходное состояние" : "При реализации плана"}</em>
            </div>}
            <div className="scene-map-banner" aria-hidden>
              <Crosshair size={16} /> <span>{year}</span>
            </div>
          </div>

          {years.length > 1 ? (
            <div className="scene-timeline" aria-label="Время на карте">
              <div className="scene-timeline-actions">
                <Button variant="solid" className="scene-play" aria-label={playing ? "Пауза" : "Воспроизвести годы"} onClick={togglePlay}>
                  {playing ? <Pause size={17} aria-hidden /> : <Play size={17} fill="currentColor" aria-hidden />}
                </Button>
                <Button variant="ghost" className="icon-button scene-reset-year" aria-label="Первый год" onClick={() => pickYear(0)}>
                  <RotateCcw size={15} aria-hidden />
                </Button>
              </div>
              <div className="scene-timeline-track">
                <label className="sr-only" htmlFor="scene-year-slider">Год на карте</label>
                <input id="scene-year-slider" type="range" min={0} max={years.length - 1} step={1}
                  value={yearIndex} aria-valuetext={String(year)} onChange={event => pickYear(event.currentTarget.valueAsNumber)} />
                <div className="scene-year-marks">
                  {years.map((value, index) => (
                    <button type="button" key={value} aria-pressed={year === value} onClick={() => pickYear(index)}>{value}</button>
                  ))}
                </div>
              </div>
            </div>
          ) : null}
        </div>

        <aside className="scene-side" aria-label="Слои и выбранный объект">
          {forecast && <section className="scene-projection"><span className="scene-kicker">ПРОГНОЗ ДЛЯ ТОЧКИ</span>
            {result.forecasts.length > 1 ? <select aria-label="Показатель прогноза" value={forecast.id} onChange={e => changeForecast(e.target.value)}>{result.forecasts.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}</select> : <h2>{forecast.label}</h2>}
            <p>{forecast.detail}</p></section>}
          {ranked.length > 0 && <section className="scene-weights"><span className="scene-kicker">GEMINI · {leader?.weights?.length} ФАКТОРА</span>
            <p>{leader?.summary}</p>{leader?.title && <p className="scene-focus">В фокусе · {leader.title}</p>}
            {ranked.slice(0, 3).map(({factor, weight}) => <div key={factor.id} className="weight-row"><span>{factor.label}</span><meter min={0} max={3} value={weight} aria-label="Важность для бизнеса" /></div>)}
          </section>}
          <div className="scene-layers">
            <div className="scene-layers-heading"><Layers3 size={17} aria-hidden /><h2>Слои карты</h2><span>{shown.length}/{maximumVisible}</span></div>
            <ul className="scene-layer-list">{primary.map(layerItem)}</ul>
            {extra.length ? (
              <details className="scene-layer-more">
                <summary>Другие слои <ChevronDown size={15} aria-hidden /></summary>
                <ul className="scene-layer-list">{extra.map(layerItem)}</ul>
              </details>
            ) : null}
            {limitNotice ? <p className="scene-limit" role="status">{limitNotice}</p> : null}
          </div>
          {selectedLayer ? (
            <section className="scene-inspect" style={layerColor(selectedLayer.color)} aria-label="Карточка выбранного слоя" aria-live="polite">
              <p className="scene-inspect-label"><i aria-hidden />{statusNames[selectedLayer.status]}{picked?.year ? ` · ${picked.year}` : ""}</p>
              <h2>{picked?.label ?? selectedLayer.label}</h2>
              <p className="scene-inspect-detail">{picked?.detail ?? selectedLayer.detail}</p>
              {!shown.includes(selectedLayer.id) ? <p className="scene-inspect-note">Слой скрыт.</p> : null}
              {shown.includes(selectedLayer.id) && featureCount === 0 && firstFeatureYear && firstFeatureYear > year ? (
                <button className="scene-source-link" type="button" onClick={() => pickYear(years.indexOf(firstFeatureYear))}>
                  Показать на карте в {firstFeatureYear} <ArrowUpRight size={14} aria-hidden />
                </button>
              ) : null}
              {source ? <a className="scene-source-link" href={source.url} target="_blank" rel="noreferrer">Открыть источник <ArrowUpRight size={14} aria-hidden /></a> : null}
            </section>
          ) : null}
        </aside>
      </div>
      <p className="scene-data-note">{mode === "offline" ? "Сохранённые данные" : (ranked.length ? "Карта и описание обработаны Gemini" : "Расчёт по карте · персонализация Gemini недоступна")} · Плановые события показаны в сценарные годы.</p>
    </section>
  )
}

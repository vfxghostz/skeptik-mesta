import { assessScenario, scenarioCase, type Assessment, type ScenarioKey } from "@skeptik/core"
import clsx from "clsx"
import type { Feature, LineString, Position } from "geojson"
import { ArrowUpRight, LocateFixed, MessageSquareQuote, Minus, Plus } from "lucide-react"
import type { GeoJSONSource, Map as MapInstance, Marker, StyleSpecification } from "maplibre-gl"
import { useEffect, useRef, useState } from "react"
import { Button } from "./ui"

const baseline = assessScenario({ scenario: "baseline" }).route
const detour = assessScenario({ scenario: "works" }).route
const scenePoints = [
  ...(baseline?.coordinates ?? []), ...(detour?.coordinates ?? []), ...scenarioCase.restrictedRoad.coordinates,
]
const sceneLongitudes = scenePoints.map(point => point[0])
const sceneLatitudes = scenePoints.map(point => point[1])
const routeBounds: [[number, number], [number, number]] = [
  [Math.min(...sceneLongitudes), Math.min(...sceneLatitudes)],
  [Math.max(...sceneLongitudes), Math.max(...sceneLatitudes)],
]
const routeFeature = (route: LineString | null) => ({
  type: "FeatureCollection" as const,
  features: route ? [{ type: "Feature" as const, geometry: route, properties: {} }] : [],
})
const closedRoad: Feature<LineString> = {
  type: "Feature",
  geometry: scenarioCase.restrictedRoad,
  properties: {},
}
const colors = { baseline: "#8ce7be", detour: "#ffb482", closed: "#fc835f" }
const scenarioOpacity = { duration: 270, delay: 0 }

const style: StyleSpecification = {
  version: 8,
  sources: {
    context: { type: "geojson", data: scenarioCase.roads },
    buildings: { type: "geojson", data: scenarioCase.buildings },
    baseline: { type: "geojson", data: routeFeature(baseline) },
    detour: { type: "geojson", data: routeFeature(detour) },
    closed: { type: "geojson", data: closedRoad },
  },
  layers: [
    { id: "background", type: "background", paint: { "background-color": "#101a17" } },
    { id: "buildings", type: "fill", source: "buildings",
      paint: { "fill-color": "#22332c", "fill-outline-color": "#2a3d34", "fill-opacity": 0.82 } },
    { id: "streets-outline", type: "line", source: "context",
      layout: { "line-cap": "round", "line-join": "round" },
      paint: {
        "line-color": "#111614",
        "line-width": ["match", ["get", "kind"], ["motorway", "trunk", "primary"], 7, ["secondary", "tertiary"], 5, 3],
      } },
    { id: "streets", type: "line", source: "context",
      layout: { "line-cap": "round", "line-join": "round" },
      paint: {
        "line-color": ["match", ["get", "kind"], ["motorway", "trunk", "primary"], "#52634e", ["secondary", "tertiary"], "#394a3e", "#31433a"],
        "line-width": ["match", ["get", "kind"], ["motorway", "trunk", "primary"], 3.7, ["secondary", "tertiary"], 2.6, 1.35],
        "line-opacity": 0.91,
      } },
    { id: "closed-glow", type: "line", source: "closed", layout: { "line-cap": "round" },
      paint: { "line-color": colors.closed, "line-width": 24, "line-blur": 14, "line-opacity": 0, "line-opacity-transition": scenarioOpacity } },
    { id: "closed-line", type: "line", source: "closed",
      paint: { "line-color": colors.closed, "line-width": 3.5, "line-dasharray": [1.6, 2.2], "line-opacity": 0, "line-opacity-transition": scenarioOpacity } },
    { id: "baseline-glow", type: "line", source: "baseline", layout: { "line-cap": "round", "line-join": "round" },
      paint: { "line-color": colors.baseline, "line-width": 14, "line-blur": 8, "line-opacity": 0.65 } },
    { id: "baseline-line", type: "line", source: "baseline", layout: { "line-cap": "round", "line-join": "round" },
      paint: { "line-color": colors.baseline, "line-width": 4.4 } },
    { id: "detour-glow", type: "line", source: "detour", layout: { "line-cap": "round", "line-join": "round" },
      paint: { "line-color": colors.detour, "line-width": 18, "line-blur": 12, "line-opacity": 0, "line-opacity-transition": scenarioOpacity } },
    { id: "detour-line", type: "line", source: "detour", layout: { "line-cap": "round", "line-join": "round" },
      paint: { "line-color": colors.detour, "line-width": 4.6, "line-opacity": 0, "line-opacity-transition": scenarioOpacity } },
  ],
}

function fitScene(map: MapInstance) {
  const narrow = map.getContainer().clientWidth < 600
  const bearing = narrow ? 0 : -47
  map.fitBounds(routeBounds, {
    padding: narrow ? { top: 57, bottom: 75, left: 43, right: 53 } : { top: 47, bottom: 75, left: 65, right: 65 },
    bearing,
    maxZoom: 16.5,
    duration: 0,
  })
  map.getContainer().parentElement?.style.setProperty("--north-rotation", `${-bearing}deg`)
}

function updateScenario(map: MapInstance, scenario: ScenarioKey, route: Assessment["route"]) {
  const enabled = scenario === "works"
  map.getSource<GeoJSONSource>(enabled ? "detour" : "baseline")?.setData(routeFeature(route))
  const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches
  for (const [layer, opacity] of [["closed-glow", 0.6], ["closed-line", 0.88], ["detour-glow", 0.65], ["detour-line", 1]] as const) {
    map.setPaintProperty(layer, "line-opacity-transition", reduceMotion ? { duration: 0 } : scenarioOpacity)
    map.setPaintProperty(layer, "line-opacity", enabled ? opacity : 0)
  }
  map.setPaintProperty("baseline-line", "line-opacity", enabled ? 0.5 : 1)
  map.setPaintProperty("baseline-line", "line-dasharray", enabled ? [1.25, 1.45] : [1, 0])
  map.setPaintProperty("baseline-glow", "line-opacity", enabled ? 0.08 : 0.65)
}

function markerElement(kind: "origin" | "shop" | "closure", text: string, street?: string) {
  const root = document.createElement("div")
  const label = document.createElement("span")
  root.className = `atlas-marker atlas-marker--${kind}`
  label.textContent = text
  if (street) {
    const detail = document.createElement("small")
    detail.textContent = street
    label.append(detail)
  }
  root.append(label)
  return root
}

function midPoint(geometry: LineString): [number, number] {
  const point = geometry.coordinates[Math.floor(geometry.coordinates.length / 2)]
  return [point[0], point[1]]
}

const [southWest, northEast] = routeBounds
const fallbackAspect = 900 / 540
const mapCosLatitude = Math.cos(scenarioCase.center[1] * Math.PI / 180)
const longitudeSpan = northEast[0] - southWest[0]
const latitudeSpan = northEast[1] - southWest[1]
const xSpan = Math.max(longitudeSpan, latitudeSpan * fallbackAspect / mapCosLatitude) * 1.28
const ySpan = xSpan * mapCosLatitude / fallbackAspect
const xMin = (southWest[0] + northEast[0] - xSpan) / 2
const yMax = (southWest[1] + northEast[1] + ySpan) / 2

function project([longitude, latitude]: Position): [number, number] {
  return [(longitude - xMin) / xSpan * 900, (yMax - latitude) / ySpan * 540]
}

function pointList(coordinates: Position[]) {
  return coordinates.map(point => project(point).map(value => value.toFixed(1)).join(",")).join(" ")
}

function FallbackMap({ scenario, route }: { scenario: ScenarioKey; route: Assessment["route"] }) {
  const [originX, originY] = project(scenarioCase.origin.coordinates)
  const [shopX, shopY] = project(scenarioCase.shop.coordinates)
  const displayedBaseline = scenario === "baseline" ? route : baseline
  return (
    <svg className="atlas-fallback" viewBox="0 0 900 540" preserveAspectRatio="xMidYMid meet" aria-hidden>
      <defs>
        <pattern id="map-atlas-grid" x="0" y="0" width="42" height="42" patternUnits="userSpaceOnUse">
          <path d="M42 0H0V42" fill="none" stroke="#243730" strokeWidth="1" />
        </pattern>
      </defs>
      <rect width="900" height="540" fill="url(#map-atlas-grid)" />
      {scenarioCase.buildings.features.map(feature => (
        <polygon key={feature.properties.id} points={pointList(feature.geometry.coordinates[0])} fill="#22352c" />
      ))}
      <g fill="none" stroke="#43584b" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
        {scenarioCase.roads.features.map(feature => (
          <polyline key={feature.properties.id} points={pointList(feature.geometry.coordinates)} />
        ))}
      </g>
      {displayedBaseline ? (
        <polyline className="fallback-route" fill="none" stroke={colors.baseline} strokeWidth="5"
          strokeOpacity={scenario === "works" ? 0.55 : 1}
          strokeDasharray={scenario === "works" ? "6 7" : undefined}
          points={pointList(displayedBaseline.coordinates)} />
      ) : null}
      {scenario === "works" ? (
        <>
          <polyline className="fallback-route" fill="none" stroke={colors.closed} strokeWidth="5"
            strokeDasharray="7 8" points={pointList(scenarioCase.restrictedRoad.coordinates)} />
          {route ? <polyline className="fallback-route" fill="none" stroke={colors.detour} strokeWidth="5"
            points={pointList(route.coordinates)} /> : null}
        </>
      ) : null}
      <circle cx={originX} cy={originY} r="7" fill={colors.baseline} stroke="#101a17" strokeWidth="3" />
      <circle cx={shopX} cy={shopY} r="10" fill="#f1f6ee" stroke="#101a17" strokeWidth="4" />
      <text x={originX} y={originY + 24} className="fallback-label" textAnchor="middle">Старт</text>
      <text x={shopX} y={shopY - 18} className="fallback-label" textAnchor="middle">Точка</text>
    </svg>
  )
}

export function ScenarioMap({ scenario, route, onEvidence }: {
  scenario: ScenarioKey
  route: Assessment["route"]
  onEvidence: () => void
}) {
  const container = useRef<HTMLDivElement>(null)
  const mapRef = useRef<MapInstance | null>(null)
  const active = useRef({ scenario, route })
  const closureRef = useRef<Marker | null>(null)
  const [live, setLive] = useState(false)

  useEffect(() => {
    const target = container.current
    if (!target) return
    let disposed = false
    let map: MapInstance | undefined
    let resize: ResizeObserver | undefined
    const markers: Marker[] = []

    void import("maplibre-gl").then(({ Map, Marker }) => {
      if (disposed) return
      map = new Map({
        container: target,
        style,
        center: scenarioCase.center,
        zoom: 13.6,
        maxZoom: 17,
        minZoom: 11.5,
        renderWorldCopies: false,
        scrollZoom: false,
        pitchWithRotate: false,
        dragRotate: false,
        attributionControl: false,
      })
      map.once("load", () => {
        if (!map || disposed) return
        mapRef.current = map
        markers.push(new Marker({ element: markerElement("origin", "Старт", "пр. Абая") }).setLngLat(scenarioCase.origin.coordinates).addTo(map))
        markers.push(new Marker({ element: markerElement("shop", "Точка", "ул. Улугбека") }).setLngLat(scenarioCase.shop.coordinates).addTo(map))
        const closure = new Marker({ element: markerElement("closure", "Участок работ") })
          .setLngLat(midPoint(scenarioCase.restrictedRoad))
          .addTo(map)
        markers.push(closure)
        closureRef.current = closure
        closure.getElement().hidden = active.current.scenario !== "works"
        updateScenario(map, active.current.scenario, active.current.route)
        fitScene(map)
        resize = new ResizeObserver(() => map?.resize())
        resize.observe(target)
        setLive(true)
      })
    }).catch(() => {
      if (!disposed) {
        map?.remove()
        map = undefined
        setLive(false)
      }
    })
    return () => {
      disposed = true
      resize?.disconnect()
      markers.forEach(marker => marker.remove())
      map?.remove()
      mapRef.current = null
      closureRef.current = null
    }
  }, [])

  useEffect(() => {
    active.current = { scenario, route }
    if (mapRef.current) updateScenario(mapRef.current, scenario, route)
    if (closureRef.current) closureRef.current.getElement().hidden = scenario !== "works"
  }, [scenario, route])

  function zoom(amount: number) {
    const map = mapRef.current
    if (map) map.setZoom(map.getZoom() + amount)
  }

  return (
    <div className="atlas-frame">
      <div className="atlas-canvas" data-testid="scenario-map">
        {!live ? <FallbackMap scenario={scenario} route={route} /> : null}
        <div ref={container} className={clsx("atlas-webgl", live && "is-ready")} aria-label="Карта маршрутов" />
        <div className="atlas-shade" aria-hidden />
        <div className="atlas-compass" aria-hidden><span>С</span><span className="atlas-needle" /></div>
        {live ? (
          <div className="atlas-controls" aria-label="Управление картой">
            <Button className="icon-button" aria-label="Приблизить карту" onClick={() => zoom(0.55)}><Plus size={17} aria-hidden /></Button>
            <Button className="icon-button" aria-label="Отдалить карту" onClick={() => zoom(-0.55)}><Minus size={17} aria-hidden /></Button>
            <Button className="icon-button" aria-label="Показать весь маршрут" onClick={() => {
              if (mapRef.current) fitScene(mapRef.current)
            }}><LocateFixed size={16} aria-hidden /></Button>
          </div>
        ) : null}
      </div>
      <a className="atlas-credit" href={scenarioCase.mapSource.licenseUrl} target="_blank" rel="noreferrer">{scenarioCase.mapSource.attribution}</a>
      {scenario === "works" && route ? (
        <Button className="atlas-note" onClick={onEvidence} aria-label="Открыть расчёт модельной реплики">
          <MessageSquareQuote size={16} aria-hidden />
          <span><small>Модельная реплика</small>«Теперь я подъезжаю с востока»</span>
          <ArrowUpRight size={14} aria-hidden />
        </Button>
      ) : null}
    </div>
  )
}

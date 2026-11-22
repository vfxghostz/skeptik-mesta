import { getPlannerGrid, getPlannerMap, type PlannerLayer, type PlannerScale, type PlannerZoneId, type Position } from "@skeptik/core"
import clsx from "clsx"
import type { FeatureCollection, Geometry, LineString } from "geojson"
import { LocateFixed, Map, MapPin, Minus, Plus } from "lucide-react"
import type { GeoJSONSource, Map as MapInstance, MapMouseEvent, Popup as MapPopup, StyleSpecification } from "maplibre-gl"
import { useEffect, useMemo, useRef, useState, type MouseEvent } from "react"
import { Button } from "./ui"

type AtlasZone = {
  id: PlannerZoneId
  city: string
  center: Position
  bounds: [Position, Position]
}

type AtlasData = Awaited<ReturnType<typeof getPlannerMap>>
const noFeatures = { type: "FeatureCollection" as const, features: [] }
const noScene: AtlasFeature[] = []
const pickable = ["scene-points", "scene-detour", "scene-closed", "scene-baseline", "scene-lines", "scene-fill", "scene-hatch"]

export type AtlasFeature = {
  id: string
  layerId: string
  label: string
  detail?: string
  sourceId?: string
  year?: number
  geometry: Geometry
  color: string
  status: PlannerLayer["status"]
  style?: "baseline" | "detour" | "closed"
}

function pointCollection(point: Position | null): FeatureCollection {
  return point ? {
    type: "FeatureCollection",
    features: [{ type: "Feature", geometry: { type: "Point", coordinates: point }, properties: {} }],
  } : noFeatures
}

function sceneCollection(features: AtlasFeature[]): FeatureCollection {
  return {
    type: "FeatureCollection",
    features: features.map(feature => ({
      type: "Feature" as const,
      geometry: feature.geometry,
      properties: {
        id: feature.id,
        color: feature.color,
        status: feature.status,
        style: feature.style ?? "normal",
      },
    })),
  }
}

function createStyle(data: AtlasData, immersive: boolean): StyleSpecification {
  return {
    version: 8,
    sources: {
      roads: { type: "geojson", data: data.roads },
      places: { type: "geojson", data: data.places },
      area: { type: "geojson", data: noFeatures },
      pin: { type: "geojson", data: noFeatures },
      scene: { type: "geojson", data: noFeatures },
      trace: { type: "geojson", data: noFeatures },
    },
    layers: [
      { id: "background", type: "background", paint: { "background-color": "#101b18" } },
      { id: "area-fill", type: "fill", source: "area",
        paint: { "fill-color": "#70d1a6", "fill-opacity": immersive ? 0.042 : 0.11 } },
      { id: "road-outline", type: "line", source: "roads", layout: { "line-join": "round", "line-cap": "round" },
        paint: { "line-color": "#131a16", "line-width": ["interpolate", ["linear"], ["zoom"], 9, 1, 15, 5] } },
      { id: "roads", type: "line", source: "roads", layout: { "line-join": "round", "line-cap": "round" },
        paint: {
          "line-color": ["match", ["get", "kind"], ["motorway", "trunk", "primary"], "#58736a", ["secondary", "tertiary"], "#425d53", "#304a41"],
          "line-width": ["interpolate", ["linear"], ["zoom"], 9, 0.6, 14, ["match", ["get", "kind"], ["motorway", "trunk", "primary"], 2.6, 1.35], 17, 4],
        } },
      { id: "places", type: "circle", source: "places",
        paint: {
          "circle-radius": ["interpolate", ["linear"], ["zoom"], 10, 1, 15, 2.5],
          "circle-color": "#a1b9ab", "circle-opacity": immersive ? 0.31 : 0.72,
        } },
      { id: "area-outline", type: "line", source: "area",
        paint: { "line-color": "#82dfb4", "line-width": 1.1, "line-dasharray": [3, 2], "line-opacity": immersive ? 0.30 : 0.72 } },
      { id: "scene-fill", type: "fill", source: "scene",
        filter: ["==", ["geometry-type"], "Polygon"],
        paint: { "fill-color": ["get", "color"], "fill-opacity": 0.18, "fill-outline-color": ["get", "color"] } },
      { id: "scene-hatch", type: "fill", source: "scene",
        filter: ["all", ["==", ["geometry-type"], "Polygon"], ["==", ["get", "status"], "needs-check"]],
        paint: { "fill-pattern": "planner-hatch", "fill-opacity": 0.52 } },
      { id: "scene-lines", type: "line", source: "scene",
        filter: ["all", ["==", ["geometry-type"], "LineString"], ["==", ["get", "style"], "normal"]],
        layout: { "line-cap": "round", "line-join": "round" },
        paint: { "line-color": ["get", "color"], "line-width": 3.2, "line-opacity": 0.9 } },
      { id: "scene-closure-glow", type: "line", source: "scene",
        filter: ["all", ["==", ["geometry-type"], "LineString"], ["==", ["get", "style"], "closed"]],
        paint: { "line-color": "#ffa66f", "line-width": 16, "line-blur": 6, "line-opacity": 0.43 } },
      { id: "scene-closed", type: "line", source: "scene",
        filter: ["all", ["==", ["geometry-type"], "LineString"], ["==", ["get", "style"], "closed"]],
        paint: { "line-color": "#ffc190", "line-width": 4, "line-dasharray": [0.8, 1.15] } },
      { id: "scene-baseline", type: "line", source: "scene",
        filter: ["all", ["==", ["geometry-type"], "LineString"], ["==", ["get", "style"], "baseline"]],
        paint: { "line-color": "#82dac0", "line-width": 2.4, "line-dasharray": [2, 1.4], "line-opacity": 0.88 } },
      { id: "scene-detour-glow", type: "line", source: "scene",
        filter: ["all", ["==", ["geometry-type"], "LineString"], ["==", ["get", "style"], "detour"]],
        layout: { "line-cap": "round" },
        paint: { "line-color": "#ffb477", "line-width": 13, "line-blur": 8, "line-opacity": 0.62 } },
      { id: "scene-detour", type: "line", source: "scene",
        filter: ["all", ["==", ["geometry-type"], "LineString"], ["==", ["get", "style"], "detour"]],
        layout: { "line-cap": "round", "line-join": "round" },
        paint: { "line-color": "#ffc198", "line-width": 3.7 } },
      { id: "scene-trace", type: "line", source: "trace", layout: { "line-cap": "round", "line-join": "round" },
        paint: { "line-color": "#fff2dd", "line-width": 4.2, "line-opacity": 0.93 } },
      { id: "scene-points-glow", type: "circle", source: "scene", filter: ["==", ["geometry-type"], "Point"],
        paint: { "circle-radius": 14, "circle-color": ["get", "color"], "circle-blur": 0.8, "circle-opacity": 0.58 } },
      { id: "scene-points", type: "circle", source: "scene", filter: ["==", ["geometry-type"], "Point"],
        paint: { "circle-radius": 5.4, "circle-color": ["get", "color"], "circle-stroke-width": 1.65, "circle-stroke-color": "#101b18" } },
      { id: "scene-point-focus", type: "circle", source: "scene",
        filter: ["all", ["==", ["geometry-type"], "Point"], ["==", ["get", "id"], ""]],
        paint: { "circle-radius": 9, "circle-color": "rgba(0,0,0,0)", "circle-stroke-color": "#f0fff4", "circle-stroke-width": 1.3 } },
      { id: "pin-glow", type: "circle", source: "pin",
        paint: { "circle-radius": 17, "circle-color": "#80e5ac", "circle-opacity": 0.42, "circle-blur": 0.66 } },
      { id: "pin", type: "circle", source: "pin",
        paint: { "circle-radius": 7, "circle-color": "#e8ffe8", "circle-stroke-width": 2.5, "circle-stroke-color": "#235845" } },
    ],
  }
}

function updateMap(map: MapInstance, point: Position | null, scaleKm: PlannerScale | null, features: AtlasFeature[]) {
  map.getSource<GeoJSONSource>("pin")?.setData(pointCollection(point))
  map.getSource<GeoJSONSource>("area")?.setData(point && scaleKm ? getPlannerGrid(point, scaleKm) : noFeatures)
  map.getSource<GeoJSONSource>("scene")?.setData(sceneCollection(features))
}

function addHatch(map: MapInstance) {
  const width = 12
  const data = new Uint8Array(width * width * 4)
  for (let row = 0; row < width; row++) {
    for (let column = 0; column < width; column++) {
      if ((row + column) % width > 1) continue
      const index = (row * width + column) * 4
      data.set([236, 191, 138, 210], index)
    }
  }
  map.addImage("planner-hatch", { width, height: width, data })
}

function traceRoute(map: MapInstance, visible: AtlasFeature[]) {
  const source = map.getSource<GeoJSONSource>("trace")
  if (!source) return
  source.setData(noFeatures)
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return
  const route = visible.find(feature => feature.style === "detour" && feature.geometry.type === "LineString")
  if (!route || route.geometry.type !== "LineString" || route.geometry.coordinates.length < 2) return
  const coordinates = route.geometry.coordinates
  const distances = [0]
  coordinates.slice(1).forEach((coordinate, index) => {
    const previous = coordinates[index]
    distances.push(distances[index] + Math.hypot(coordinate[0] - previous[0], coordinate[1] - previous[1]))
  })
  const total = distances[distances.length - 1]
  if (!total) return
  let frame = 0
  let lastDraw = 0
  const start = performance.now()
  function draw(now: number) {
    if (!source) return
    const elapsed = (now - start) / 930
    if (elapsed >= 1) {
      source.setData(noFeatures)
      return
    }
    if (now - lastDraw >= 28) {
      const distance = (1 - (1 - elapsed) ** 3) * total
      const end = Math.max(1, distances.findIndex(value => value > distance))
      const from = coordinates[end - 1]
      const to = coordinates[end]
      const ratio = (distance - distances[end - 1]) / (distances[end] - distances[end - 1] || 1)
      const head = [from[0] + (to[0] - from[0]) * ratio, from[1] + (to[1] - from[1]) * ratio]
      const geometry: LineString = { type: "LineString", coordinates: [...coordinates.slice(0, end), head] }
      source.setData({ type: "Feature", geometry, properties: {} })
      lastDraw = now
    }
    frame = window.requestAnimationFrame(draw)
  }
  frame = window.requestAnimationFrame(draw)
  return () => window.cancelAnimationFrame(frame)
}

function fitArea(map: MapInstance, zone: AtlasZone, point: Position | null, scaleKm: PlannerScale | null, animate = false, immersive = false) {
  let bounds: [Position, Position] = zone.bounds
  if (point && scaleKm) {
    const coordinates = getPlannerGrid(point, scaleKm).features.flatMap(feature => feature.geometry.coordinates.flat())
    if (coordinates.length) {
      const lons = coordinates.map(coordinate => coordinate[0])
      const lats = coordinates.map(coordinate => coordinate[1])
      bounds = [[Math.min(...lons), Math.min(...lats)], [Math.max(...lons), Math.max(...lats)]]
    }
  }
  map.fitBounds(bounds, {
    padding: map.getContainer().clientWidth < 560 ? 34 : 52,
    maxZoom: 15.7,
    pitch: immersive ? 25 : 0,
    duration: animate && !window.matchMedia("(prefers-reduced-motion: reduce)").matches ? 445 : 0,
  })
}

function EmptyAtlas() {
  return (
    <div className="planner-map-empty">
      <div aria-hidden className="planner-reticle"><Map size={28} strokeWidth={1.35} /></div>
      <p>Выберите зону анализа</p>
      <span>Здесь появится карта для выбора точки.</span>
    </div>
  )
}

const sceneWidth = 900
const sceneHeight = 525

function MapSketch({ zone, data, point, scaleKm, features, onFeatureClick, onPointChange }: {
  zone: AtlasZone
  data: AtlasData
  point: Position | null
  scaleKm: PlannerScale | null
  features: AtlasFeature[]
  onFeatureClick?: (id: string) => void
  onPointChange?: (point: Position) => void
}) {
  const [[west, south], [east, north]] = zone.bounds
  const xspan = east - west
  const yspan = north - south
  const inset = 27
  const width = sceneWidth - 2 * inset
  const height = sceneHeight - 2 * inset
  function project([longitude, latitude]: number[]) {
    return [inset + (longitude - west) / xspan * width, inset + (north - latitude) / yspan * height]
  }
  const points = (coordinates: number[][]) => coordinates.map(value => project(value).map(item => item.toFixed(1)).join(",")).join(" ")
  const drawEvent = (geometry: Geometry) => {
    if (geometry.type === "LineString") return <polyline points={points(geometry.coordinates)} />
    if (geometry.type === "Polygon") return <polygon points={points(geometry.coordinates[0])} fill="#ffac8133" />
    if (geometry.type === "Point") {
      const [x, y] = project(geometry.coordinates)
      return <circle cx={x} cy={y} r={5} fill="#ffac81" />
    }
    return null
  }
  function place(event: MouseEvent<SVGSVGElement>) {
    const transform = event.currentTarget.getScreenCTM()
    if (!transform) return
    const { x, y } = new DOMPoint(event.clientX, event.clientY).matrixTransform(transform.inverse())
    onPointChange?.([west + (x - inset) / width * xspan, north - (y - inset) / height * yspan])
  }
  const marker = point ? project(point) : null

  return (
    <svg className="atlas-fallback planner-sketch" viewBox={`0 0 ${sceneWidth} ${sceneHeight}`} onClick={place} aria-hidden>
      <rect width={sceneWidth} height={sceneHeight} fill="#101b18" />
      {point && scaleKm ? getPlannerGrid(point, scaleKm).features.map(feature => (
        <polygon key={feature.properties.id} points={points(feature.geometry.coordinates[0])} fill="#74dca820" stroke="#74dca8" strokeWidth="1.5" strokeDasharray="6 4" />
      )) : null}
      <g className="planner-sketch-roads">
        {data.roads.features.map((feature, index) => (
          <polyline key={index} points={points(feature.geometry.coordinates)} />
        ))}
      </g>
      <g className="planner-sketch-places">
        {data.places.features.map((feature, index) => {
          const [x, y] = project(feature.geometry.coordinates)
          return <circle key={index} cx={x} cy={y} r={1.8} />
        })}
      </g>
      <g className="planner-sketch-events">
        {features.map(feature => (
          <g key={feature.id} stroke={feature.color} onClick={event => {
            event.stopPropagation()
            onFeatureClick?.(feature.id)
          }}>{drawEvent(feature.geometry)}</g>
        ))}
      </g>
      {marker ? <circle cx={marker[0]} cy={marker[1]} r={8} fill="#e5fff0" stroke="#397455" strokeWidth={3} /> : null}
    </svg>
  )
}

export function PlannerMap({ zone, point, scaleKm, sceneFeatures, selectedFeatureId, onFeatureClick, onPointChange }: {
  zone: AtlasZone | null
  point: Position | null
  scaleKm: PlannerScale | null
  sceneFeatures?: AtlasFeature[]
  selectedFeatureId?: string
  onFeatureClick?: (id: string) => void
  onPointChange?: (point: Position) => void
}) {
  const features = sceneFeatures ?? noScene
  const immersive = sceneFeatures !== undefined
  const canvas = useRef<HTMLDivElement>(null)
  const mapRef = useRef<MapInstance | null>(null)
  const latest = useRef({ point, scaleKm, features, onFeatureClick, onPointChange })
  const popupRef = useRef<MapPopup | null>(null)
  const stopTrace = useRef<(() => void) | undefined>(undefined)
  const [scene, setScene] = useState<{ zoneId: PlannerZoneId; data: AtlasData | null } | null>(null)
  const [interactiveZone, setInteractiveZone] = useState<PlannerZoneId | null>(null)
  const activeScene = scene && zone?.id === scene.zoneId ? scene : null
  const isLive = !!zone && interactiveZone === zone.id
  const firstPoint = point?.[0]
  const secondPoint = point?.[1]
  const pointForExtent = useMemo<Position | null>(
    () => firstPoint === undefined || secondPoint === undefined ? null : [firstPoint, secondPoint],
    [firstPoint, secondPoint],
  )

  useEffect(() => { latest.current = { point, scaleKm, features, onFeatureClick, onPointChange } }, [point, scaleKm, features, onFeatureClick, onPointChange])

  useEffect(() => {
    const target = canvas.current
    if (!zone || !target) return
    let disposed = false
    let candidate: MapInstance | undefined
    let resize: ResizeObserver | undefined
    let onClick: ((event: MapMouseEvent) => void) | undefined
    let showPopup: ((feature: AtlasFeature, event: MapMouseEvent) => void) | undefined
    setInteractiveZone(null)

    void getPlannerMap(zone.id).then(async data => {
      if (disposed) return
      setScene({ zoneId: zone.id, data })
      try {
        const { Map: MapLibreMap, Popup } = await import("maplibre-gl")
        if (disposed) return
        candidate = new MapLibreMap({
          container: target,
          style: createStyle(data, immersive),
          center: zone.center,
          zoom: 12.7,
          minZoom: 8.7,
          maxZoom: 17,
          attributionControl: false,
          scrollZoom: false,
          boxZoom: false,
          dragRotate: false,
          pitchWithRotate: false,
          renderWorldCopies: false,
          cooperativeGestures: true,
        })
        if (immersive) {
          showPopup = (feature, event) => {
            if (!candidate) return
            popupRef.current?.remove()
            const label = document.createElement("div")
            label.className = "scene-popup-label"
            label.textContent = feature.label
            label.style.setProperty("--popup-ink", feature.color)
            popupRef.current = new Popup({ closeButton: false, maxWidth: "210px", offset: 12, className: "scene-popup" })
              .setLngLat(event.lngLat).setDOMContent(label).addTo(candidate)
          }
        }
      } catch {
        // Render the already-loaded local road geometry when WebGL is unavailable.
        return
      }
      candidate.once("load", () => {
        if (!candidate || disposed) return
        mapRef.current = candidate
        const current = latest.current
        addHatch(candidate)
        updateMap(candidate, current.point, current.scaleKm, current.features)
        fitArea(candidate, zone, current.point, current.scaleKm, false, immersive)
        stopTrace.current = traceRoute(candidate, current.features)
        if (!immersive) candidate.getCanvas().style.cursor = "crosshair"
        onClick = event => {
          if (!immersive) {
            latest.current.onPointChange?.([event.lngLat.lng, event.lngLat.lat])
            return
          }
          const { x, y } = event.point
          const rendered = candidate?.queryRenderedFeatures([[x - 6, y - 6], [x + 6, y + 6]], { layers: pickable })
          const id = rendered?.[0]?.properties.id
          const feature = latest.current.features.find(item => item.id === id)
          if (feature) {
            latest.current.onFeatureClick?.(feature.id)
            showPopup?.(feature, event)
          }
        }
        candidate.on("click", onClick)
        resize = new ResizeObserver(() => candidate?.resize())
        resize.observe(target)
        setInteractiveZone(zone.id)
      })
    }).catch(() => { if (!disposed) setScene({ zoneId: zone.id, data: null }) })

    return () => {
      disposed = true
      resize?.disconnect()
      if (candidate && onClick) candidate.off("click", onClick)
      stopTrace.current?.()
      popupRef.current?.remove()
      candidate?.remove()
      mapRef.current = null
    }
  }, [zone, immersive])

  useEffect(() => {
    const map = mapRef.current
    if (!map) return
    updateMap(map, point, scaleKm, features)
    stopTrace.current?.()
    stopTrace.current = traceRoute(map, features)
  }, [point, scaleKm, features])

  useEffect(() => {
    const map = mapRef.current
    if (map) map.setFilter("scene-point-focus", ["all", ["==", ["geometry-type"], "Point"], ["==", ["get", "id"], selectedFeatureId ?? ""]])
    if (!selectedFeatureId) popupRef.current?.remove()
  }, [selectedFeatureId])

  useEffect(() => {
    if (zone && mapRef.current && pointForExtent && scaleKm) fitArea(mapRef.current, zone, pointForExtent, scaleKm, true, immersive)
  }, [zone, pointForExtent, scaleKm, immersive])

  function selectCenter() {
    if (!zone) return
    const center = mapRef.current?.getCenter()
    onPointChange?.(center ? [center.lng, center.lat] : zone.center)
  }

  return (
    <>
      <div className={clsx("atlas-canvas planner-atlas", immersive && "planner-atlas--immersive")} data-testid="planner-map">
        {!zone ? <EmptyAtlas /> : null}
        {zone && activeScene?.data && !isLive ? (
          <MapSketch zone={zone} data={activeScene.data} point={point} features={features} scaleKm={scaleKm} onFeatureClick={onFeatureClick} onPointChange={onPointChange} />
        ) : null}
        {zone && !activeScene ? <div className="planner-map-empty" role="status">Загружаем карту района…</div> : null}
        {zone && activeScene && !activeScene.data ? (
          <div className="planner-map-empty" role="status">{immersive ? "Карта района недоступна." : "Карта недоступна. Можно ввести координаты точки."}</div>
        ) : null}
        <div ref={canvas} className={clsx("atlas-webgl", isLive && "is-ready")} aria-label={zone ? `Карта зоны, ${zone.city}` : undefined} />
        <div className="atlas-shade" aria-hidden />
        {zone && isLive ? (
          <div className="atlas-controls">
            <Button className="icon-button" onClick={() => mapRef.current?.zoomIn({ duration: 0 })} aria-label="Приблизить карту"><Plus size={17} aria-hidden /></Button>
            <Button className="icon-button" onClick={() => mapRef.current?.zoomOut({ duration: 0 })} aria-label="Отдалить карту"><Minus size={17} aria-hidden /></Button>
            <Button className="icon-button" onClick={() => { if (mapRef.current) fitArea(mapRef.current, zone, point, scaleKm, true, immersive) }} aria-label="Вернуться к зоне анализа"><LocateFixed size={17} aria-hidden /></Button>
          </div>
        ) : null}
        {activeScene?.data ? (
          <a className="atlas-credit" href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">{activeScene.data.attribution}</a>
        ) : null}
      </div>
      {zone && !immersive ? (
        <div className="planner-map-actions">
          <Button variant="outline" onClick={selectCenter}><MapPin size={16} aria-hidden /> Поставить точку в центре карты</Button>
          <span>Или нажмите на нужное место.</span>
        </div>
      ) : null}
    </>
  )
}

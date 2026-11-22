import { getPlannerGrid, getPlannerMap, type PlannerResult, type PlannerScale, type PlannerZoneId, type Position } from "@skeptik/core"
import clsx from "clsx"
import type { FeatureCollection, Geometry } from "geojson"
import { LocateFixed, Map, MapPin, Minus, Plus } from "lucide-react"
import type { GeoJSONSource, Map as MapInstance, StyleSpecification } from "maplibre-gl"
import { useEffect, useMemo, useRef, useState, type MouseEvent } from "react"
import { Button } from "./ui"

type AtlasZone = {
  id: PlannerZoneId
  city: string
  center: Position
  bounds: [Position, Position]
}

type AtlasData = Awaited<ReturnType<typeof getPlannerMap>>
type AtlasEvents = PlannerResult["events"]
const noFeatures = { type: "FeatureCollection" as const, features: [] }

function pointCollection(point: Position | null): FeatureCollection {
  return point ? {
    type: "FeatureCollection",
    features: [{ type: "Feature", geometry: { type: "Point", coordinates: point }, properties: {} }],
  } : noFeatures
}

function eventCollection(events: AtlasEvents): FeatureCollection {
  return {
    type: "FeatureCollection",
    features: events.flatMap(event => event.geometry ? [{
      type: "Feature" as const,
      geometry: event.geometry,
      properties: { id: event.id, status: event.status },
    }] : []),
  }
}

function createStyle(data: AtlasData): StyleSpecification {
  return {
    version: 8,
    sources: {
      roads: { type: "geojson", data: data.roads },
      places: { type: "geojson", data: data.places },
      area: { type: "geojson", data: noFeatures },
      pin: { type: "geojson", data: noFeatures },
      events: { type: "geojson", data: noFeatures },
    },
    layers: [
      { id: "background", type: "background", paint: { "background-color": "#101b18" } },
      { id: "area-fill", type: "fill", source: "area",
        paint: { "fill-color": "#70d1a6", "fill-opacity": 0.11 } },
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
          "circle-color": "#a1b9ab", "circle-opacity": 0.72,
        } },
      { id: "area-outline", type: "line", source: "area",
        paint: { "line-color": "#82dfb4", "line-width": 1.5, "line-dasharray": [3, 2], "line-opacity": 0.72 } },
      { id: "events-fill", type: "fill", source: "events", filter: ["==", "$type", "Polygon"],
        paint: { "fill-color": "#f9a57c", "fill-opacity": 0.18, "fill-outline-color": "#ffc19d" } },
      { id: "events-line", type: "line", source: "events", filter: ["!=", "$type", "Point"],
        paint: { "line-color": "#ffac81", "line-width": 3.3, "line-dasharray": [2, 1] } },
      { id: "events-pin", type: "circle", source: "events", filter: ["==", "$type", "Point"],
        paint: { "circle-radius": 6, "circle-color": "#ffac81", "circle-stroke-width": 2, "circle-stroke-color": "#101b18" } },
      { id: "pin-glow", type: "circle", source: "pin",
        paint: { "circle-radius": 17, "circle-color": "#80e5ac", "circle-opacity": 0.42, "circle-blur": 0.66 } },
      { id: "pin", type: "circle", source: "pin",
        paint: { "circle-radius": 7, "circle-color": "#e8ffe8", "circle-stroke-width": 2.5, "circle-stroke-color": "#235845" } },
    ],
  }
}

function updateMap(map: MapInstance, point: Position | null, scaleKm: PlannerScale | null, events: AtlasEvents) {
  map.getSource<GeoJSONSource>("pin")?.setData(pointCollection(point))
  map.getSource<GeoJSONSource>("area")?.setData(point && scaleKm ? getPlannerGrid(point, scaleKm) : noFeatures)
  map.getSource<GeoJSONSource>("events")?.setData(eventCollection(events))
}

function fitArea(map: MapInstance, zone: AtlasZone, point: Position | null, scaleKm: PlannerScale | null, animate = false) {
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

function MapSketch({ zone, data, point, scaleKm, events, onPointChange }: {
  zone: AtlasZone
  data: AtlasData
  point: Position | null
  scaleKm: PlannerScale | null
  events: AtlasEvents
  onPointChange: (point: Position) => void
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
    onPointChange([west + (x - inset) / width * xspan, north - (y - inset) / height * yspan])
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
        {events.map(event => event.geometry ? <g key={event.id}>{drawEvent(event.geometry)}</g> : null)}
      </g>
      {marker ? <circle cx={marker[0]} cy={marker[1]} r={8} fill="#e5fff0" stroke="#397455" strokeWidth={3} /> : null}
    </svg>
  )
}

export function PlannerMap({ zone, point, scaleKm, events, onPointChange }: {
  zone: AtlasZone | null
  point: Position | null
  scaleKm: PlannerScale | null
  events: AtlasEvents
  onPointChange: (point: Position) => void
}) {
  const canvas = useRef<HTMLDivElement>(null)
  const mapRef = useRef<MapInstance | null>(null)
  const latest = useRef({ point, scaleKm, events, onPointChange })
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

  useEffect(() => { latest.current = { point, scaleKm, events, onPointChange } }, [point, scaleKm, events, onPointChange])

  useEffect(() => {
    const target = canvas.current
    if (!zone || !target) return
    let disposed = false
    let candidate: MapInstance | undefined
    let resize: ResizeObserver | undefined
    let onClick: ((event: { lngLat: { lng: number; lat: number } }) => void) | undefined
    setInteractiveZone(null)

    void getPlannerMap(zone.id).then(async data => {
      if (disposed) return
      setScene({ zoneId: zone.id, data })
      try {
        const { Map: MapLibreMap } = await import("maplibre-gl")
        if (disposed) return
        candidate = new MapLibreMap({
          container: target,
          style: createStyle(data),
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
      } catch {
        // Render the already-loaded local road geometry when WebGL is unavailable.
        return
      }
      candidate.once("load", () => {
        if (!candidate || disposed) return
        mapRef.current = candidate
        const current = latest.current
        updateMap(candidate, current.point, current.scaleKm, current.events)
        fitArea(candidate, zone, current.point, current.scaleKm)
        candidate.getCanvas().style.cursor = "crosshair"
        onClick = ({ lngLat }) => latest.current.onPointChange([lngLat.lng, lngLat.lat])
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
      candidate?.remove()
      mapRef.current = null
    }
  }, [zone])

  useEffect(() => {
    if (mapRef.current) updateMap(mapRef.current, point, scaleKm, events)
  }, [point, scaleKm, events])

  useEffect(() => {
    if (zone && mapRef.current && pointForExtent && scaleKm) fitArea(mapRef.current, zone, pointForExtent, scaleKm, true)
  }, [zone, pointForExtent, scaleKm])

  function selectCenter() {
    if (!zone) return
    const center = mapRef.current?.getCenter()
    onPointChange(center ? [center.lng, center.lat] : zone.center)
  }

  return (
    <>
      <div className="atlas-canvas planner-atlas" data-testid="planner-map">
        {!zone ? <EmptyAtlas /> : null}
        {zone && activeScene?.data && !isLive ? (
          <MapSketch zone={zone} data={activeScene.data} point={point} events={events} scaleKm={scaleKm} onPointChange={onPointChange} />
        ) : null}
        {zone && !activeScene ? <div className="planner-map-empty" role="status">Загружаем карту района…</div> : null}
        {zone && activeScene && !activeScene.data ? (
          <div className="planner-map-empty" role="status">Карта недоступна. Можно ввести координаты точки.</div>
        ) : null}
        <div ref={canvas} className={clsx("atlas-webgl", isLive && "is-ready")} aria-label={zone ? `Карта зоны, ${zone.city}` : undefined} />
        <div className="atlas-shade" aria-hidden />
        {zone && isLive ? (
          <div className="atlas-controls">
            <Button className="icon-button" onClick={() => mapRef.current?.zoomIn({ duration: 0 })} aria-label="Приблизить карту"><Plus size={17} aria-hidden /></Button>
            <Button className="icon-button" onClick={() => mapRef.current?.zoomOut({ duration: 0 })} aria-label="Отдалить карту"><Minus size={17} aria-hidden /></Button>
            <Button className="icon-button" onClick={() => { if (mapRef.current) fitArea(mapRef.current, zone, point, scaleKm) }} aria-label="Вернуться к зоне анализа"><LocateFixed size={17} aria-hidden /></Button>
          </div>
        ) : null}
        {activeScene?.data ? (
          <a className="atlas-credit" href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">{activeScene.data.attribution}</a>
        ) : null}
      </div>
      {zone ? (
        <div className="planner-map-actions">
          <Button variant="outline" onClick={selectCenter}><MapPin size={16} aria-hidden /> Поставить точку в центре карты</Button>
          <span>Или нажмите на нужное место.</span>
        </div>
      ) : null}
    </>
  )
}

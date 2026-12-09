/**
 * map.js — MapLibre GL JS: базовые карты, граница города, зона анализа,
 * маркеры мест с кластеризацией и синхронизацией с интерфейсом.
 */

import { BASEMAPS, CONTEXT_GROUPS, COMPETITOR_COLOR } from './config.js';
import { boundaryToGeoJSON, circlePolygon } from './geo.js';

const MAPTILER_KEY = 'sm:maptilerKey';

export function getMapTilerKey() {
  try { return (localStorage.getItem(MAPTILER_KEY) || '').trim(); } catch { return ''; }
}
export function setMapTilerKey(v) {
  try {
    const s = String(v || '').trim();
    if (s) localStorage.setItem(MAPTILER_KEY, s); else localStorage.removeItem(MAPTILER_KEY);
  } catch { /* ignore */ }
}

function styleFor(key) {
  const mt = getMapTilerKey();
  if (mt && key !== 'satellite') {
    const id = key === 'detailed' ? 'streets-v2' : 'dataviz-light';
    return `https://api.maptiler.com/maps/${id}/style.json?key=${encodeURIComponent(mt)}`;
  }
  if (mt && key === 'satellite') {
    return `https://api.maptiler.com/maps/hybrid/style.json?key=${encodeURIComponent(mt)}`;
  }
  return (BASEMAPS[key] || BASEMAPS.light).style;
}

const GROUP_COLORS = {
  competitors: COMPETITOR_COLOR,
  transport: CONTEXT_GROUPS.transport.color,
  anchors: CONTEXT_GROUPS.anchors.color,
  construction: CONTEXT_GROUPS.construction.color,
  search: '#2747d4',
};

const EMPTY = { type: 'FeatureCollection', features: [] };
const FUTURE_MARKERS = [
  { status: 'official', color: '#2747d4', stroke: '#fff', offset: [-10, 7] },
  { status: 'plan', color: '#edaa42', stroke: '#604116', offset: [10, 7] },
];

export class MapView {
  constructor(container, { onMapClick, onPlaceClick, onFutureClick, onReady, onLoading } = {}) {
    this.container = container;
    this.onMapClick = onMapClick || (() => {});
    this.onPlaceClick = onPlaceClick || (() => {});
    this.onFutureClick = onFutureClick || (() => {});
    this.onReady = onReady || (() => {});
    this.onLoading = onLoading || (() => {});
    this.styleKey = 'light';
    this.data = { boundary: EMPTY, mask: EMPTY, zone: EMPTY, places: EMPTY, search: EMPTY, future: EMPTY };
    this.futureMode = false;
    this.futureSelectedId = null;
    this.selectedId = null;
    this.pin = null;
    this.pinPosition = null;
    this.visibleGroups = new Set(['competitors', 'transport', 'anchors', 'construction']);
    this.pinDraggable = true;
  }

  init(city) {
    if (!window.maplibregl) throw new Error('MapLibre не загрузился');
    this.map = new maplibregl.Map({
      container: this.container,
      style: styleFor(this.styleKey),
      center: city.center,
      zoom: city.zoom,
      minZoom: 4,
      maxZoom: 19,
      attributionControl: false,
      cooperativeGestures: window.matchMedia('(pointer: coarse)').matches,
      locale: {
        'NavigationControl.ZoomIn': 'Приблизить',
        'NavigationControl.ZoomOut': 'Отдалить',
        'NavigationControl.ResetBearing': 'Сбросить поворот',
        'GeolocateControl.FindMyLocation': 'Моё местоположение',
        'CooperativeGesturesHandler.MobileHelpText': 'Двумя пальцами — перемещение карты',
        'CooperativeGesturesHandler.WindowsHelpText': 'Ctrl + колесо — масштаб',
        'CooperativeGesturesHandler.MacHelpText': '⌘ + колесо — масштаб',
      },
    });
    this.map.addControl(new maplibregl.AttributionControl({
      compact: true,
      customAttribution: 'Данные мест: © участники <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>',
    }), 'bottom-right');
    this.map.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'bottom-right');
    this.map.addControl(new maplibregl.ScaleControl({ unit: 'metric' }), 'bottom-left');

    this.map.on('dataloading', () => this.onLoading(true));
    this.map.on('idle', () => this.onLoading(false));
    this.map.on('style.load', () => this._onStyleLoad());
    this.map.on('click', (e) => {
      const hits = this.map.queryRenderedFeatures(e.point, { layers: this._interactiveLayers() });
      const future = hits.find((hit) => hit.layer.id.startsWith('future-points-'));
      if (future) {
        this.onFutureClick(future.properties.id);
        return;
      }
      if (hits.length) return; // клик по маркеру обрабатывается отдельно
      this.onMapClick({ lng: e.lngLat.lng, lat: e.lngLat.lat });
    });
    this.map.once('load', () => this.onReady());
    return this;
  }

  /** Снимок текущего вида карты для отчёта (JPEG data URL) или null. */
  snapshot() {
    return new Promise((resolve) => {
      const m = this.map;
      if (!m) { resolve(null); return; }
      const timer = setTimeout(() => resolve(null), 3000);
      m.once('render', () => {
        clearTimeout(timer);
        try { resolve(m.getCanvas().toDataURL('image/jpeg', 0.85)); } catch { resolve(null); }
      });
      if (typeof m.triggerRepaint === 'function') m.triggerRepaint(); else m.fire?.('render');
    });
  }

  _interactiveLayers() {
    return (this.futureMode ? FUTURE_MARKERS.map(({ status }) => `future-points-${status}`) : ['places-points', 'places-clusters', 'search-points'])
      .filter((id) => this.map.getLayer(id));
  }

  /** Подменяет подписи на русские (name:ru), где они есть в данных OSM. */
  _localizeLabels() {
    const style = this.map.getStyle();
    if (!style?.layers) return;
    style.layers.forEach((layer) => {
      if (layer.type !== 'symbol') return;
      const tf = layer.layout?.['text-field'];
      if (!tf) return;
      const s = JSON.stringify(tf);
      if (!/name/.test(s) || /\bref\b/.test(s)) return;
      try {
        this.map.setLayoutProperty(layer.id, 'text-field', [
          'coalesce', ['get', 'name:ru'], ['get', 'name'], ['get', 'name:latin'],
        ]);
      } catch { /* слой может не поддерживать выражение */ }
    });
  }

  _onStyleLoad() {
    this._localizeLabels();
    const m = this.map;
    const add = (id, src) => { if (!m.getSource(id)) m.addSource(id, src); };

    add('mask', { type: 'geojson', data: this.data.mask });
    add('boundary', { type: 'geojson', data: this.data.boundary });
    add('zone', { type: 'geojson', data: this.data.zone });
    add('places', { type: 'geojson', data: this.data.places, cluster: true, clusterRadius: 38, clusterMaxZoom: 15 });
    add('search', { type: 'geojson', data: this.data.search });
    add('future', { type: 'geojson', data: this.data.future });

    const layer = (def) => { if (!m.getLayer(def.id)) m.addLayer(def); };
    layer({ id: 'mask-fill', type: 'fill', source: 'mask', paint: { 'fill-color': '#26302c', 'fill-opacity': 0.12 } });
    layer({ id: 'boundary-line', type: 'line', source: 'boundary', paint: { 'line-color': '#26302c', 'line-width': 1.4, 'line-opacity': 0.55, 'line-dasharray': [3, 2] } });
    layer({ id: 'zone-fill', type: 'fill', source: 'zone', paint: { 'fill-color': '#2747d4', 'fill-opacity': 0.06 } });
    layer({ id: 'zone-line', type: 'line', source: 'zone', paint: { 'line-color': '#2747d4', 'line-width': 2, 'line-opacity': 0.8 } });

    layer({
      id: 'places-clusters', type: 'circle', source: 'places', filter: ['has', 'point_count'],
      paint: {
        'circle-color': '#ffffff', 'circle-stroke-color': '#26302c', 'circle-stroke-width': 1.5,
        'circle-radius': ['step', ['get', 'point_count'], 13, 20, 17, 80, 22],
      },
    });
    layer({
      id: 'places-cluster-count', type: 'symbol', source: 'places', filter: ['has', 'point_count'],
      layout: { 'text-field': ['get', 'point_count_abbreviated'], 'text-size': 12, 'text-font': ['Noto Sans Bold'], 'text-allow-overlap': true },
      paint: { 'text-color': '#26302c' },
    });
    layer({
      id: 'places-points', type: 'circle', source: 'places', filter: ['!', ['has', 'point_count']],
      paint: {
        'circle-color': ['match', ['get', 'group'],
          'competitors', GROUP_COLORS.competitors,
          'transport', GROUP_COLORS.transport,
          'anchors', GROUP_COLORS.anchors,
          'construction', GROUP_COLORS.construction,
          '#555'],
        'circle-radius': ['case', ['boolean', ['feature-state', 'selected'], false], 9, ['==', ['get', 'group'], 'transport'], 4.5, 6.5],
        'circle-stroke-color': ['case', ['boolean', ['feature-state', 'selected'], false], '#111', '#ffffff'],
        'circle-stroke-width': ['case', ['boolean', ['feature-state', 'selected'], false], 3, 1.6],
      },
    });
    layer({
      id: 'search-points', type: 'circle', source: 'search',
      paint: { 'circle-color': GROUP_COLORS.search, 'circle-radius': 7, 'circle-stroke-color': '#fff', 'circle-stroke-width': 2 },
    });
    layer({
      id: 'search-labels', type: 'symbol', source: 'search', minzoom: 12,
      layout: { 'text-field': ['get', 'name'], 'text-size': 12, 'text-offset': [0, 1.2], 'text-anchor': 'top', 'text-font': ['Noto Sans Regular'], 'text-max-width': 12 },
      paint: { 'text-color': '#1b2440', 'text-halo-color': '#fff', 'text-halo-width': 1.5 },
    });
    for (const { status, color, stroke, offset } of FUTURE_MARKERS) {
      const translate = { 'circle-translate': offset, 'circle-translate-anchor': 'viewport' };
      layer({
        id: `future-highlight-${status}`, type: 'circle', source: 'future', filter: this._futureHighlightFilter(status),
        paint: { ...translate, 'circle-radius': 12, 'circle-color': '#fff8ec', 'circle-opacity': 0.8, 'circle-stroke-color': color, 'circle-stroke-width': 2 },
      });
      layer({
        id: `future-points-${status}`, type: 'circle', source: 'future', filter: ['==', ['get', 'status'], status],
        paint: { ...translate, 'circle-radius': 7, 'circle-color': color, 'circle-stroke-color': stroke, 'circle-stroke-width': 2 },
      });
    }

    if (!this._handlersBound) {
      this._handlersBound = true;
      ['places-points', 'search-points'].forEach((id) => {
        m.on('click', id, (e) => {
          const f = e.features?.[0];
          if (f) this.onPlaceClick(f.properties.id, f.layer.id === 'search-points' ? 'search' : 'zone');
        });
        m.on('mouseenter', id, () => { m.getCanvas().style.cursor = 'pointer'; });
        m.on('mouseleave', id, () => { m.getCanvas().style.cursor = ''; });
      });
      m.on('click', 'places-clusters', async (e) => {
        const f = e.features?.[0];
        if (!f) return;
        const zoom = await m.getSource('places').getClusterExpansionZoom(f.properties.cluster_id);
        m.easeTo({ center: f.geometry.coordinates, zoom });
      });
      m.on('mouseenter', 'places-clusters', () => { m.getCanvas().style.cursor = 'pointer'; });
      m.on('mouseleave', 'places-clusters', () => { m.getCanvas().style.cursor = ''; });
      for (const { status } of FUTURE_MARKERS) {
        m.on('mouseenter', `future-points-${status}`, () => { m.getCanvas().style.cursor = 'pointer'; });
        m.on('mouseleave', `future-points-${status}`, () => { m.getCanvas().style.cursor = ''; });
      }
    }
    this._applyFutureMode();
    this._applyGroupFilter();
    if (this.selectedId) this._setSelectedState(this.selectedId, true);
  }

  _set(sourceId, data) {
    this.data[sourceId] = data;
    const src = this.map?.getSource(sourceId);
    if (src) src.setData(data);
  }

  setFutureMode(active) {
    this.futureMode = active;
    this._applyFutureMode();
  }

  _applyFutureMode() {
    const map = this.map;
    if (!map) return;
    for (const id of ['places-clusters', 'places-cluster-count', 'places-points', 'search-points', 'search-labels']) {
      if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', this.futureMode ? 'none' : 'visible');
    }
    for (const { status } of FUTURE_MARKERS) {
      for (const id of [`future-highlight-${status}`, `future-points-${status}`]) {
        if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', this.futureMode ? 'visible' : 'none');
      }
    }
    this._updateFutureHighlight();
  }

  _futureHighlightFilter(status) {
    return ['all', ['==', ['get', 'status'], status], ['==', ['get', 'id'], this.futureSelectedId ?? '']];
  }

  _updateFutureHighlight() {
    for (const { status } of FUTURE_MARKERS) {
      const id = `future-highlight-${status}`;
      if (this.map?.getLayer(id)) this.map.setFilter(id, this._futureHighlightFilter(status));
    }
  }

  setFutureEvents(events) {
    this._set('future', {
      type: 'FeatureCollection',
      features: events.flatMap((event) => event.coordinates ? [{
        type: 'Feature',
        geometry: { type: 'Point', coordinates: event.coordinates },
        properties: { id: event.id, status: event.status },
      }] : []),
    });
  }

  focusFutureEvent(event, { fly = false } = {}) {
    this.futureSelectedId = event?.id ?? null;
    const map = this.map;
    if (!map) return;
    this._updateFutureHighlight();
    if (fly && event?.coordinates) {
      map.easeTo({
        center: event.coordinates,
        duration: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 550,
      });
    }
  }

  setBasemap(key) {
    this.styleKey = key;
    this.map.setStyle(styleFor(key));
  }

  setBoundary(boundary) {
    this._set('boundary', boundaryToGeoJSON(boundary));
    if (!boundary || boundary.approximate) {
      this._set('mask', EMPTY);
      return;
    }
    const world = [[-180, -85], [180, -85], [180, 85], [-180, 85], [-180, -85]];
    this._set('mask', {
      type: 'FeatureCollection',
      features: [{ type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [world, ...boundary.outer] } }],
    });
  }

  setZone(lng, lat, radiusM) {
    this._set('zone', lng == null ? EMPTY : circlePolygon(lng, lat, radiusM));
  }

  setPlaces(places) {
    this._setSelectedState(this.selectedId, false);
    this.placeIndex = new Map();
    const features = places.map((p, i) => {
      this.placeIndex.set(p.id, i + 1);
      return {
        type: 'Feature',
        id: i + 1,
        geometry: { type: 'Point', coordinates: [p.lon, p.lat] },
        properties: { id: p.id, group: p.group, name: p.displayName },
      };
    });
    this._set('places', { type: 'FeatureCollection', features });
    if (this.selectedId) this._setSelectedState(this.selectedId, true);
  }

  setSearchResults(results) {
    this._set('search', {
      type: 'FeatureCollection',
      features: results.map((r) => ({
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [r.lon, r.lat] },
        properties: { id: r.id, name: r.name },
      })),
    });
  }

  setVisibleGroups(groups) {
    this.visibleGroups = new Set(groups);
    this._applyGroupFilter();
  }

  _applyGroupFilter() {
    if (!this.map?.getLayer('places-points')) return;
    const list = [...this.visibleGroups];
    this.map.setFilter('places-points', ['all', ['!', ['has', 'point_count']], ['in', ['get', 'group'], ['literal', list]]]);
  }

  _setSelectedState(id, value) {
    if (!id || !this.placeIndex || !this.map?.getSource('places')) return;
    const fid = this.placeIndex.get(id);
    if (fid) {
      try { this.map.setFeatureState({ source: 'places', id: fid }, { selected: value }); } catch { /* ignore */ }
    }
  }

  select(id) {
    this._setSelectedState(this.selectedId, false);
    this.selectedId = id;
    this._setSelectedState(id, true);
  }

  setPin(lng, lat, { draggable = true, onDrag } = {}) {
    if (lng == null) {
      this.pin?.remove();
      this.pin = null;
      this.pinPosition = null;
      return;
    }
    if (!this.pin) {
      const el = document.createElement('div');
      el.className = 'map-pin';
      el.setAttribute('aria-label', 'Выбранная точка');
      el.innerHTML = '<span class="map-pin-head"></span><span class="map-pin-foot"></span>';
      this.pin = new maplibregl.Marker({ element: el, draggable, anchor: 'bottom' }).setLngLat([lng, lat]).addTo(this.map);
      this.pin.on('dragend', () => {
        const ll = this.pin.getLngLat();
        this.pinPosition = { lng: ll.lng, lat: ll.lat };
        this._onDrag?.(this.pinPosition);
      });
    } else {
      this.pin.setLngLat([lng, lat]);
      this.pin.setDraggable(draggable);
    }
    this._onDrag = onDrag;
    this.pinPosition = { lng, lat };
  }

  flyTo(lng, lat, zoom) {
    this.map.flyTo({ center: [lng, lat], zoom: zoom ?? Math.max(this.map.getZoom(), 15), duration: 800, essential: true, padding: this._padding() });
  }

  fitBbox(bbox) {
    const [w, s, e, n] = bbox;
    this.map.fitBounds([[w, s], [e, n]], { padding: 40, duration: 900, maxZoom: 13 });
  }

  fitRadius(lng, lat, radiusM) {
    const dx = radiusM / (111320 * Math.cos((lat * Math.PI) / 180));
    const dy = radiusM / 110540;
    this.map.fitBounds([[lng - dx, lat - dy], [lng + dx, lat + dy]], { padding: this._padding(40), duration: 900 });
  }

  _padding(base = 0) {
    return { top: base, bottom: base, left: base, right: base };
  }

  getBounds() {
    const b = this.map.getBounds();
    return [b.getWest(), b.getSouth(), b.getEast(), b.getNorth()];
  }

  getCenter() {
    const c = this.map.getCenter();
    return { lng: c.lng, lat: c.lat };
  }

  resize() { this.map?.resize(); }
}

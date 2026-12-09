/**
 * geo.js — географическое ядро: Overpass-клиент, границы городов,
 * проверка «точка внутри полигона», расстояния.
 *
 * Ключевая идея: каждый объект и каждый результат поиска проходит проверку
 * на принадлежность административной границе выбранного города (OSM),
 * а не прямоугольнику. Прошлый прямоугольник Алматы [[76.5,43.0],[77.3,43.5]]
 * захватывал Талгар, Каскелен и пригороды Алматинской области.
 */

import { OVERPASS_ENDPOINTS } from './config.js';

const CACHE_PREFIX = 'sm:v3:';
const BOUNDARY_TTL = 1000 * 60 * 60 * 24 * 14; // 14 дней

// ── Кэш (localStorage с защитой от ошибок) ───────────────────────────────────
export function cacheGet(key, ttlMs) {
  try {
    const raw = localStorage.getItem(CACHE_PREFIX + key);
    if (!raw) return null;
    const { t, v } = JSON.parse(raw);
    if (ttlMs && Date.now() - t > ttlMs) return null;
    return v;
  } catch {
    return null;
  }
}

export function cacheSet(key, value) {
  try {
    localStorage.setItem(CACHE_PREFIX + key, JSON.stringify({ t: Date.now(), v: value }));
  } catch {
    /* переполнение или приватный режим — работаем без кэша */
  }
}

// ── Overpass ─────────────────────────────────────────────────────────────────
export class GeoError extends Error {
  constructor(message, kind = 'network') {
    super(message);
    this.kind = kind;
  }
}

/** Один запрос к одному зеркалу Overpass. */
async function overpassOne(endpoint, query, signal) {
  let res;
  try {
    res = await fetch(endpoint, {
      method: 'POST',
      body: 'data=' + encodeURIComponent(query),
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      signal,
    });
  } catch (e) {
    throw new GeoError(signal.aborted ? 'OpenStreetMap не ответил вовремя' : 'Нет связи с OpenStreetMap', signal.aborted ? 'timeout' : 'network');
  }
  if (res.status === 429 || res.status === 504) throw new GeoError('Сервер OpenStreetMap перегружен', 'busy');
  if (!res.ok) throw new GeoError(`Overpass ответил ${res.status}`, 'http');
  const json = await res.json();
  if (json?.remark && /runtime error|timed out/i.test(json.remark)) {
    throw new GeoError('Запрос к OpenStreetMap не уложился во время', 'timeout');
  }
  if (json?.error || !Array.isArray(json?.elements)) {
    throw new GeoError('Сервер Overpass не вернул список объектов', 'upstream');
  }
  return json;
}

/**
 * Выполняет запрос Overpass QL сразу на всех зеркалах и берёт первый успешный ответ.
 * Публичные серверы часто перегружены, поэтому опрашивать их по очереди слишком долго.
 * Остальные запросы отменяются, как только пришёл ответ.
 */
export async function overpass(query, { signal, timeoutMs = 30000 } = {}) {
  if (signal?.aborted) throw new GeoError('Запрос отменён', 'aborted');
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  const onAbort = () => ctrl.abort();
  signal?.addEventListener('abort', onAbort, { once: true });
  try {
    return await Promise.any(OVERPASS_ENDPOINTS.map((ep) => overpassOne(ep, query, ctrl.signal)));
  } catch (agg) {
    if (signal?.aborted) throw new GeoError('Запрос отменён', 'aborted');
    const errs = agg.errors || [];
    throw errs.find((e) => e.kind === 'busy') || errs.find((e) => e.kind === 'timeout') || errs[0]
      || new GeoError('OpenStreetMap недоступен');
  } finally {
    clearTimeout(timer);
    ctrl.abort();
    signal?.removeEventListener('abort', onAbort);
  }
}

// ── Границы городов ──────────────────────────────────────────────────────────

/**
 * Собирает замкнутые кольца из набора линий (ways) отношения-границы.
 * Линии в OSM идут в произвольном порядке и направлении — склеиваем по концам.
 */
export function assembleRings(ways) {
  const key = (p) => `${p[0].toFixed(7)},${p[1].toFixed(7)}`;
  const pool = ways.filter((w) => w.length >= 2).map((w) => w.slice());
  const rings = [];

  while (pool.length) {
    let ring = pool.shift();
    let guard = 0;
    while (key(ring[0]) !== key(ring[ring.length - 1]) && guard++ < 100000) {
      const tail = key(ring[ring.length - 1]);
      const idx = pool.findIndex((w) => key(w[0]) === tail || key(w[w.length - 1]) === tail);
      if (idx === -1) break; // разрыв — оставляем незамкнутым, замкнём принудительно
      const next = pool.splice(idx, 1)[0];
      if (key(next[0]) === tail) ring = ring.concat(next.slice(1));
      else ring = ring.concat(next.reverse().slice(1));
    }
    if (ring.length >= 4) {
      if (key(ring[0]) !== key(ring[ring.length - 1])) ring.push(ring[0]);
      rings.push(ring);
    }
  }
  return rings;
}

/** Ray casting для одного кольца. */
function inRing(lng, lat, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    if ((yi > lat) !== (yj > lat) && lng < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) {
      inside = !inside;
    }
  }
  return inside;
}

/**
 * Точка внутри мультиполигона (внешние кольца минус внутренние).
 * boundary = { outer: [ring...], inner: [ring...], bbox }
 */
export function pointInBoundary(lng, lat, boundary) {
  if (!boundary) return false;
  const [minX, minY, maxX, maxY] = boundary.bbox;
  if (lng < minX || lng > maxX || lat < minY || lat > maxY) return false;
  if (boundary.approximate) return true; // запасной вариант — только bbox
  const inOuter = boundary.outer.some((r) => inRing(lng, lat, r));
  if (!inOuter) return false;
  return !boundary.inner.some((r) => inRing(lng, lat, r));
}

function bboxOf(rings) {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  rings.forEach((r) => r.forEach(([x, y]) => {
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
  }));
  return [minX, minY, maxX, maxY];
}

/** Упрощение кольца: округление до ~1 м и удаление дублей (экономит localStorage). */
function compactRing(ring) {
  const out = [];
  let prev = '';
  for (const [x, y] of ring) {
    const p = [Math.round(x * 1e5) / 1e5, Math.round(y * 1e5) / 1e5];
    const k = p.join(',');
    if (k !== prev) out.push(p);
    prev = k;
  }
  return out;
}

/**
 * Строит boundary из ответа Overpass (`out geom` по relation).
 * Экспортируется для тестов.
 */
export function boundaryFromOverpass(json, city) {
  const rels = (json.elements || []).filter(
    (el) => el.type === 'relation' && el.tags && el.tags.boundary === 'administrative'
      && String(el.tags.admin_level) === city.adminLevel,
  );
  const matchName = (el) => ['name', 'name:ru', 'name:en', 'name:kk', 'int_name']
    .some((k) => el.tags[k] && city.nameRe.test(el.tags[k]));
  const rel = rels.find(matchName) || null;
  if (!rel) return null;

  const outerWays = [];
  const innerWays = [];
  (rel.members || []).forEach((m) => {
    if (m.type !== 'way' || !Array.isArray(m.geometry)) return;
    const line = m.geometry.map((g) => [g.lon, g.lat]);
    (m.role === 'inner' ? innerWays : outerWays).push(line);
  });

  const outer = assembleRings(outerWays).map(compactRing);
  const inner = assembleRings(innerWays).map(compactRing);
  if (!outer.length) return null;

  return {
    osmId: rel.id,
    areaId: 3600000000 + rel.id,
    name: rel.tags['name:ru'] || rel.tags.name,
    outer,
    inner,
    bbox: bboxOf(outer),
    approximate: false,
  };
}

/**
 * Загружает границу города. Порядок:
 * 1) готовый файл data/boundaries/<город>.json, лежащий на самом сайте (быстро, без внешних серверов);
 * 2) кэш браузера;
 * 3) запрос в Overpass (если файла нет);
 * 4) запасной прямоугольник.
 * Никогда не бросает, кроме отмены пользователем.
 */
export async function loadCityBoundary(city, { signal } = {}) {
  try {
    const res = await fetch(new URL(`../data/boundaries/${city.id}.json`, import.meta.url), { signal });
    if (res.ok) {
      const b = await res.json();
      if (b && Array.isArray(b.outer) && b.outer.length) return { ...b, bbox: b.bbox || bboxOf(b.outer), approximate: false };
    }
  } catch (e) {
    if (signal?.aborted) throw new GeoError('Запрос отменён', 'aborted');
  }

  const cached = cacheGet(`boundary:${city.id}`, BOUNDARY_TTL);
  if (cached) return cached;

  const [lng, lat] = city.probe;
  // «out body geom»: нужны участники отношения с геометрией. «out tags geom» отдаёт только теги.
  const q = `[out:json][timeout:25];
is_in(${lat},${lng})->.a;
rel(pivot.a)["boundary"="administrative"]["admin_level"="${city.adminLevel}"];
out body geom;`;

  try {
    const json = await overpass(q, { signal, timeoutMs: 30000 });
    const boundary = boundaryFromOverpass(json, city);
    if (boundary) {
      cacheSet(`boundary:${city.id}`, boundary);
      return boundary;
    }
  } catch (e) {
    if (e.kind === 'aborted') throw e;
  }
  return approximateBoundary(city);
}

export function approximateBoundary(city) {
  const [minX, minY, maxX, maxY] = city.fallbackBbox;
  const ring = [[minX, minY], [maxX, minY], [maxX, maxY], [minX, maxY], [minX, minY]];
  return { osmId: null, areaId: null, name: city.name, outer: [ring], inner: [], bbox: city.fallbackBbox, approximate: true };
}

export function boundaryToGeoJSON(boundary) {
  if (!boundary || boundary.approximate) return { type: 'FeatureCollection', features: [] };
  return {
    type: 'FeatureCollection',
    features: [{
      type: 'Feature',
      properties: {},
      geometry: {
        type: 'MultiPolygon',
        coordinates: boundary.outer.map((r) => [r]),
      },
    }],
  };
}

// ── Геометрия ────────────────────────────────────────────────────────────────
export function haversine(lat1, lng1, lat2, lng2) {
  const R = 6371000;
  const toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a = Math.sin(dLat / 2) ** 2
    + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export function circlePolygon(lng, lat, radiusM, steps = 72) {
  const coords = [];
  const dx = radiusM / (111320 * Math.cos((lat * Math.PI) / 180));
  const dy = radiusM / 110540;
  for (let i = 0; i <= steps; i++) {
    const t = (i / steps) * Math.PI * 2;
    coords.push([lng + dx * Math.cos(t), lat + dy * Math.sin(t)]);
  }
  return { type: 'FeatureCollection', features: [{ type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [coords] } }] };
}

export function formatDistance(m) {
  if (m == null || Number.isNaN(m)) return '';
  return m < 1000 ? `${Math.round(m / 10) * 10} м` : `${(m / 1000).toFixed(1).replace('.', ',')} км`;
}

export function formatCoords(lat, lng) {
  return `${lat.toFixed(5)}, ${lng.toFixed(5)}`;
}

/**
 * Разбирает строку координат: «43.238, 76.889», «43,238 76,889», «43.238;76.889».
 * Возвращает {lat, lng} или null. Порядок — широта, долгота (как в 2GIS/Google).
 */
export function parseCoordinates(input) {
  const s = String(input || '').trim();
  const m = s.match(/^(-?\d{1,2}(?:[.,]\d+)?)\s*[,;\s]\s*(-?\d{1,3}(?:[.,]\d+)?)$/);
  if (!m) return null;
  const a = parseFloat(m[1].replace(',', '.'));
  const b = parseFloat(m[2].replace(',', '.'));
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  if (Math.abs(a) > 90 || Math.abs(b) > 180) return null;
  return { lat: a, lng: b };
}

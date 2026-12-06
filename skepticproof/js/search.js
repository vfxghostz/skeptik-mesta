/**
 * search.js — поиск по названию, адресу, координатам и категориям.
 *
 * Источники: Photon (подсказки при вводе) и Nominatim (поиск по Enter).
 * Оба основаны на OpenStreetMap. Каждый результат проверяется на попадание
 * в административную границу выбранного города; результаты из других городов
 * не показываются как «места города», а выносятся в отдельную подсказку.
 */

import { PHOTON_URL, NOMINATIM_URL, BUSINESS_CATEGORIES, CITIES } from './config.js';
import { parseCoordinates, pointInBoundary } from './geo.js';
import { typeLabel, formatAddress } from './places.js';

export function detectCategory(query) {
  const q = query.trim().toLowerCase();
  if (q.length < 3) return null;
  for (const [id, cat] of Object.entries(BUSINESS_CATEGORIES)) {
    if (cat.keywords.some((k) => q === k || q === `${k}и` || q === `${k}ы` || (q.length >= 5 && k.startsWith(q)))) {
      return id;
    }
  }
  return null;
}

function photonToResult(f, provider) {
  const p = f.properties || {};
  const [lon, lat] = f.geometry?.coordinates || [];
  const tags = {};
  if (p.osm_key && p.osm_value) tags[p.osm_key] = p.osm_value;
  const street = [p.street, p.housenumber].filter(Boolean).join(', ');
  return {
    id: p.osm_type && p.osm_id ? `${{ N: 'node', W: 'way', R: 'relation' }[p.osm_type] || 'node'}/${p.osm_id}` : `photon/${lat},${lon}`,
    name: p.name || street || 'Без названия',
    type: tags ? typeLabel(tags) : '',
    address: street || '',
    district: p.district || p.locality || '',
    cityName: p.city || p.state || '',
    lat, lon,
    provider,
    osmType: { N: 'node', W: 'way', R: 'relation' }[p.osm_type] || null,
    osmId: p.osm_id || null,
    raw: p,
  };
}

function nominatimToResult(r) {
  const tags = { [r.category || r.class]: r.type };
  const a = r.address || {};
  const street = [a.road, a.house_number].filter(Boolean).join(', ');
  return {
    id: r.osm_type && r.osm_id ? `${r.osm_type}/${r.osm_id}` : `nominatim/${r.place_id}`,
    name: r.name || street || (r.display_name || '').split(',')[0],
    type: typeLabel(tags),
    address: street,
    district: a.suburb || a.city_district || '',
    cityName: a.city || a.town || a.state || '',
    lat: parseFloat(r.lat),
    lon: parseFloat(r.lon),
    provider: 'Nominatim',
    osmType: r.osm_type || null,
    osmId: r.osm_id || null,
    raw: r,
  };
}

/** Распределяет результаты: внутри города / в другом поддерживаемом городе / вне. */
export function partitionByCity(results, cityId, boundaries) {
  const inside = [];
  const elsewhere = [];
  for (const r of results) {
    if (!Number.isFinite(r.lat) || !Number.isFinite(r.lon)) continue;
    if (pointInBoundary(r.lon, r.lat, boundaries[cityId])) {
      inside.push(r);
      continue;
    }
    const other = Object.keys(CITIES).find((id) => id !== cityId && boundaries[id] && pointInBoundary(r.lon, r.lat, boundaries[id]));
    if (other) elsewhere.push({ ...r, otherCity: other });
  }
  const dedupe = (arr) => {
    const seen = new Set();
    return arr.filter((r) => {
      const k = r.osmId ? `${r.osmType}${r.osmId}` : `${r.name}|${r.lat.toFixed(4)}|${r.lon.toFixed(4)}`;
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
  };
  return { inside: dedupe(inside), elsewhere: dedupe(elsewhere) };
}

/** Подсказки при вводе (Photon). bbox ограничивает поиск, полигон — уточняет. */
export async function suggest(query, city, boundary, { signal } = {}) {
  const [w, s, e, n] = boundary?.bbox || city.fallbackBbox;
  const url = new URL(PHOTON_URL);
  url.searchParams.set('q', query);
  url.searchParams.set('limit', '15');
  url.searchParams.set('bbox', [w, s, e, n].map((v) => v.toFixed(4)).join(','));
  url.searchParams.set('lat', String(city.center[1]));
  url.searchParams.set('lon', String(city.center[0]));
  const res = await fetch(url, { signal });
  if (!res.ok) throw new Error(`Photon ${res.status}`);
  const json = await res.json();
  return (json.features || []).map((f) => photonToResult(f, 'Photon'));
}

/** Полный поиск (Nominatim) — только по явному действию пользователя (правила Nominatim). */
export async function searchFull(query, city, boundary, { signal } = {}) {
  const [w, s, e, n] = boundary?.bbox || city.fallbackBbox;
  const url = new URL(`${NOMINATIM_URL}/search`);
  url.searchParams.set('q', query);
  url.searchParams.set('format', 'jsonv2');
  url.searchParams.set('addressdetails', '1');
  url.searchParams.set('limit', '20');
  url.searchParams.set('countrycodes', 'kz');
  url.searchParams.set('accept-language', 'ru');
  url.searchParams.set('viewbox', `${w},${n},${e},${s}`);
  url.searchParams.set('bounded', '1');
  const res = await fetch(url, { signal });
  if (!res.ok) throw new Error(`Nominatim ${res.status}`);
  const json = await res.json();
  return json.map(nominatimToResult);
}

/** Поиск без ограничения областью — чтобы подсказать «это в другом городе». */
export async function searchKazakhstan(query, { signal } = {}) {
  const url = new URL(`${NOMINATIM_URL}/search`);
  url.searchParams.set('q', query);
  url.searchParams.set('format', 'jsonv2');
  url.searchParams.set('addressdetails', '1');
  url.searchParams.set('limit', '10');
  url.searchParams.set('countrycodes', 'kz');
  url.searchParams.set('accept-language', 'ru');
  const res = await fetch(url, { signal });
  if (!res.ok) throw new Error(`Nominatim ${res.status}`);
  return (await res.json()).map(nominatimToResult);
}

/** Обратное геокодирование адреса точки. */
export async function reverseGeocode(lat, lon, { signal } = {}) {
  const url = new URL(`${NOMINATIM_URL}/reverse`);
  url.searchParams.set('lat', String(lat));
  url.searchParams.set('lon', String(lon));
  url.searchParams.set('format', 'jsonv2');
  url.searchParams.set('zoom', '18');
  url.searchParams.set('addressdetails', '1');
  url.searchParams.set('accept-language', 'ru');
  const res = await fetch(url, { signal });
  if (!res.ok) throw new Error(`Nominatim ${res.status}`);
  const r = await res.json();
  const a = r.address || {};
  return {
    address: [a.road, a.house_number].filter(Boolean).join(', '),
    district: a.city_district || a.suburb || '',
    display: r.display_name || '',
  };
}

export { parseCoordinates, formatAddress };

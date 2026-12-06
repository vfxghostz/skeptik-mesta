/**
 * verify.js — клиент AI-проверки (через собственный backend) и независимые
 * детерминированные проверки, которые не зависят от AI.
 *
 * Браузер НИКОГДА не обращается к Gemini напрямую и не знает API-ключ.
 */

import { DEFAULT_API_BASE } from './config.js';
import { haversine } from './geo.js';

const API_KEY_STORAGE = 'skepticproof:apiBase:v2';
const HISTORY_KEY = 'sm:history:v1';
const HISTORY_LIMIT = 40;

export const STATUS = {
  confirmed: { label: 'Подтверждено источниками', short: 'Подтверждено', tone: 'ok' },
  partial: { label: 'Частично подтверждено', short: 'Частично', tone: 'partial' },
  unconfirmed: { label: 'Не подтверждено', short: 'Не подтверждено', tone: 'muted' },
  contradiction: { label: 'Обнаружены противоречия', short: 'Противоречие', tone: 'bad' },
  insufficient: { label: 'Недостаточно данных', short: 'Мало данных', tone: 'muted' },
};

export function getApiBase() {
  try {
    const fromQuery = new URLSearchParams(location.search).get('api');
    if (fromQuery && /^https:\/\//.test(fromQuery)) return fromQuery.replace(/\/+$/, '');
    const saved = localStorage.getItem(API_KEY_STORAGE);
    if (saved) return saved.replace(/\/+$/, '');
  } catch { /* ignore */ }
  return DEFAULT_API_BASE.replace(/\/+$/, '');
}

export function setApiBase(url) {
  try {
    const v = String(url || '').trim();
    if (v) localStorage.setItem(API_KEY_STORAGE, v);
    else localStorage.removeItem(API_KEY_STORAGE);
  } catch { /* ignore */ }
}

export class VerifyError extends Error {
  constructor(message, code) {
    super(message);
    this.code = code;
  }
}

/**
 * Отправляет запрос на проверку. payload: { mode: 'place'|'area', city, place|area }
 */
export async function requestVerification(payload, { signal } = {}) {
  const base = getApiBase();
  if (!base) {
    throw new VerifyError('AI-проверка не подключена: не указан адрес backend-а.', 'not_configured');
  }
  let res;
  try {
    res = await fetch(`${base}/v1/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal,
    });
  } catch (e) {
    if (signal?.aborted) throw new VerifyError('Проверка отменена.', 'aborted');
    throw new VerifyError('Backend проверки недоступен. Проверьте подключение к интернету или адрес backend-а.', 'network');
  }
  let data = null;
  try { data = await res.json(); } catch { /* not json */ }
  if (!res.ok) {
    const msg = data?.error?.message || `Backend ответил с ошибкой ${res.status}.`;
    throw new VerifyError(msg, data?.error?.code || `http_${res.status}`);
  }
  if (!data || !Array.isArray(data.claims)) {
    throw new VerifyError('Backend вернул ответ в неожиданном формате.', 'bad_response');
  }
  return data;
}

// ── История проверок ─────────────────────────────────────────────────────────
export function loadHistory() {
  try {
    return JSON.parse(localStorage.getItem(HISTORY_KEY) || '[]');
  } catch {
    return [];
  }
}

export function saveToHistory(entry) {
  const list = loadHistory().filter((e) => e.key !== entry.key);
  list.unshift(entry);
  try {
    localStorage.setItem(HISTORY_KEY, JSON.stringify(list.slice(0, HISTORY_LIMIT)));
  } catch {
    // если места мало — храним меньше
    try { localStorage.setItem(HISTORY_KEY, JSON.stringify(list.slice(0, 10))); } catch { /* ignore */ }
  }
}

export function findInHistory(key) {
  return loadHistory().find((e) => e.key === key) || null;
}

export function clearHistory() {
  try { localStorage.removeItem(HISTORY_KEY); } catch { /* ignore */ }
}

// ── Независимая проверка через Wikidata (без AI) ─────────────────────────────
/**
 * Если у объекта в OSM есть тег wikidata, сравниваем координаты и название
 * с записью Wikidata. Это открытый независимый источник; результат — факт
 * сравнения, а не вывод модели.
 */
export async function crossCheckWikidata(place, { signal } = {}) {
  if (!/^Q\d+$/.test(place.wikidata || '')) return null;
  const url = `https://www.wikidata.org/wiki/Special:EntityData/${place.wikidata}.json`;
  const res = await fetch(url, { signal });
  if (!res.ok) throw new Error(`Wikidata ${res.status}`);
  const json = await res.json();
  const entity = json.entities?.[place.wikidata];
  if (!entity) return null;
  const label = entity.labels?.ru?.value || entity.labels?.kk?.value || entity.labels?.en?.value || '';
  const coord = entity.claims?.P625?.[0]?.mainsnak?.datavalue?.value;
  const result = {
    id: place.wikidata,
    url: `https://www.wikidata.org/wiki/${place.wikidata}`,
    label,
    distance: null,
    coordsMatch: null,
  };
  if (coord && Number.isFinite(coord.latitude)) {
    result.distance = Math.round(haversine(place.lat, place.lon, coord.latitude, coord.longitude));
    result.coordsMatch = result.distance <= 500;
  }
  return result;
}

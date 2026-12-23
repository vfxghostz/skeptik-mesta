/**
 * app.js — состояние приложения и связка: поиск ⇄ карта ⇄ панель ⇄ карточка ⇄ AI.
 */

import { CITIES, BUSINESS_CATEGORIES, CONTEXT_GROUPS, COMPETITOR_COLOR } from './config.js';
import {
  loadCityBoundary, approximateBoundary, pointInBoundary, formatDistance, formatCoords,
  parseCoordinates, overpass, haversine,
} from './geo.js';
import { loadZonePlaces, searchCategoryInView, toPlace, classify, dedupePlaces, filterZoneElements } from './places.js';
import { buildSummary, buildReportHtml } from './report.js';
import { loadZonePlacesFromTiles, checkRestrictions } from './tilesource.js';
import { suggest, searchFull, searchKazakhstan, partitionByCity, detectCategory, reverseGeocode } from './search.js';
import { MapView, getMapTilerKey, setMapTilerKey } from './map.js';
import { eventsForPoint } from './future-data.js';
import {
  requestVerification, getApiBase, setApiBase, loadHistory, saveToHistory, findInHistory,
  clearHistory, crossCheckWikidata, VerifyError, STATUS,
} from './verify.js';
import {
  $, $$, esc, safeUrl, fmtDate, plural, renderVerification, renderSources, renderDataSources, statusTag,
} from './ui.js';

const GROUPS = {
  competitors: { label: 'Конкуренты', color: COMPETITOR_COLOR },
  transport: { label: CONTEXT_GROUPS.transport.label, color: CONTEXT_GROUPS.transport.color },
  anchors: { label: CONTEXT_GROUPS.anchors.label, color: CONTEXT_GROUPS.anchors.color },
  construction: { label: CONTEXT_GROUPS.construction.label, color: CONTEXT_GROUPS.construction.color },
};

const state = {
  cityId: 'almaty',
  boundaries: {},
  point: null, // { lng, lat, address, district }
  radius: 1000,
  category: '',
  description: '',
  places: [],
  placesById: new Map(),
  searchPlaces: new Map(),
  outsideCity: 0,
  analysis: null, // { lat, lng, radius, category, at }
  visibleGroups: new Set(Object.keys(GROUPS)),
  currentPlace: null,
  checks: new Map(), // key -> { status: 'running'|'done'|'error', result, error, startedAt, controller }
  zoneController: null,
  searchController: null,
  mapReady: false,
};

let mapView = null;

// ═══════════════════════════════════════════════════════════════════════════
// Запуск
// ═══════════════════════════════════════════════════════════════════════════
document.addEventListener('DOMContentLoaded', () => {
  readUrlState();
  fillCategories();
  bindTopbar();
  bindForm();
  bindPromise();
  $('#btn-demo').addEventListener('click', runDemo);
  bindSearch();
  bindTabs();
  bindFuture();
  bindPlacesView();
  bindCard();
  bindModals();
  renderGroupChips();
  updateHistoryCount();
  initMap();
  selectCity(state.cityId, { initial: true });
});

function readUrlState() {
  const p = new URLSearchParams(location.search);
  const city = p.get('city');
  if (city && CITIES[city]) state.cityId = city;
}

function writeUrlState() {
  const p = new URLSearchParams(location.search);
  p.set('city', state.cityId);
  if (state.point) p.set('pt', `${state.point.lat.toFixed(5)},${state.point.lng.toFixed(5)}`);
  else p.delete('pt');
  history.replaceState(null, '', `${location.pathname}?${p.toString()}`);
}

function fillCategories() {
  const sel = $('#category');
  Object.entries(BUSINESS_CATEGORIES).forEach(([id, c]) => {
    const o = document.createElement('option');
    o.value = id;
    o.textContent = c.label;
    sel.appendChild(o);
  });
}

function initMap() {
  if (!window.maplibregl) {
    $('#map-error').hidden = false;
    return;
  }
  try {
    mapView = new MapView($('#map'), {
      onMapClick: ({ lng, lat }) => setPoint(lng, lat, 'map'),
      onPlaceClick: (id, origin) => openPlaceById(id, origin),
      onFutureClick: (id) => selectFutureEvent(id),
      onReady: () => {
        state.mapReady = true;
        const b = state.boundaries[state.cityId];
        if (b) mapView.setBoundary(b);
      },
      onLoading: (on) => setMapStatus(on ? 'Загружаем карту…' : null, 'tiles'),
    }).init(CITIES[state.cityId]);
  } catch (e) {
    console.error(e);
    $('#map-error').hidden = false;
    mapView = null;
  }
}

// ═══════════════════════════════════════════════════════════════════════════
// Статусы и уведомления
// ═══════════════════════════════════════════════════════════════════════════
const statusOwners = new Map();
function setMapStatus(text, owner) {
  if (text) statusOwners.set(owner, text); else statusOwners.delete(owner);
  const el = $('#map-status');
  const last = [...statusOwners.values()].pop();
  el.hidden = !last;
  if (last) el.innerHTML = `<span class="spinner" aria-hidden="true"></span>${esc(last)}`;
}

let toastTimer = null;
function toast(text) {
  const el = $('#toast');
  el.textContent = text;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.hidden = true; }, 3800);
}

// ═══════════════════════════════════════════════════════════════════════════
// Города
// ═══════════════════════════════════════════════════════════════════════════
function bindTopbar() {
  $$('.city-btn').forEach((btn) => btn.addEventListener('click', () => selectCity(btn.dataset.city)));
  $$('[data-basemap]').forEach((btn) => btn.addEventListener('click', () => {
    if (!mapView) return;
    $$('[data-basemap]').forEach((b) => b.setAttribute('aria-checked', String(b === btn)));
    mapView.setBasemap(btn.dataset.basemap);
  }));
}

async function selectCity(cityId, { initial = false } = {}) {
  const city = CITIES[cityId];
  if (!city) return;
  const changed = cityId !== state.cityId || initial;
  state.cityId = cityId;
  $$('.city-btn').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.city === cityId)));
  document.title = `${city.name} — SkepticProof`;

  if (changed && !initial) resetAnalysis({ keepPoint: false });

  const urlPt = initial ? new URLSearchParams(location.search).get('pt') : null;
  if (mapView && !urlPt) mapView.flyTo(city.center[0], city.center[1], city.zoom);

  setMapStatus(`Загружаем границу города ${city.name}…`, 'boundary');
  let boundary = state.boundaries[cityId];
  if (!boundary) {
    try {
      boundary = await loadCityBoundary(city);
    } catch {
      boundary = approximateBoundary(city);
    }
    state.boundaries[cityId] = boundary;
  }
  setMapStatus(null, 'boundary');
  if (state.cityId !== cityId) return; // пользователь уже переключил город

  if (state.mapReady && mapView) mapView.setBoundary(boundary);
  if (boundary.approximate) {
    toast(`Граница ${city.name} не загрузилась — используется приблизительная область. Результаты могут включать пригороды.`);
  }

  if (urlPt) {
    const c = parseCoordinates(urlPt);
    if (c) setPoint(c.lng, c.lat, 'url', { fly: true });
  }
  writeUrlState();
  preloadOtherBoundaries();
}

let preloading = false;
async function preloadOtherBoundaries() {
  if (preloading) return;
  preloading = true;
  for (const id of Object.keys(CITIES)) {
    if (state.boundaries[id]) continue;
    try {
      state.boundaries[id] = await loadCityBoundary(CITIES[id]);
    } catch { /* не критично */ }
  }
  preloading = false;
}

function resetAnalysis({ keepPoint }) {
  state.zoneController?.abort();
  state.lastZoneRun?.abort();
  state.places = [];
  state.placesById.clear();
  state.analysis = null;
  if (!keepPoint) {
    state.point = null;
    mapView?.setPin(null);
    renderPoint();
  }
  mapView?.setPlaces([]);
  mapView?.setZone(null);
  $('#results').hidden = true;
  $('#results').innerHTML = '';
  closeCard();
  renderPlaceList();
  renderFuture();
}

// ═══════════════════════════════════════════════════════════════════════════
// Точка
// ═══════════════════════════════════════════════════════════════════════════
let geocodeTimer = null;
let geocodeController = null;

function cityContaining(lng, lat) {
  return Object.keys(CITIES).find((id) => state.boundaries[id] && !state.boundaries[id].approximate
    && pointInBoundary(lng, lat, state.boundaries[id])) || null;
}

let restrictionController = null;
/** Сколько ждать Overpass, прежде чем показать места из тайлов карты. */
const OVERPASS_WAIT_MS = 6000;

function setPoint(lng, lat, origin, { fly = false } = {}) {
  const boundary = state.boundaries[state.cityId];
  const inside = boundary ? pointInBoundary(lng, lat, boundary) : true;
  state.point = { lng, lat, address: '', district: '', inside, restriction: null };
  if (mapView) {
    mapView.setPin(lng, lat, { onDrag: (p) => setPoint(p.lng, p.lat, 'drag') });
    if (fly) mapView.flyTo(lng, lat, 15);
  }
  // если анализ уже был — зона больше не соответствует точке
  if (state.analysis && (Math.abs(state.analysis.lat - lat) > 1e-6 || Math.abs(state.analysis.lng - lng) > 1e-6)) {
    $('#results').classList.add('stale');
  }
  renderPoint();
  renderPromise();
  writeUrlState();
  renderFuture();

  // Можно ли здесь открыть бизнес: суды, полиция, госорганы, кладбища, школы, водоёмы…
  restrictionController?.abort();
  restrictionController = new AbortController();
  const rSignal = restrictionController.signal;
  checkRestrictions(lng, lat, { signal: rSignal })
    .then((r) => {
      if (rSignal.aborted || !state.point || state.point.lat !== lat || state.point.lng !== lng) return;
      state.point.restriction = r;
      renderPoint();
    })
    .catch(() => { /* тайлы недоступны — не блокируем */ });

  clearTimeout(geocodeTimer);
  geocodeController?.abort();
  geocodeTimer = setTimeout(async () => {
    geocodeController = new AbortController();
    try {
      const r = await reverseGeocode(lat, lng, { signal: geocodeController.signal });
      if (state.point && state.point.lat === lat && state.point.lng === lng) {
        state.point.address = r.address;
        state.point.district = r.district;
        renderPoint();
      }
    } catch { /* адрес не обязателен */ }
  }, origin === 'drag' ? 900 : 400);
}

function renderRestriction(r) {
  const box = $('#point-restriction');
  const btn = $('#btn-analyze');
  const blocked = r?.level === 'block';
  if (btn && !state.zoneController) {
    btn.disabled = blocked;
    btn.textContent = blocked ? 'Здесь бизнес не открыть' : 'Собрать данные о районе';
  }
  if (!r || r.level === 'ok') {
    box.hidden = true;
    box.innerHTML = '';
    return;
  }
  const items = r.reasons.filter((x) => x.level === r.level).slice(0, 3)
    .map((x) => `<li>${esc(x.label)}${x.name ? ` — «${esc(x.name)}»` : ''}</li>`).join('');
  box.hidden = false;
  box.dataset.level = r.level;
  box.innerHTML = blocked
    ? `<strong>Здесь нельзя открыть бизнес.</strong>Точка стоит на объекте, где коммерческая деятельность не допускается:<ul>${items}</ul>
       <p>Передвиньте метку на соседнее здание или выберите другое место. Если на карте ошибка, данные можно поправить в OpenStreetMap.</p>`
    : `<strong>Обратите внимание.</strong><ul>${items}</ul>`;
}

function renderPoint() {
  const box = $('#point-box');
  const p = state.point;
  box.dataset.state = p ? 'filled' : 'empty';
  if (!p) { renderPromise(); return; }
  const city = CITIES[state.cityId];
  $('#point-address').textContent = p.address
    ? `${p.address}${p.district ? `, ${p.district}` : ''}`
    : (p.inside ? `Точка в городе ${city.name}` : 'Точка за пределами города');
  $('#point-coords').textContent = formatCoords(p.lat, p.lng);
  renderRestriction(p.restriction);
  renderPromise();

  const warn = $('#point-warning');
  if (p.inside) {
    warn.hidden = true;
    warn.innerHTML = '';
    return;
  }
  const other = cityContaining(p.lng, p.lat);
  warn.hidden = false;
  if (other) {
    warn.innerHTML = `Эта точка находится в городе ${esc(CITIES[other].name)}, а не ${esc(city.name)}. <button type="button" class="link-btn" id="switch-city">Перейти в ${esc(CITIES[other].name)}</button>`;
    $('#switch-city').addEventListener('click', async () => {
      const { lng, lat } = p;
      await selectCity(other);
      setPoint(lng, lat, 'switch', { fly: true });
    });
  } else {
    warn.textContent = `Точка за административной границей города ${city.name}. Анализ будет ограничен территорией города.`;
  }
}

// ═══════════════════════════════════════════════════════════════════════════
// Форма анализа
// ═══════════════════════════════════════════════════════════════════════════
function bindForm() {
  const desc = $('#business-desc');
  desc.addEventListener('input', () => {
    state.description = desc.value;
    $('#desc-counter').textContent = `${desc.value.length}/600`;
  });
  $('#category').addEventListener('change', (e) => { state.category = e.target.value; });
  $$('input[name="radius"]').forEach((r) => r.addEventListener('change', (e) => {
    state.radius = Number(e.target.value);
    renderFuture();
  }));
  $('#copy-coords').addEventListener('click', async () => {
    if (!state.point) return;
    try {
      await navigator.clipboard.writeText(formatCoords(state.point.lat, state.point.lng));
      toast('Координаты скопированы');
    } catch { toast('Не удалось скопировать — выделите координаты вручную'); }
  });
  $('#analysis-form').addEventListener('submit', (e) => {
    e.preventDefault();
    runAnalysis();
  });
}

async function runAnalysis() {
  const err = $('#form-error');
  const problems = [];
  if (!state.point) problems.push('выберите точку на карте');
  if (!state.category) problems.push('укажите вид бизнеса');
  if (problems.length) {
    err.hidden = false;
    err.textContent = `Чтобы собрать данные, ${problems.join(' и ')}.`;
    if (!state.category) $('#category').focus();
    return;
  }
  if (state.point.restriction?.level === 'block') {
    err.hidden = false;
    err.textContent = 'На этом месте бизнес открыть нельзя. Выберите другую точку.';
    return;
  }
  err.hidden = true;

  const city = CITIES[state.cityId];
  const boundary = state.boundaries[state.cityId] || approximateBoundary(city);
  const { lat, lng } = state.point;
  const radius = state.radius;
  const category = state.category;

  state.zoneController?.abort();
  state.lastZoneRun?.abort();
  const ctrl = new AbortController();
  state.zoneController = ctrl;
  state.lastZoneRun = ctrl;

  const btn = $('#btn-analyze');
  btn.disabled = true;
  btn.innerHTML = '<span class="spinner spinner-light" aria-hidden="true"></span>Запрашиваем OpenStreetMap…';
  const results = $('#results');
  results.hidden = false;
  results.classList.remove('stale');
  results.innerHTML = skeleton();
  setMapStatus('Ищем объекты вокруг точки…', 'zone');
  mapView?.setZone(lng, lat, radius);
  mapView?.fitRadius(lng, lat, radius);

  const zoneArgs = { lat, lng, radiusM: radius, categoryId: category, city, boundary, signal: ctrl.signal };
  const apply = ({ places, outsideCity }, source) => applyZone({ places, outsideCity }, {
    lat, lng, radius, category, approximate: boundary.approximate, source,
  });

  try {
    // Основной источник — Overpass (полные данные OSM). Публичные серверы часто перегружены,
    // поэтому параллельно грузим места из тайлов карты и показываем их, если Overpass
    // не ответил за OVERPASS_WAIT_MS. Когда Overpass всё же ответит — подменяем данные.
    let overpassError = null;
    const fromOverpass = loadZonePlaces(zoneArgs).catch((e) => { overpassError = e; return null; });
    const fromTiles = loadZonePlacesFromTiles(zoneArgs).catch(() => null);
    const first = await Promise.race([fromOverpass, new Promise((r) => setTimeout(() => r(null), OVERPASS_WAIT_MS))]);
    if (ctrl.signal.aborted) return;
    if (first) {
      apply(first, 'osm');
    } else {
      const tiles = await fromTiles;
      if (ctrl.signal.aborted) return;
      if (tiles) {
        apply(tiles, 'tiles');
        fromOverpass.then((full) => {
          if (!full || ctrl.signal.aborted || state.lastZoneRun !== ctrl || state.analysis?.source !== 'tiles') return;
          apply(full, 'osm');
          toast('Подгружены полные данные OpenStreetMap');
        });
      } else {
        const full = await fromOverpass;
        if (ctrl.signal.aborted) return;
        if (!full) throw overpassError || new Error('OpenStreetMap недоступен');
        apply(full, 'osm');
      }
    }
    results.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' });
  } catch (e) {
    if (e.kind === 'aborted') return;
    results.innerHTML = `
      <div class="error-box">
        <p><strong>Не удалось получить данные OpenStreetMap.</strong> ${esc(e.message || '')}.</p>
        <p>Публичный сервер Overpass иногда перегружен. Попробуйте через минуту или уменьшите радиус.</p>
        <button type="button" class="btn btn-ghost" id="retry-zone">Повторить</button>
      </div>`;
    $('#retry-zone').addEventListener('click', runAnalysis);
  } finally {
    if (state.zoneController === ctrl) {
      state.zoneController = null;
      btn.disabled = false;
      btn.textContent = 'Собрать данные о районе';
      renderRestriction(state.point?.restriction);
      setMapStatus(null, 'zone');
    }
  }
}

/** Кладёт найденные объекты в состояние и перерисовывает карту и панель. */
function applyZone({ places, outsideCity }, { lat, lng, radius, category, approximate, source, capturedAt }) {
  const clean = dedupePlaces(places);
  state.places = clean;
  state.placesById = new Map(clean.map((p) => [p.id, p]));
  state.outsideCity = outsideCity;
  state.analysis = { lat, lng, radius, category, at: new Date().toISOString(), approximate, source, capturedAt };
  mapView?.setPlaces(clean);
  renderResults();
  renderPlaceList();
}

function skeleton() {
  return `<div class="skeleton" aria-label="Загрузка"><span></span><span></span><span></span><span></span></div>`;
}

function countBy(group) {
  return state.places.filter((p) => p.group === group).length;
}

function renderResults() {
  const a = state.analysis;
  const cat = BUSINESS_CATEGORIES[a.category];
  const competitors = state.places.filter((p) => p.group === 'competitors');
  const named = competitors.filter((p) => !p.unnamed);
  const stops = state.places.filter((p) => p.group === 'transport');
  const near500 = stops.filter((p) => p.distance <= 500).length;
  const metro = stops.filter((p) => /метро|LRT/i.test(p.type));
  const construction = state.places.filter((p) => p.group === 'construction');
  const anchors = state.places.filter((p) => p.group === 'anchors' && !p.unnamed);

  const nearestStop = stops[0];
  const facts = [];
  facts.push(competitors.length
    ? `${competitors.length} ${plural(competitors.length, 'конкурент', 'конкурента', 'конкурентов')} в радиусе ${formatDistance(a.radius)}; ближайший — ${formatDistance(competitors[0].distance)}.`
    : `Конкурентов вида «${cat.label.toLowerCase()}» в радиусе ${formatDistance(a.radius)} в доступных данных карты не найдено.`);
  facts.push(nearestStop
    ? `Ближайшая остановка — ${formatDistance(nearestStop.distance)}; в пределах 500 м: ${near500}.${metro.length ? ` Станций метро/LRT в зоне: ${metro.length}.` : ''}`
    : 'Остановки общественного транспорта в доступных данных карты не найдены.');
  if (construction.length) facts.push(`${construction.length} ${plural(construction.length, 'объект', 'объекта', 'объектов')} строительства или ремонта отмечено в зоне.`);

  // Итог одной строкой: только выводы из найденных объектов, без баллов.
  const summary = buildSummary(state.places, { category: cat, radius: a.radius, source: a.source });
  const summaryHtml = `
    <p class="summary-line" aria-label="Итог">
      ${summary.map((p) => `<span class="summary-part" data-level="${p.level}">${esc(p.text)}.</span>`).join(' ')}
    </p>`;

  const list = (items, empty) => (items.length
    ? `<ul class="mini-list">${items.map((p) => `
        <li><button type="button" class="mini-item" data-place="${esc(p.id)}">
          <span class="dot" style="--c:${GROUPS[p.group].color}"></span>
          <span class="mini-name">${esc(p.displayName)}</span>
          <span class="mini-type">${esc(p.type)}</span>
          <span class="mini-dist num">${formatDistance(p.distance)}</span>
        </button></li>`).join('')}</ul>`
    : `<p class="muted">${esc(empty)}</p>`);

  const areaKey = areaCheckKey();
  const areaCheck = state.checks.get(areaKey) || (findInHistory(areaKey) ? { status: 'done', result: findInHistory(areaKey).result } : null);

  $('#results').innerHTML = `
    <div class="results-head">
      <h2>Что вокруг точки</h2>
      <p class="hint">${a.source === 'demo' ? `Пример: сохранённый снимок OpenStreetMap от ${esc(fmtDate(a.capturedAt, true))}` : a.source === 'tiles' ? 'Карта OpenFreeMap (данные OSM)' : 'OpenStreetMap'}${a.source === 'demo' ? '' : `, ${esc(fmtDate(a.at, true))}`}${a.approximate ? ' · граница города приблизительная' : ''}${state.outsideCity ? ` · за границей города исключено объектов: ${state.outsideCity}` : ''}</p>
    </div>
    ${summaryHtml}
    ${a.source === 'tiles' ? `<p class="notice">Места взяты из резервного слоя OpenFreeMap. Покрытие может быть неполным. Стройки и история правок в этом режиме недоступны.</p>` : ''}

    <div class="counts" role="group" aria-label="Слои на карте">
      ${Object.entries(GROUPS).map(([id, g]) => `
        <button type="button" class="count" data-group="${id}" aria-pressed="${state.visibleGroups.has(id)}" style="--c:${g.color}">
          <span class="count-num num">${countBy(id)}</span>
          <span class="count-label">${esc(id === 'competitors' ? cat.label.split(',')[0] : g.label)}</span>
        </button>`).join('')}
    </div>

    <ul class="facts">${facts.map((f) => `<li>${esc(f)}</li>`).join('')}</ul>

    <h3 class="block-title">Ближайшие конкуренты</h3>
    ${list(named.slice(0, 6), 'В доступных данных нет названий конкурентов.')}
    ${construction.length ? `<h3 class="block-title">Стройки и ремонт</h3>${list(construction.slice(0, 6), '')}` : ''}
    ${anchors.length ? `<h3 class="block-title">Точки притяжения</h3>${list(anchors.slice(0, 5), '')}` : ''}

    <button type="button" class="link-btn" data-goto="places">Все объекты в зоне: ${state.places.length}</button>

    <div class="report-row">
      <button type="button" class="btn btn-primary" id="btn-pdf">Скачать отчёт по точке (PDF)</button>
      <p class="hint">Адрес, итог, конкуренты, транспорт, стройки и результаты проверок на одном листе — для банка, партнёра или арендодателя.</p>
    </div>

    <div class="area-check">
      <h3 class="block-title">Планы развития района</h3>
      <p class="hint">OpenStreetMap показывает то, что есть сейчас. Планы — новые линии транспорта, ремонт улиц, крупные стройки — ищем в интернете: сервер находит страницы, Gemini сверяет утверждения с ними.</p>
      <div id="area-check-body">${areaCheck ? areaCheckHtml(areaCheck) : ''}</div>
      ${!areaCheck || areaCheck.status === 'done' ? `<button type="button" class="btn btn-secondary" id="btn-area-check">${areaCheck?.status === 'done' ? 'Проверить заново' : 'Проверить планы района'}</button>` : ''}
    </div>
  `;

  $$('#results .count').forEach((b) => b.addEventListener('click', () => toggleGroup(b.dataset.group)));
  $$('#results [data-place]').forEach((b) => b.addEventListener('click', () => openPlaceById(b.dataset.place, 'zone')));
  $('#btn-area-check')?.addEventListener('click', runAreaCheck);
  const areaBody = $('#area-check-body');
  $('#check-retry', areaBody)?.addEventListener('click', runAreaCheck);
  $('#check-cancel', areaBody)?.addEventListener('click', () => state.checks.get(areaKey)?.controller?.abort());
  bindFootnotes(areaBody);
  $('#btn-pdf')?.addEventListener('click', generatePdf);
}

// ═══════════════════════════════════════════════════════════════════════════
// Отчёт по точке (PDF)
// ═══════════════════════════════════════════════════════════════════════════
function doneCheck(key) {
  const c = key && state.checks.get(key);
  if (c?.status === 'done') return c;
  const h = key && findInHistory(key);
  return h ? { status: 'done', result: h.result } : null;
}

async function generatePdf() {
  const a = state.analysis;
  if (!a) return;
  // Окно открываем сразу по клику, иначе браузер посчитает его всплывающей рекламой.
  const win = window.open('', '_blank');
  if (!win) {
    toast('Браузер не дал открыть отчёт. Разрешите всплывающие окна для этого сайта и нажмите ещё раз.');
    return;
  }
  win.document.write('<p style="font-family:system-ui,sans-serif;padding:24px">Готовим отчёт…</p>');

  const samePoint = state.point && Math.abs(state.point.lat - a.lat) < 1e-6 && Math.abs(state.point.lng - a.lng) < 1e-6;
  const point = { lat: a.lat, lng: a.lng, address: samePoint ? state.point.address : '', district: samePoint ? state.point.district : '' };
  const promiseText = $('#promise-text').value.trim();
  const promiseCheck = samePoint && promiseText ? doneCheck(promiseKeyFor(a.lat, a.lng, promiseText)) : null;
  const areaCheck = doneCheck(areaCheckKey());
  const mapImage = mapView ? await mapView.snapshot().catch(() => null) : null;
  const cat = BUSINESS_CATEGORIES[a.category];

  const html = buildReportHtml({
    city: CITIES[state.cityId],
    point,
    category: cat,
    radius: a.radius,
    places: state.places,
    analysis: a,
    summary: buildSummary(state.places, { category: cat, radius: a.radius, source: a.source }),
    promise: promiseCheck ? { text: promiseText, result: promiseCheck.result } : null,
    area: areaCheck,
    mapImage,
    pageUrl: location.href,
  });
  win.document.open();
  win.document.write(html);
  win.document.close();
}

// ═══════════════════════════════════════════════════════════════════════════
// Пример: Актобе — сохранённые данные для показа без интернета и OSM
// ═══════════════════════════════════════════════════════════════════════════
let demoCache = null;

async function runDemo() {
  const btn = $('#btn-demo');
  btn.disabled = true;
  try {
    if (!demoCache) {
      const res = await fetch('data/demo/aktobe.json');
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      demoCache = await res.json();
    }
    const demo = demoCache;
    if (state.cityId !== demo.city) await selectCity(demo.city);
    const city = CITIES[demo.city];
    const boundary = state.boundaries[demo.city] || approximateBoundary(city);
    const { lat, lng } = demo.point;

    state.zoneController?.abort();
    state.lastZoneRun?.abort();
    closeCard();
    activateTab($('#tab-point'));
    $('#search-input').value = '';
    $('#search-clear').hidden = true;
    hideResults();
    mapView?.setSearchResults([]);

    state.category = demo.category;
    $('#category').value = demo.category;
    state.radius = demo.radius;
    $$('input[name="radius"]').forEach((r) => { r.checked = Number(r.value) === demo.radius; });

    setPoint(lng, lat, 'demo');
    state.point.address = demo.point.address;
    state.point.district = demo.point.district || '';
    renderPoint();

    $('#promise-text').value = demo.promiseText;
    updatePromiseCounter();
    state.promiseKey = promiseKeyFor(lat, lng, demo.promiseText);
    renderPromise();

    const zone = filterZoneElements(demo.elements, { lat, lng, radiusM: demo.radius, categoryId: demo.category, city, boundary });
    $('#results').hidden = false;
    $('#results').classList.remove('stale');
    mapView?.setZone(lng, lat, demo.radius);
    mapView?.fitRadius(lng, lat, demo.radius);
    applyZone(zone, { lat, lng, radius: demo.radius, category: demo.category, approximate: boundary.approximate, source: 'demo', capturedAt: demo.capturedAt });
    $('#promise-box').scrollIntoView({ block: 'start', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    toast(`Пример: сохранённый снимок OpenStreetMap от ${fmtDate(demo.capturedAt)}. Серверы OSM для него не нужны.`);
  } catch (e) {
    toast(`Не удалось открыть пример: ${e.message}`);
  } finally {
    btn.disabled = false;
  }
}

function toggleGroup(id) {
  if (state.visibleGroups.has(id)) state.visibleGroups.delete(id); else state.visibleGroups.add(id);
  mapView?.setVisibleGroups(state.visibleGroups);
  $$(`[data-group="${id}"]`).forEach((b) => b.setAttribute('aria-pressed', String(state.visibleGroups.has(id))));
  renderPlaceList();
}

// ═══════════════════════════════════════════════════════════════════════════
// Вкладки
// ═══════════════════════════════════════════════════════════════════════════
function bindTabs() {
  setupTablist($('.panel > .tabs'));
  document.addEventListener('click', (e) => {
    const g = e.target.closest('[data-goto]');
    if (g) gotoView(g.dataset.goto);
  });
}

function gotoView(name) {
  closeCard();
  const tab = document.getElementById(`tab-${name}`) || $('#tab-point');
  activateTab(tab);
}

function setupTablist(list) {
  const tabs = $$('[role="tab"]', list);
  tabs.forEach((tab, i) => {
    tab.addEventListener('click', () => activateTab(tab));
    tab.addEventListener('keydown', (e) => {
      if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
      e.preventDefault();
      const next = tabs[(i + (e.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length];
      activateTab(next);
      next.focus();
    });
  });
}

function activateTab(tab) {
  const list = tab.closest('[role="tablist"]');
  $$('[role="tab"]', list).forEach((t) => {
    const on = t === tab;
    t.setAttribute('aria-selected', String(on));
    t.tabIndex = on ? 0 : -1;
    const panel = document.getElementById(t.getAttribute('aria-controls'));
    if (panel) panel.hidden = !on;
  });
  if (!tab.id.startsWith('tab-')) return;
  const active = tab.id === 'tab-future';
  mapView?.setFutureMode(active);
  if (active) {
    renderFuture();
  } else if (future.active) {
    stopFuturePlayback();
    const a = state.analysis;
    mapView?.setZone(a?.lng, a?.lat, a?.radius);
  }
  future.active = active;
}

const future = {
  active: false,
  years: [],
  year: null,
  visible: [],
  selected: null,
  timer: null,
  cityId: null,
};

function bindFuture() {
  $('#future-year').addEventListener('input', (event) => {
    stopFuturePlayback();
    future.year = future.years[event.currentTarget.valueAsNumber];
    renderFuture();
  });
  $('#future-play').addEventListener('click', () => {
    if (future.timer !== null) {
      stopFuturePlayback();
      return;
    }
    if (future.year === future.years.at(-1)) future.year = future.years[0];
    future.timer = window.setInterval(() => {
      const next = future.years[future.years.indexOf(future.year) + 1];
      if (next === undefined) { stopFuturePlayback(); return; }
      future.year = next;
      renderFuture();
      if (next === future.years.at(-1)) stopFuturePlayback();
    }, 1400);
    renderFuture();
  });
  $('#future-events').addEventListener('click', (event) => {
    const button = event.target.closest('[data-future-event]');
    if (button) selectFutureEvent(button.dataset.futureEvent, { fly: true });
  });
}

function refreshFuturePlayback() {
  const play = $('#future-play');
  const running = future.timer !== null;
  play.textContent = running ? 'Пауза' : 'Воспроизвести';
  play.setAttribute('aria-pressed', String(running));
}

function stopFuturePlayback() {
  window.clearInterval(future.timer);
  future.timer = null;
  refreshFuturePlayback();
}

function renderFuture() {
  if ($('#view-future').hidden) return;
  const { cityId, point, radius } = state;
  const hasPoint = !!point && point.inside !== false;
  $('#future-no-point').hidden = hasPoint;
  $('#future-content').hidden = !hasPoint;
  if (!hasPoint) {
    future.visible = [];
    future.selected = null;
    stopFuturePlayback();
    mapView?.setFutureEvents([]);
    mapView?.setZone(null);
    $('#future-context').textContent = 'Выберите точку в границах города, чтобы увидеть события в её зоне.';
    return;
  }

  $('#future-context').textContent = `${CITIES[cityId].name} · Радиус ${formatDistance(radius)}`;
  const events = eventsForPoint(cityId, point, radius);
  future.years = [...new Set(events.flatMap((event) => event.year == null ? [] : [event.year]))].sort((a, b) => a - b);
  if (future.cityId !== cityId || !future.years.includes(future.year)) {
    stopFuturePlayback();
    future.year = future.years.find((year) => year >= new Date().getFullYear()) ?? future.years.at(-1) ?? null;
    future.selected = null;
  }
  future.cityId = cityId;
  if (future.years.length < 2) stopFuturePlayback();
  const timeline = $('#future-timeline');
  timeline.hidden = future.years.length === 0;
  $('#future-play').hidden = future.years.length < 2;
  const slider = $('#future-year');
  slider.max = String(Math.max(0, future.years.length - 1));
  slider.value = String(Math.max(0, future.years.indexOf(future.year)));
  slider.disabled = future.years.length < 2;
  slider.setAttribute('aria-valuetext', String(future.year ?? ''));
  $('#future-year-label').textContent = String(future.year ?? '');
  $('#future-time-range').replaceChildren();
  if (future.years.length > 1) {
    for (const year of [future.years[0], future.years.at(-1)]) {
      const label = document.createElement('span');
      label.textContent = year;
      $('#future-time-range').append(label);
    }
  }
  refreshFuturePlayback();

  future.visible = events.filter((event) => event.year == null || event.year <= future.year);
  const local = future.visible.filter((event) => event.distanceM != null);
  const unlocated = future.visible.length - local.length;
  const note = $('#future-note');
  note.textContent = !future.visible.length ? 'Для этой зоны в подборке пока нет подтверждённых событий и планов.'
    : [local.length ? `События с отметкой в зоне: ${local.length}` : 'Отметок в выбранном радиусе нет',
      unlocated ? `городской контекст без точной привязки: ${unlocated}` : ''].filter(Boolean).join(' · ');
  $('#future-events').innerHTML = future.visible.map((event) => `
    <li><button type="button" class="future-event" data-future-event="${esc(event.id)}" aria-pressed="false">
      <span class="future-symbol future-symbol--${event.status === 'official' ? 'official' : 'plan'}" aria-hidden="true"></span>
      <span><span class="future-event-title">${esc(event.title)}</span>
        <span class="future-event-meta">${event.year ?? 'Год не указан'} · ${event.distanceM == null ? 'Городской контекст' : esc(formatDistance(event.distanceM)) + ' по прямой'}</span></span>
    </button></li>
  `).join('');
  mapView?.setZone(point.lng, point.lat, radius);
  mapView?.setFutureEvents(local);
  selectFutureEvent(future.visible.some((event) => event.id === future.selected)
    ? future.selected : (local[0] ?? future.visible[0])?.id);
}

function selectFutureEvent(id, { fly = false } = {}) {
  const event = future.visible.find((item) => item.id === id);
  future.selected = event?.id ?? null;
  $$('#future-events [data-future-event]').forEach((item) => item.setAttribute('aria-pressed', String(item.dataset.futureEvent === future.selected)));
  mapView?.focusFutureEvent(event, { fly });
  const evidence = $('#future-evidence');
  evidence.hidden = !event;
  if (!event) { evidence.replaceChildren(); return; }
  const source = safeUrl(event.sourceUrl);
  const locationSource = safeUrl(event.locationSourceUrl);
  evidence.innerHTML = `
    <p>${event.status === 'official' ? 'Подтверждённое событие' : 'План'} · ${event.year ?? 'Срок не указан'}</p>
    <h3 id="future-evidence-title">${esc(event.title)}</h3>
    <p>${esc(event.summary)}</p>
    <div class="future-source-links">
      ${source ? `<a href="${esc(source)}" target="_blank" rel="noopener noreferrer">Открыть источник</a>` : ''}
      ${locationSource ? `<a href="${esc(locationSource)}" target="_blank" rel="noopener noreferrer">Источник координат</a>` : ''}
    </div>
  `;
}

// ═══════════════════════════════════════════════════════════════════════════
// Список мест
// ═══════════════════════════════════════════════════════════════════════════
function renderGroupChips() {
  $('#group-chips').innerHTML = Object.entries(GROUPS).map(([id, g]) => `
    <button type="button" class="chip" data-group="${id}" aria-pressed="${state.visibleGroups.has(id)}" style="--c:${g.color}">
      <span class="dot"></span>${esc(g.label)}
    </button>`).join('');
  $$('#group-chips .chip').forEach((b) => b.addEventListener('click', () => toggleGroup(b.dataset.group)));
}

function bindPlacesView() {
  $('#places-filter').addEventListener('input', renderPlaceList);
  $('#hide-unnamed').addEventListener('change', renderPlaceList);
}

function renderPlaceList() {
  const q = $('#places-filter').value.trim().toLowerCase();
  const hideUnnamed = $('#hide-unnamed').checked;
  const items = state.places.filter((p) => state.visibleGroups.has(p.group)
    && (!hideUnnamed || !p.unnamed)
    && (!q || p.displayName.toLowerCase().includes(q) || p.type.toLowerCase().includes(q)));
  const badge = $('#places-badge');
  badge.hidden = !state.places.length;
  badge.textContent = state.places.length;

  $('#places-empty').hidden = state.places.length > 0;
  const list = $('#place-list');
  if (state.places.length && !items.length) {
    list.innerHTML = '<li class="muted pad">Под фильтр ничего не попало. Включите другие слои или очистите фильтр.</li>';
    return;
  }
  const shown = items.slice(0, 300);
  list.innerHTML = shown.map((p) => `
    <li><button type="button" class="place-row" data-place="${esc(p.id)}">
      <span class="dot" style="--c:${GROUPS[p.group].color}"></span>
      <span class="place-row-main">
        <span class="place-row-name">${esc(p.displayName)}</span>
        <span class="place-row-meta">${esc(p.type)}${p.address ? ` · ${esc(p.address)}` : ''}</span>
      </span>
      <span class="num muted">${formatDistance(p.distance)}</span>
    </button></li>`).join('') + (items.length > shown.length ? `<li class="muted pad">Показаны ближайшие 300 из ${items.length}. Уточните фильтр.</li>` : '');
  $$('#place-list [data-place]').forEach((b) => b.addEventListener('click', () => openPlaceById(b.dataset.place, 'zone')));
}

// ═══════════════════════════════════════════════════════════════════════════
// Поиск
// ═══════════════════════════════════════════════════════════════════════════
let suggestTimer = null;
let activeIndex = -1;
let currentOptions = [];

function bindSearch() {
  const input = $('#search-input');
  input.addEventListener('input', () => {
    $('#search-clear').hidden = !input.value;
    clearTimeout(suggestTimer);
    const v = input.value.trim();
    if (!v) { hideResults(); mapView?.setSearchResults([]); return; }
    suggestTimer = setTimeout(() => runSearch(v, { full: false }), 350);
  });
  input.addEventListener('keydown', (e) => {
    const box = $('#search-results');
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      if (box.hidden || !currentOptions.length) return;
      e.preventDefault();
      activeIndex = (activeIndex + (e.key === 'ArrowDown' ? 1 : -1) + currentOptions.length) % currentOptions.length;
      highlightOption();
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (activeIndex >= 0 && currentOptions[activeIndex]) {
        currentOptions[activeIndex].action();
      } else {
        clearTimeout(suggestTimer);
        runSearch(input.value.trim(), { full: true });
      }
    } else if (e.key === 'Escape') {
      hideResults();
    }
  });
  $('#search-clear').addEventListener('click', () => {
    input.value = '';
    $('#search-clear').hidden = true;
    hideResults();
    mapView?.setSearchResults([]);
    input.focus();
  });
  document.addEventListener('click', (e) => {
    if (!e.target.closest('.search')) hideResults();
  });
}

function hideResults() {
  $('#search-results').hidden = true;
  $('#search-input').setAttribute('aria-expanded', 'false');
  activeIndex = -1;
}

function highlightOption() {
  $$('#search-results [role="option"]').forEach((el, i) => {
    el.setAttribute('aria-selected', String(i === activeIndex));
    if (i === activeIndex) {
      el.scrollIntoView({ block: 'nearest' });
      $('#search-input').setAttribute('aria-activedescendant', el.id);
    }
  });
}

async function runSearch(query, { full }) {
  if (!query) return;
  const city = CITIES[state.cityId];
  const boundary = state.boundaries[state.cityId] || approximateBoundary(city);
  const options = [];

  // 1) Координаты
  const coords = parseCoordinates(query);
  if (coords) {
    const other = cityContaining(coords.lng, coords.lat);
    const inCity = pointInBoundary(coords.lng, coords.lat, boundary);
    options.push({
      title: `Поставить точку ${formatCoords(coords.lat, coords.lng)}`,
      meta: inCity ? `В городе ${city.name}` : other ? `Находится в городе ${CITIES[other].name}` : 'Вне поддерживаемых городов',
      tag: 'Координаты',
      action: async () => {
        hideResults();
        if (!inCity && other) await selectCity(other);
        setPoint(coords.lng, coords.lat, 'search', { fly: true });
      },
    });
    showOptions(options, { note: null });
    return;
  }

  // 2) Категория
  const catId = detectCategory(query);
  if (catId) {
    options.push({
      title: `${BUSINESS_CATEGORIES[catId].label}: показать на видимой части карты`,
      meta: `Поиск по категории внутри города ${city.name}`,
      tag: 'Категория',
      action: () => searchByCategory(catId),
    });
  }

  if (query.length < 3 && !full) {
    showOptions(options, { note: 'Введите хотя бы 3 символа' });
    return;
  }

  state.searchController?.abort();
  const ctrl = new AbortController();
  state.searchController = ctrl;
  showOptions(options, { loading: true });

  try {
    const raw = full
      ? await searchFull(query, city, boundary, { signal: ctrl.signal })
      : await suggest(query, city, boundary, { signal: ctrl.signal });
    if (ctrl.signal.aborted) return;
    let { inside, elsewhere } = partitionByCity(raw, state.cityId, state.boundaries);

    if (full && !inside.length) {
      try {
        const kz = await searchKazakhstan(query, { signal: ctrl.signal });
        elsewhere = partitionByCity(kz, state.cityId, state.boundaries).elsewhere;
      } catch { /* не критично */ }
    }

    inside.slice(0, 8).forEach((r) => options.push({
      title: r.name,
      meta: [r.type, r.address, r.district].filter(Boolean).join(' · '),
      tag: 'OSM',
      action: () => openSearchResult(r),
    }));
    elsewhere.slice(0, 3).forEach((r) => options.push({
      title: r.name,
      meta: `${CITIES[r.otherCity].name} · ${[r.type, r.address].filter(Boolean).join(' · ')}`,
      tag: `Другой город`,
      muted: true,
      action: async () => {
        hideResults();
        await selectCity(r.otherCity);
        openSearchResult(r);
      },
    }));

    let note = null;
    if (!inside.length) {
      note = full
        ? `В городе ${city.name} по запросу «${query}» ничего не найдено в OpenStreetMap.${elsewhere.length ? ' Есть совпадения в других городах.' : ''} Попробуйте другое написание или выберите точку на карте.`
        : 'Нажмите Enter для полного поиска';
    } else if (!full) {
      note = 'Enter — полный поиск';
    }
    showOptions(options, { note });
    mapView?.setSearchResults(inside.slice(0, 8));
    inside.forEach((r) => state.searchPlaces.set(r.id, r));
  } catch (e) {
    if (ctrl.signal.aborted) return;
    showOptions(options, { note: 'Сервис поиска не ответил. Попробуйте ещё раз или выберите точку на карте.', error: true });
  }
}

function showOptions(options, { note, loading = false, error = false } = {}) {
  currentOptions = options;
  activeIndex = -1;
  const box = $('#search-results');
  box.innerHTML = options.map((o, i) => `
    <div class="option${o.muted ? ' option-muted' : ''}" role="option" id="opt-${i}" aria-selected="false" data-i="${i}">
      <span class="option-main"><span class="option-title">${esc(o.title)}</span>${o.meta ? `<span class="option-meta">${esc(o.meta)}</span>` : ''}</span>
      <span class="option-tag">${esc(o.tag)}</span>
    </div>`).join('')
    + (loading ? '<div class="option-note"><span class="spinner" aria-hidden="true"></span>Ищем…</div>' : '')
    + (note ? `<div class="option-note${error ? ' option-error' : ''}">${esc(note)}</div>` : '');
  $$('#search-results [role="option"]').forEach((el) => {
    el.addEventListener('mousedown', (e) => e.preventDefault());
    el.addEventListener('click', () => options[Number(el.dataset.i)].action());
  });
  const has = options.length || loading || note;
  box.hidden = !has;
  $('#search-input').setAttribute('aria-expanded', String(Boolean(has)));
}

async function searchByCategory(catId) {
  hideResults();
  if (!mapView) return;
  const city = CITIES[state.cityId];
  setMapStatus(`Ищем: ${BUSINESS_CATEGORIES[catId].label.toLowerCase()}…`, 'cat');
  try {
    const places = await searchCategoryInView({ categoryId: catId, bounds: mapView.getBounds(), city, boundary: state.boundaries[state.cityId] });
    places.forEach((p) => state.searchPlaces.set(p.id, p));
    mapView.setSearchResults(places.map((p) => ({ id: p.id, name: p.displayName, lat: p.lat, lon: p.lon })));
    toast(places.length ? `Найдено на карте: ${places.length}. Нажмите на синюю точку, чтобы открыть карточку.` : 'В видимой части карты таких мест не найдено. Отдалите карту и повторите.');
  } catch (e) {
    toast(`Не удалось выполнить поиск: ${e.message}`);
  } finally {
    setMapStatus(null, 'cat');
  }
}

async function openSearchResult(r) {
  hideResults();
  mapView?.flyTo(r.lon, r.lat, 16);
  if (r.osmType && r.osmId) {
    const place = await fetchOsmPlace(r.osmType, r.osmId).catch(() => null);
    if (place) {
      state.searchPlaces.set(place.id, place);
      openCard(place);
      return;
    }
  }
  // если подробностей нет — ставим точку по адресу
  setPoint(r.lon, r.lat, 'search');
}

const isFullPlace = (p) => Boolean(p) && 'lastEdit' in p;

async function fetchOsmPlace(type, id) {
  const key = `${type}/${id}`;
  const known = state.placesById.get(key) || (isFullPlace(state.searchPlaces.get(key)) ? state.searchPlaces.get(key) : null);
  if (known) return known;
  const json = await overpass(`[out:json][timeout:20];${type}(${Number(id)});out center meta;`, { timeoutMs: 20000 });
  const el = json.elements?.[0];
  if (!el) return null;
  const place = toPlace(el, classify(el, state.category), state.cityId);
  if (place && state.point) place.distance = haversine(state.point.lat, state.point.lng, place.lat, place.lon);
  return place;
}

// ═══════════════════════════════════════════════════════════════════════════
// Карточка места
// ═══════════════════════════════════════════════════════════════════════════
function bindCard() {
  $('#card-back').addEventListener('click', closeCard);
  setupTablist($('#place-card .tabs'));
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !$('#place-card').hidden && !document.querySelector('dialog[open]')) closeCard();
  });
}

async function openPlaceById(id, origin) {
  const p = state.placesById.get(id) || state.searchPlaces.get(id);
  if (!p) return;
  if (!isFullPlace(p)) {
    openSearchResult(p);
    return;
  }
  openCard(p);
}

let lastFocus = null;
function openCard(place) {
  lastFocus = document.activeElement;
  state.currentPlace = place;
  mapView?.select(place.id);
  const city = CITIES[place.cityId] || CITIES[state.cityId];

  $('#card-type').textContent = place.type;
  $('#card-title').textContent = place.displayName;
  $('#card-sub').textContent = [place.address, city.name, place.distance != null ? `${formatDistance(place.distance)} от точки` : ''].filter(Boolean).join(' · ');

  $('#view-point').hidden = true;
  $('#view-places').hidden = true;
  $('#view-future').hidden = true;
  if (future.active) {
    stopFuturePlayback();
    mapView?.setFutureMode(false);
  }
  $('.panel > .tabs').hidden = true;
  $('#place-card').hidden = false;
  activateTab($('#ctab-info'));
  renderCardInfo(place);
  renderCardCheck(place);
  renderCardSources(place);
  $('#place-card').focus({ preventScroll: true });
  $('#panel').scrollTop = 0;
}

function closeCard() {
  if ($('#place-card').hidden) return;
  $('#place-card').hidden = true;
  $('.panel > .tabs').hidden = false;
  const sel = $('.panel > .tabs [aria-selected="true"]');
  activateTab(sel);
  mapView?.select(null);
  state.currentPlace = null;
  if (lastFocus && document.contains(lastFocus)) lastFocus.focus({ preventScroll: true });
}

function placeKey(place) { return `place:${place.id}`; }

function renderCardInfo(place) {
  const city = CITIES[place.cityId] || CITIES[state.cityId];
  const web = safeUrl(place.website);
  const rows = [
    ['Категория', place.type],
    ['Адрес', place.address || 'Не указан в OpenStreetMap'],
    ['Город', city.name],
    ['Координаты', `<span class="num">${formatCoords(place.lat, place.lon)}</span>`, true],
    place.openingHours && ['Часы работы', place.openingHours],
    place.phone && ['Телефон', place.phone],
    web && ['Сайт', `<a href="${esc(web)}" target="_blank" rel="noopener noreferrer">${esc(web.replace(/^https?:\/\//, '').replace(/\/$/, ''))}</a>`, true],
    place.startDate && ['Дата открытия / начала', place.startDate],
  ].filter(Boolean);

  const q = encodeURIComponent(`${place.name || place.type} ${place.address || ''}`.trim());
  $('#cview-info').innerHTML = `
    ${place.description ? `<p class="description">${esc(place.description)}</p>` : '<p class="muted">Описания в OpenStreetMap нет.</p>'}
    <dl class="kv">${rows.map(([k, v, html]) => `<dt>${esc(k)}</dt><dd>${html ? v : esc(v)}</dd>`).join('')}</dl>

    <div class="origin">
      <h3 class="block-title">Происхождение данных</h3>
      ${place.fromTiles
        ? `<p>Объект взят из данных карты OpenFreeMap (источник — OpenStreetMap), потому что сервер OSM был перегружен. <a href="${esc(place.sourceUrl)}" target="_blank" rel="noopener">Открыть это место в OpenStreetMap</a>. Лицензия ODbL.</p>`
        : `<p>Запись <a href="${esc(place.sourceUrl)}" target="_blank" rel="noopener">${esc(place.osmType)}/${esc(String(place.osmId))}</a> в OpenStreetMap${place.lastEdit ? `, последняя правка ${esc(fmtDate(place.lastEdit))}` : ''}${place.version ? `, версия ${esc(String(place.version))}` : ''}. Данные вносят участники OSM, лицензия ODbL.</p>`}
      <div id="wikidata-check" class="wikidata"></div>
      <p class="hint">Сверить вручную:
        <a href="https://2gis.kz/${esc(city.slug2gis)}/search/${q}" target="_blank" rel="noopener">2GIS</a>,
        <a href="https://yandex.kz/maps/?ll=${place.lon}%2C${place.lat}&z=17&pt=${place.lon},${place.lat}" target="_blank" rel="noopener">Яндекс Карты</a>,
        <a href="https://www.google.com/maps/search/?api=1&query=${place.lat}%2C${place.lon}" target="_blank" rel="noopener">Google Maps</a></p>
    </div>

    <div class="row-btns">
      <button type="button" class="btn btn-primary" id="card-verify">Проверить через AI</button>
      <button type="button" class="btn btn-ghost" id="card-setpoint">Анализировать эту точку</button>
    </div>
  `;
  $('#card-verify').addEventListener('click', () => {
    activateTab($('#ctab-check'));
    runPlaceCheck(place);
  });
  $('#card-setpoint').addEventListener('click', () => {
    setPoint(place.lon, place.lat, 'card');
    gotoView('point');
  });

  if (place.wikidata) {
    const box = $('#wikidata-check');
    box.innerHTML = '<p class="muted"><span class="spinner" aria-hidden="true"></span>Сверяем с Wikidata…</p>';
    crossCheckWikidata(place).then((r) => {
      if (state.currentPlace?.id !== place.id) return;
      if (!r) { box.innerHTML = ''; return; }
      const verdict = r.coordsMatch == null
        ? 'координат в Wikidata нет'
        : r.coordsMatch
          ? `координаты совпадают (расхождение ${formatDistance(r.distance)})`
          : `координаты расходятся на ${formatDistance(r.distance)} — стоит перепроверить`;
      box.innerHTML = `<p><span class="verdict verdict-${r.coordsMatch === false ? 'bad' : r.coordsMatch ? 'ok' : 'muted'}">Wikidata</span> Запись <a href="${esc(r.url)}" target="_blank" rel="noopener">${esc(r.id)}</a>${r.label ? ` «${esc(r.label)}»` : ''}: ${esc(verdict)}. Это автоматическое сравнение, без AI.</p>`;
    }).catch(() => { if (state.currentPlace?.id === place.id) box.innerHTML = '<p class="muted">Wikidata сейчас недоступна.</p>'; });
  }
}

function renderCardCheck(place) {
  const key = placeKey(place);
  const check = state.checks.get(key) || (findInHistory(key) ? { status: 'done', result: findInHistory(key).result, fromHistory: true } : null);
  const box = $('#cview-check');
  if (!check) {
    box.innerHTML = `
      <div class="check-intro">
        <p>AI разберёт сведения о месте на отдельные утверждения: что оно существует, что находится по этому адресу, что работает, что относится к указанной категории. Для каждого найдёт подтверждения или опровержения в интернете.</p>
        <p class="hint">Отправляются: название, категория, адрес, город, координаты и теги OpenStreetMap. Личные данные не отправляются.</p>
        <button type="button" class="btn btn-primary" id="check-start">Начать проверку</button>
      </div>`;
    $('#check-start').addEventListener('click', () => runPlaceCheck(place));
    updateSourcesBadge(null);
    return;
  }
  box.innerHTML = checkHtml(check, { place: true });
  $('#check-retry', box)?.addEventListener('click', () => runPlaceCheck(place));
  $('#check-cancel', box)?.addEventListener('click', () => check.controller?.abort());
  bindFootnotes(box);
  updateSourcesBadge(check.result);
}

function renderCardSources(place) {
  const key = placeKey(place);
  const check = state.checks.get(key) || (findInHistory(key) ? { result: findInHistory(key).result } : null);
  $('#cview-sources').innerHTML = renderSources(check?.result || null);
}

function updateSourcesBadge(result) {
  const b = $('#sources-badge');
  const n = result?.sources?.length || 0;
  b.hidden = !n;
  b.textContent = n;
}

function bindFootnotes(root) {
  if (!root) return;
  $$('.fn', root).forEach((fn) => fn.addEventListener('click', () => {
    if (!$('#place-card').hidden && root.closest('#place-card')) {
      activateTab($('#ctab-sources'));
      const el = document.getElementById(`src-${fn.dataset.source}`);
      el?.scrollIntoView({ block: 'center', behavior: 'smooth' });
      el?.classList.add('flash');
      setTimeout(() => el?.classList.remove('flash'), 1400);
    } else {
      const el = root.querySelector(`#area-src-${fn.dataset.source}, #promise-src-${fn.dataset.source}`);
      el?.scrollIntoView({ block: 'center', behavior: 'smooth' });
      el?.classList.add('flash');
      setTimeout(() => el?.classList.remove('flash'), 1400);
    }
  }));
}

// ── Отрисовка процесса проверки ───────────────────────────────────────────
function progressHtml(check) {
  const elapsed = Math.round((Date.now() - check.startedAt) / 1000);
  return `
    <div class="progress" role="status">
      <ol class="stages">
        <li class="done">Данные о месте подготовлены</li>
        <li class="active"><span class="spinner" aria-hidden="true"></span>Ищем источники и сверяем утверждения <span class="num muted" data-elapsed>${elapsed} с</span></li>
        <li>Привязка выводов к найденным источникам</li>
      </ol>
      <p class="hint">Обычно 5–20 секунд. Можно продолжать работать — результат сохранится в истории.</p>
      <button type="button" class="btn btn-ghost" id="check-cancel">Отменить</button>
    </div>`;
}

function errorHtml(check) {
  const e = check.error;
  const hint = {
    not_configured: 'Укажите адрес backend-а в настройках (значок справа вверху). Инструкция по развёртыванию — в README репозитория.',
    rate_limited: 'Попробуйте повторить проверку позже.',
    network: 'Проверьте подключение к интернету.',
    aborted: '',
    upstream: 'Gemini временно не ответил. Повторите через минуту.',
  }[e?.code] || '';
  return `
    <div class="error-box">
      <p><strong>${e?.code === 'aborted' ? 'Проверка отменена.' : 'Проверка не выполнена.'}</strong> ${e?.code === 'aborted' ? '' : esc(e?.message || '')}</p>
      ${hint ? `<p>${esc(hint)}</p>` : ''}
      <p class="hint">Никаких выводов не показано: без ответа модели и источников мы ничего не утверждаем.</p>
      <button type="button" class="btn btn-ghost" id="check-retry">Повторить</button>
    </div>`;
}

function checkHtml(check, { place }) {
  if (check.status === 'running') return progressHtml(check);
  if (check.status === 'error') return errorHtml(check);
  return `${renderVerification(check.result)}
    ${place ? '<div class="row-btns"><button type="button" class="btn btn-ghost" id="check-retry">Проверить заново</button></div>' : ''}`;
}

let tickTimer = null;
function ensureTicker() {
  if (tickTimer) return;
  tickTimer = setInterval(() => {
    let any = false;
    state.checks.forEach((c) => { if (c.status === 'running') any = true; });
    $$('[data-elapsed]').forEach((el) => {
      const key = el.closest('#cview-check') ? (state.currentPlace && placeKey(state.currentPlace))
        : el.closest('#promise-result') ? state.promiseKey : areaCheckKey();
      const c = key && state.checks.get(key);
      if (c?.status === 'running') el.textContent = `${Math.round((Date.now() - c.startedAt) / 1000)} с`;
    });
    if (!any) { clearInterval(tickTimer); tickTimer = null; }
  }, 1000);
}

// ── Запуск проверки места ─────────────────────────────────────────────────
async function runPlaceCheck(place) {
  const key = placeKey(place);
  const prev = state.checks.get(key);
  if (prev?.status === 'running') return;
  const city = CITIES[place.cityId] || CITIES[state.cityId];
  const controller = new AbortController();
  const check = { status: 'running', startedAt: Date.now(), controller };
  state.checks.set(key, check);
  if (state.currentPlace?.id === place.id) renderCardCheck(place);
  ensureTicker();

  const payload = {
    mode: 'place',
    city: { id: city.id, name: city.name },
    place: {
      name: place.name || '',
      category: place.type,
      address: place.address,
      lat: place.lat,
      lon: place.lon,
      description: place.description,
      website: place.website,
      phone: place.phone,
      openingHours: place.openingHours,
      brand: place.brand,
      wikidata: place.wikidata,
      osm: { type: place.osmType, id: place.osmId, url: place.sourceUrl, lastEdit: place.lastEdit },
    },
  };

  try {
    const result = await requestVerification(payload, { signal: controller.signal });
    check.status = 'done';
    check.result = result;
    saveToHistory({ key, kind: 'place', title: place.displayName, cityId: city.id, status: result.overall?.status, checkedAt: result.checkedAt, place, result });
    updateHistoryCount();
    if (state.currentPlace?.id !== place.id) toast(`Проверка «${place.displayName}» готова`);
  } catch (e) {
    check.status = 'error';
    check.error = e instanceof VerifyError ? e : new VerifyError(e.message || 'Неизвестная ошибка', 'unknown');
  }
  if (state.currentPlace?.id === place.id) {
    renderCardCheck(place);
    renderCardSources(place);
  }
}

// ── Проверка планов района ────────────────────────────────────────────────
// ═══════════════════════════════════════════════════════════════════════════
// Проверка обещаний: «рядом откроют LRT», «здесь огромная проходимость»…
// ═══════════════════════════════════════════════════════════════════════════
function promiseKeyFor(lat, lng, text) {
  return `promise:${state.cityId}:${Number(lat).toFixed(4)}:${Number(lng).toFixed(4)}:${text.trim().toLowerCase()}`;
}

function updatePromiseCounter() {
  $('#promise-counter').textContent = `${$('#promise-text').value.length}/500`;
}

function bindPromise() {
  const ta = $('#promise-text');
  ta.addEventListener('input', () => {
    updatePromiseCounter();
    $('#promise-error').hidden = true;
  });
  ta.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) runPromiseCheck();
  });
  $$('#promise-examples .example-chip').forEach((b) => b.addEventListener('click', () => {
    ta.value = b.textContent.trim();
    updatePromiseCounter();
    ta.focus();
  }));
  $('#btn-promise').addEventListener('click', runPromiseCheck);
  renderPromise();
}

function renderPromise() {
  const box = $('#promise-result');
  const btn = $('#btn-promise');
  if (!box || !btn) return;
  const p = state.point;
  const where = $('#promise-point');
  if (where) {
    where.dataset.state = p ? 'filled' : 'empty';
    where.textContent = p
      ? `Место: ${p.address || formatCoords(p.lat, p.lng)}`
      : 'Сначала выберите место: кликните по карте или найдите адрес в поиске.';
  }
  const key = state.promiseKey;
  // Результат показываем, только пока выбрана та же точка, для которой он получен.
  const samePoint = key && p && key.startsWith(`promise:${state.cityId}:${p.lat.toFixed(4)}:${p.lng.toFixed(4)}:`);
  const check = samePoint ? (state.checks.get(key) || doneCheck(key)) : null;
  btn.disabled = check?.status === 'running';
  btn.textContent = check?.status === 'running' ? 'Проверяем…' : 'Проверить обещание';
  if (!check) { box.innerHTML = ''; return; }
  if (check.status !== 'done') {
    box.innerHTML = checkHtml(check, { place: false });
  } else {
    const sources = renderSources(check.result).replace(/id="src-/g, 'id="promise-src-');
    box.innerHTML = `${renderVerification(check.result)}
      <details class="area-sources"><summary>Источники (${check.result.sources?.length || 0})</summary>${sources}</details>`;
  }
  $('#check-retry', box)?.addEventListener('click', runPromiseCheck);
  $('#check-cancel', box)?.addEventListener('click', () => check.controller?.abort());
  bindFootnotes(box);
}

function mapContextForCheck(places, source) {
  const groups = ['transport', 'anchors', 'competitors'].flatMap(group => {
    const matches = places.filter(place => place.group === group && Number.isFinite(place.distance));
    const closest = matches.reduce((nearest, place) => !nearest || place.distance < nearest.distance ? place : nearest, null);
    if (!closest) return [];
    return [{ group, count: matches.length, nearest: {
      name: closest.name || '', type: closest.type, distanceM: Math.round(closest.distance),
    } }];
  });
  return groups.length ? { source, groups } : undefined;
}

async function promiseMapContext(point, city, radiusM, categoryId, signal) {
  const analysis = state.analysis;
  if (analysis?.lat === point.lat && analysis.lng === point.lng && analysis.radius === radiusM && analysis.category === categoryId) {
    return mapContextForCheck(state.places, analysis.source);
  }
  const boundary = state.boundaries[city.id] || approximateBoundary(city);
  try {
    const { places } = await loadZonePlacesFromTiles({
      lat: point.lat, lng: point.lng, radiusM, categoryId, city, boundary,
      signal: AbortSignal.any([signal, AbortSignal.timeout(4500)]),
    });
    return mapContextForCheck(dedupePlaces(places), 'tiles');
  } catch {
    return undefined;
  }
}

async function runPromiseCheck() {
  const err = $('#promise-error');
  const text = $('#promise-text').value.trim();
  const p = state.point;
  const problems = [];
  if (!p) problems.push('выберите точку на карте');
  if (text.length < 8) problems.push('напишите, что именно обещают');
  if (problems.length) {
    err.hidden = false;
    err.textContent = `Чтобы проверить обещание, ${problems.join(' и ')}.`;
    if (p) $('#promise-text').focus();
    return;
  }
  err.hidden = true;

  const key = promiseKeyFor(p.lat, p.lng, text);
  const prev = state.checks.get(key);
  if (prev?.status === 'running') return;
  const city = CITIES[state.cityId];
  const radiusM = state.radius;
  const categoryId = state.category;
  const controller = new AbortController();
  const check = { status: 'running', startedAt: Date.now(), controller };
  state.checks.set(key, check);
  state.promiseKey = key;
  renderPromise();
  ensureTicker();

  const payload = {
    mode: 'promise',
    city: { id: city.id, name: city.name },
    promise: {
      text,
      lat: p.lat,
      lon: p.lng,
      address: p.address || '',
      district: p.district || '',
      radiusM,
      businessCategory: BUSINESS_CATEGORIES[categoryId]?.label || '',
      businessDescription: state.description || '',
    },
  };
  try {
    payload.promise.mapContext = await promiseMapContext(p, city, radiusM, categoryId, controller.signal);
    const result = await requestVerification(payload, { signal: controller.signal });
    check.status = 'done';
    check.result = result;
    const short = text.length > 60 ? `${text.slice(0, 59)}…` : text;
    saveToHistory({ key, kind: 'promise', title: `Обещание: «${short}»`, cityId: city.id, status: result.overall?.status, checkedAt: result.checkedAt, promise: payload.promise, result });
    updateHistoryCount();
  } catch (e) {
    check.status = 'error';
    check.error = e instanceof VerifyError ? e : new VerifyError(e.message, 'unknown');
  }
  if (state.promiseKey === key) renderPromise();
}

function areaCheckKey() {
  const a = state.analysis;
  if (!a) return '';
  return `area:${state.cityId}:${a.lat.toFixed(4)}:${a.lng.toFixed(4)}:${a.radius}`;
}

function areaCheckHtml(check) {
  if (check.status !== 'done') return checkHtml(check, { place: false });
  const html = renderVerification(check.result);
  const sources = renderSources(check.result).replace(/id="src-/g, 'id="area-src-');
  return `${html}<details class="area-sources"><summary>Источники (${check.result.sources?.length || 0})</summary>${sources}</details>`;
}

async function runAreaCheck() {
  const a = state.analysis;
  if (!a) return;
  const key = areaCheckKey();
  const city = CITIES[state.cityId];
  const controller = new AbortController();
  const check = { status: 'running', startedAt: Date.now(), controller };
  state.checks.set(key, check);
  renderResults();
  ensureTicker();

  const construction = state.places.filter((p) => p.group === 'construction' && !p.unnamed).slice(0, 10).map((p) => p.displayName);
  const metro = state.places.filter((p) => p.group === 'transport' && /метро|LRT/i.test(p.type)).slice(0, 5).map((p) => p.displayName);
  const payload = {
    mode: 'area',
    city: { id: city.id, name: city.name },
    area: {
      lat: a.lat,
      lon: a.lng,
      radiusM: a.radius,
      address: state.point?.address || '',
      district: state.point?.district || '',
      businessCategory: BUSINESS_CATEGORIES[a.category]?.label || '',
      businessDescription: (state.description || '').slice(0, 600),
      osmConstruction: construction,
      osmTransit: metro,
      mapContext: mapContextForCheck(state.places, a.source),
    },
  };
  try {
    const result = await requestVerification(payload, { signal: controller.signal });
    check.status = 'done';
    check.result = result;
    saveToHistory({ key, kind: 'area', title: `Район: ${state.point?.address || formatCoords(a.lat, a.lng)}`, cityId: city.id, status: result.overall?.status, checkedAt: result.checkedAt, area: payload.area, result });
    updateHistoryCount();
  } catch (e) {
    check.status = 'error';
    check.error = e instanceof VerifyError ? e : new VerifyError(e.message, 'unknown');
  }
  if (areaCheckKey() === key && !$('#results').hidden) renderResults();
}

// ═══════════════════════════════════════════════════════════════════════════
// Модальные окна, история, настройки
// ═══════════════════════════════════════════════════════════════════════════
function bindModals() {
  $$('[data-open]').forEach((b) => b.addEventListener('click', () => openModal(b.dataset.open)));
  $$('dialog').forEach((d) => {
    d.addEventListener('click', (e) => { if (e.target === d) d.close(); });
    $$('[data-close]', d).forEach((b) => b.addEventListener('click', () => d.close()));
  });
  $('#sources-body').innerHTML = renderDataSources();
  $('#history-clear').addEventListener('click', () => {
    clearHistory();
    renderHistory();
    updateHistoryCount();
  });
  $('#settings-form').addEventListener('submit', () => {
    const api = $('#set-api').value.trim();
    if (api && !/^https:\/\//.test(api) && !/^http:\/\/(localhost|127\.0\.0\.1)/.test(api)) {
      toast('Адрес backend-а должен начинаться с https://');
      return;
    }
    setApiBase(api);
    const mt = $('#set-maptiler').value.trim();
    const mtChanged = mt !== getMapTilerKey();
    setMapTilerKey(mt);
    if (mtChanged && mapView) mapView.setBasemap(mapView.styleKey);
    toast('Настройки сохранены');
  });
}

function openModal(id) {
  if (id === 'modal-history') renderHistory();
  if (id === 'modal-settings') {
    $('#set-api').value = getApiBase();
    $('#set-maptiler').value = getMapTilerKey();
  }
  const d = document.getElementById(id);
  if (d && !d.open) d.showModal();
}

function renderHistory() {
  const list = loadHistory();
  const ul = $('#history-list');
  $('#history-clear').hidden = !list.length;
  if (!list.length) {
    ul.innerHTML = '<li class="muted">Проверок пока не было. Откройте любое место на карте и нажмите «Проверить через AI».</li>';
    return;
  }
  ul.innerHTML = list.map((e, i) => `
    <li><button type="button" class="history-row" data-i="${i}">
      <span class="history-title">${esc(e.title)}</span>
      <span class="history-meta">${esc(CITIES[e.cityId]?.name || '')} · ${esc(fmtDate(e.checkedAt, true))}</span>
      ${statusTag(e.status)}
    </button></li>`).join('');
  $$('.history-row', ul).forEach((b) => b.addEventListener('click', async () => {
    const e = list[Number(b.dataset.i)];
    $('#modal-history').close();
    if (e.cityId !== state.cityId) await selectCity(e.cityId);
    if (e.kind === 'place' && e.place) {
      state.searchPlaces.set(e.place.id, e.place);
      mapView?.flyTo(e.place.lon, e.place.lat, 16);
      openCard(e.place);
      activateTab($('#ctab-check'));
    } else if (e.kind === 'promise' && e.promise) {
      setPoint(e.promise.lon, e.promise.lat, 'history', { fly: true });
      $('#promise-text').value = e.promise.text;
      updatePromiseCounter();
      const key = promiseKeyFor(e.promise.lat, e.promise.lon, e.promise.text);
      state.checks.set(key, { status: 'done', result: e.result });
      state.promiseKey = key;
      activateTab($('#tab-point'));
      renderPromise();
      $('#promise-box').scrollIntoView({ block: 'start', behavior: 'smooth' });
    } else if (e.kind === 'area' && e.area) {
      setPoint(e.area.lon, e.area.lat, 'history', { fly: true });
      toast('Точка восстановлена. Соберите данные о районе, чтобы увидеть сохранённую проверку.');
    }
  }));
}

function updateHistoryCount() {
  const n = loadHistory().length;
  const el = $('#history-count');
  el.hidden = !n;
  el.textContent = n;
}

// для отладки в консоли
window.__skeptik = { state, STATUS };

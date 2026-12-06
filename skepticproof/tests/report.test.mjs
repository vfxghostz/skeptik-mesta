// Итог одной строкой, удаление дублей, демо Актобе и отчёт по точке (запуск: node --test tests/)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildSummary, summaryText, buildReportHtml, pluralRu } from '../js/report.js';
import { dedupePlaces, filterZoneElements } from '../js/places.js';
import { boundaryFromOverpass, approximateBoundary } from '../js/geo.js';
import { CITIES, BUSINESS_CATEGORIES } from '../js/config.js';

const P = (group, name, distance, lat = 50.28, lon = 57.16) => ({
  id: `node/${group}${name}${distance}`, group, displayName: name || 'Кафе', unnamed: !name, type: 'Кафе', distance, lat, lon, address: '',
});

test('итог: высокая конкуренция, хороший транспорт, риск стройки — как в примере для жюри', () => {
  const places = [
    ...Array.from({ length: 44 }, (_, i) => P('competitors', `Кафе ${i}`, 50 + i * 20)),
    P('transport', 'Остановка', 320),
    P('construction', 'Стройплощадка', 130),
  ];
  const parts = buildSummary(places, { category: BUSINESS_CATEGORIES.cafe, radius: 1000, source: 'osm' });
  assert.equal(summaryText(parts),
    'Конкуренция высокая: 44 заведения общепита в 1 км. Транспорт хороший: остановка в 320 м. Риск: стройка в 130 м.');
  assert.deepEqual(parts.map((p) => p.level), ['bad', 'good', 'risk']);
});

test('итог: пороги конкуренции считаются на км², а не в штуках', () => {
  const three = Array.from({ length: 3 }, (_, i) => P('competitors', `Аптека ${i}`, 100 + i));
  // 3 аптеки в 1 км (3,14 км²) — низкая; те же 3 в 500 м (0,79 км²) — высокая
  assert.match(buildSummary(three, { category: BUSINESS_CATEGORIES.pharmacy, radius: 1000 })[0].text, /^Конкуренция низкая: 3 аптеки в 1 км/);
  assert.match(buildSummary(three, { category: BUSINESS_CATEGORIES.pharmacy, radius: 500 })[0].text, /^Конкуренция высокая: 3 аптеки в 500 м/);
});

test('итог: без объектов ничего не выдумывает', () => {
  const parts = buildSummary([], { category: BUSINESS_CATEGORIES.cafe, radius: 1000, source: 'tiles' });
  assert.equal(summaryText(parts),
    'Конкурентов не найдено в 1 км. Остановок не найдено в 1 км. Стройки: нет данных (сервер OSM перегружен).');
});

test('склонение', () => {
  assert.equal(pluralRu(1, 'а', 'б', 'в'), 'а');
  assert.equal(pluralRu(22, 'а', 'б', 'в'), 'б');
  assert.equal(pluralRu(11, 'а', 'б', 'в'), 'в');
  assert.equal(pluralRu(44, 'а', 'б', 'в'), 'б');
});

test('дубли: один объект, отмеченный точкой и контуром, показывается один раз', () => {
  const fountainNode = { ...P('anchors', 'Музыкальный фонтан', 300, 50.2800, 57.1600), id: 'node/1' };
  const fountainWay = { ...P('anchors', 'Музыкальный  фонтан', 310, 50.2801, 57.1601), id: 'way/2' };
  const otherBranch = { ...P('competitors', 'Coffee Like', 90, 50.2838, 57.1636), id: 'node/3' };
  const farBranch = { ...P('competitors', 'Coffee Like', 900, 50.2899, 57.1566), id: 'node/4' };
  const unnamed1 = { ...P('competitors', '', 40), id: 'node/5' };
  const unnamed2 = { ...P('competitors', '', 41), id: 'node/6' };
  const out = dedupePlaces([fountainWay, fountainNode, otherBranch, farBranch, unnamed1, unnamed2]);
  assert.deepEqual(out.map((p) => p.id).sort(), ['node/1', 'node/3', 'node/4', 'node/5', 'node/6']);
});

test('демо Актобе: сохранённые данные реальные, внутри города и без дублей после обработки', () => {
  const demo = JSON.parse(readFileSync(new URL('../data/demo/aktobe.json', import.meta.url)));
  const boundaryJson = JSON.parse(readFileSync(new URL('../data/boundaries/aktobe.json', import.meta.url)));
  const city = CITIES.aktobe;
  const boundary = boundaryJson.elements ? boundaryFromOverpass(boundaryJson, city) : boundaryJson;
  assert.equal(demo.city, 'aktobe');
  assert.ok(demo.elements.length >= 50, 'в снимке должно быть достаточно объектов');
  assert.ok(demo.elements.every((e) => e.timestamp && e.id), 'у каждого объекта есть id и дата правки OSM');

  const { places } = filterZoneElements(demo.elements, {
    lat: demo.point.lat, lng: demo.point.lng, radiusM: demo.radius, categoryId: demo.category, city, boundary: boundary || approximateBoundary(city),
  });
  const clean = dedupePlaces(places);
  const competitors = clean.filter((p) => p.group === 'competitors');
  const stops = clean.filter((p) => p.group === 'transport');
  assert.ok(competitors.length > 20, `конкурентов: ${competitors.length}`);
  assert.ok(stops.length > 0);
  assert.ok(stops.length < places.filter((p) => p.group === 'transport').length, 'парные остановки схлопнуты');
  const names = clean.filter((p) => !p.unnamed).map((p) => `${p.group}|${p.displayName}`);
  const nearDupes = clean.filter((p, i) => !p.unnamed && clean.some((q, j) => j < i && !q.unnamed
    && q.group === p.group && q.displayName === p.displayName && Math.abs(q.lat - p.lat) < 0.001 && Math.abs(q.lon - p.lon) < 0.0015));
  assert.equal(nearDupes.length, 0, `рядом стоящие дубли: ${nearDupes.map((p) => p.displayName)}`);
  assert.ok(names.length > 0);
});

test('отчёт по точке: содержит итог, адрес, таблицы и экранирует текст', () => {
  const places = [P('competitors', 'Кафе <script>', 120), P('transport', 'Остановка', 200)];
  const summary = buildSummary(places, { category: BUSINESS_CATEGORIES.cafe, radius: 1000 });
  const html = buildReportHtml({
    city: CITIES.aktobe,
    point: { lat: 50.2839, lng: 57.167, address: 'Центр Актобе' },
    category: BUSINESS_CATEGORIES.cafe,
    radius: 1000,
    places,
    analysis: { source: 'demo', at: '2026-11-28T15:40:35Z', capturedAt: '2026-11-28T15:40:35Z' },
    summary,
    promise: { text: 'Рядом откроют LRT', result: { summary: 'Подтверждений нет', overall: { status: 'unconfirmed' }, claims: [{ text: 'Станция LRT', status: 'unconfirmed', sourceIds: [1] }], sources: [{ id: 1, title: 'Новость', url: 'https://example.kz/a' }], checkedAt: '2026-11-28T16:00:00Z' } },
    area: null,
    mapImage: null,
    pageUrl: 'https://example.org/?city=aktobe',
  });
  assert.match(html, /Отчёт по точке/);
  assert.match(html, /Центр Актобе/);
  assert.match(html, /Конкуренция низкая: 1 заведение общепита в 1 км\./);
  assert.match(html, /Не подтверждено/);
  assert.match(html, /«Рядом откроют LRT»/);
  assert.match(html, /https:\/\/example\.kz\/a/);
  assert.ok(!html.includes('<script>'), 'название места должно экранироваться');
});

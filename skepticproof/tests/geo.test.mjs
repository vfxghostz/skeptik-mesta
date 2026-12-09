// Тесты географической логики фронтенда (запуск: node --test tests/)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { assembleRings, pointInBoundary, boundaryFromOverpass, parseCoordinates, haversine, formatDistance } from '../js/geo.js';
import { filterZoneElements, buildZoneQuery, classify, toPlace } from '../js/places.js';
import { partitionByCity, detectCategory } from '../js/search.js';
import { CITIES } from '../js/config.js';

// Упрощённая «граница Алматы», разбитая на 3 линии в разном направлении — как в OSM.
const almatyWays = [
  [[76.75, 43.15], [77.05, 43.15], [77.05, 43.30]],
  [[76.75, 43.35], [77.05, 43.35], [77.05, 43.30]], // идёт «навстречу» — нужно развернуть
  [[76.75, 43.35], [76.75, 43.15]],
];

function overpassBoundary(city, ways, { adminLevel = city.adminLevel, name = city.name, inner = [] } = {}) {
  return {
    elements: [
      // «ловушка»: область с тем же уровнем, но другим названием
      { type: 'relation', id: 1, tags: { boundary: 'administrative', admin_level: adminLevel, name: 'Алматинская область' }, members: [] },
      {
        type: 'relation', id: 2465058,
        tags: { boundary: 'administrative', admin_level: adminLevel, name },
        members: [
          ...ways.map((w) => ({ type: 'way', role: 'outer', geometry: w.map(([lon, lat]) => ({ lon, lat })) })),
          ...inner.map((w) => ({ type: 'way', role: 'inner', geometry: w.map(([lon, lat]) => ({ lon, lat })) })),
          { type: 'relation', role: 'subarea' },
        ],
      },
    ],
  };
}

test('сборка колец из разрозненных линий границы', () => {
  const rings = assembleRings(almatyWays);
  assert.equal(rings.length, 1);
  const r = rings[0];
  assert.deepEqual(r[0], r[r.length - 1]);
  assert.equal(r.length, 6);
});

test('граница выбирается по названию и admin_level, area id корректный', () => {
  const b = boundaryFromOverpass(overpassBoundary(CITIES.almaty, almatyWays), CITIES.almaty);
  assert.equal(b.osmId, 2465058);
  assert.equal(b.areaId, 3602465058);
  assert.equal(b.approximate, false);
  assert.deepEqual(b.bbox, [76.75, 43.15, 77.05, 43.35]);
});

test('граница не найдена → null (сработает запасной вариант)', () => {
  const json = overpassBoundary(CITIES.aktobe, almatyWays, { name: 'Мұғалжар ауданы' });
  assert.equal(boundaryFromOverpass(json, CITIES.aktobe), null);
});

test('Актобе: распознаётся казахское название «Ақтөбе Қ.Ә.»', () => {
  const ways = [[[57.0, 50.2], [57.4, 50.2], [57.4, 50.4], [57.0, 50.4], [57.0, 50.2]]];
  const b = boundaryFromOverpass(overpassBoundary(CITIES.aktobe, ways, { name: 'Ақтөбе Қ.Ә.' }), CITIES.aktobe);
  assert.ok(b);
  assert.ok(pointInBoundary(57.2, 50.28, b));
});

test('точка в полигоне учитывает внутренние кольца (анклавы)', () => {
  const hole = [[[76.90, 43.20], [76.95, 43.20], [76.95, 43.25], [76.90, 43.25], [76.90, 43.20]]];
  const b = boundaryFromOverpass(overpassBoundary(CITIES.almaty, almatyWays, { inner: hole }), CITIES.almaty);
  assert.equal(pointInBoundary(76.80, 43.20, b), true);
  assert.equal(pointInBoundary(76.92, 43.22, b), false, 'анклав исключён');
  assert.equal(pointInBoundary(77.25, 43.36, b), false, 'Талгар — вне города');
});

const almaty = boundaryFromOverpass(overpassBoundary(CITIES.almaty, almatyWays), CITIES.almaty);
const astana = boundaryFromOverpass(
  overpassBoundary(CITIES.astana, [[[71.3, 51.05], [71.6, 51.05], [71.6, 51.25], [71.3, 51.25], [71.3, 51.05]]]),
  CITIES.astana,
);
const aktobe = boundaryFromOverpass(
  overpassBoundary(CITIES.aktobe, [[[57.0, 50.2], [57.4, 50.2], [57.4, 50.4], [57.0, 50.4], [57.0, 50.2]]], { name: 'Ақтөбе Қ.Ә.' }),
  CITIES.aktobe,
);
const boundaries = { almaty, astana, aktobe };

test('объекты из пригородов и других городов не попадают в зону', () => {
  const elements = [
    { type: 'node', id: 1, lat: 43.2025, lon: 76.8921, tags: { shop: 'mall', name: 'MEGA Alma-Ata' }, timestamp: '2026-01-01T00:00:00Z' },
    { type: 'node', id: 2, lat: 43.37, lon: 77.0, tags: { shop: 'mall', name: 'ТРЦ за городом' } }, // за границей
    { type: 'way', id: 3, center: { lat: 43.21, lon: 76.90 }, tags: { landuse: 'construction', name: 'Стройка' } },
    { type: 'node', id: 4, lat: 43.205, lon: 76.895, tags: { amenity: 'cafe', name: 'Кофейня' } },
    { type: 'node', id: 4, lat: 43.205, lon: 76.895, tags: { amenity: 'cafe', name: 'Кофейня' } }, // дубликат
    { type: 'node', id: 5, lat: 43.30, lon: 76.95, tags: { amenity: 'cafe', name: 'Далеко' } }, // вне радиуса
  ];
  const { places, outsideCity } = filterZoneElements(elements, {
    lat: 43.203, lng: 76.893, radiusM: 3000, categoryId: 'cafe', city: CITIES.almaty, boundary: almaty,
  });
  assert.equal(outsideCity, 1);
  assert.deepEqual(places.map((p) => p.osmId).sort(), [1, 3, 4]);
  assert.equal(places.find((p) => p.osmId === 4).group, 'competitors');
  assert.equal(places.find((p) => p.osmId === 3).group, 'construction');
  assert.equal(places.find((p) => p.osmId === 1).group, 'anchors');
  assert.ok(places[0].distance <= places[1].distance, 'сортировка по расстоянию');
});

test('запрос Overpass ограничен радиусом, без медленного area-фильтра', () => {
  const q = buildZoneQuery({ lat: 43.2, lng: 76.9, radiusM: 1000, categoryId: 'pharmacy', areaId: 3602465058 });
  assert.doesNotMatch(q, /area/);
  assert.match(q, /nwr\[amenity=pharmacy\]\(around:1000,43\.200000,76\.900000\);/);
  assert.match(q, /node\[highway=bus_stop\]\(around:1000/);
});

test('поиск: результат из Астаны не выдаётся как место Алматы', () => {
  const results = [
    { name: 'Хан Шатыр', lat: 51.1325, lon: 71.4036, osmType: 'way', osmId: 10 },
    { name: 'MEGA Alma-Ata', lat: 43.2025, lon: 76.8921, osmType: 'way', osmId: 11 },
    { name: 'MEGA Alma-Ata', lat: 43.2025, lon: 76.8921, osmType: 'way', osmId: 11 }, // дубль
    { name: 'Где-то в Москве', lat: 55.75, lon: 37.6 },
  ];
  const { inside, elsewhere } = partitionByCity(results, 'almaty', boundaries);
  assert.deepEqual(inside.map((r) => r.name), ['MEGA Alma-Ata']);
  assert.equal(elsewhere.length, 1);
  assert.equal(elsewhere[0].otherCity, 'astana');
});

test('разбор координат', () => {
  assert.deepEqual(parseCoordinates('43.238, 76.945'), { lat: 43.238, lng: 76.945 });
  assert.deepEqual(parseCoordinates('50,2839 57,1670'), { lat: 50.2839, lng: 57.167 });
  assert.deepEqual(parseCoordinates('51.17;71.45'), { lat: 51.17, lng: 71.45 });
  assert.equal(parseCoordinates('Абая 10'), null);
  assert.equal(parseCoordinates('95, 200'), null);
});

test('определение категории в поисковом запросе', () => {
  assert.equal(detectCategory('аптека'), 'pharmacy');
  assert.equal(detectCategory('Кофейня'), 'cafe');
  assert.equal(detectCategory('Абая 10'), null);
});

test('модель места: подписи, адрес, ссылка на OSM', () => {
  const p = toPlace({ type: 'node', id: 42, lat: 50.28, lon: 57.2, tags: { railway: 'station', station: 'subway', name: 'Алатау', 'addr:street': 'Абая', 'addr:housenumber': '1' } }, 'transport', 'almaty');
  assert.equal(p.type, 'Станция метро');
  assert.equal(p.address, 'Абая, 1');
  assert.equal(p.sourceUrl, 'https://www.openstreetmap.org/node/42');
  assert.equal(classify({ tags: { railway: 'tram_stop' } }, 'cafe'), 'transport');
});

test('расстояния', () => {
  const d = haversine(43.2380, 76.9126, 43.2025, 76.8921);
  assert.ok(d > 4000 && d < 4500);
  assert.equal(formatDistance(430), '430 м');
  assert.equal(formatDistance(2540), '2,5 км');
});

test('готовые границы городов: центр внутри, пригороды снаружи', async () => {
  const { readFile } = await import('node:fs/promises');
  const load = async (id) => JSON.parse(await readFile(new URL(`../data/boundaries/${id}.json`, import.meta.url), 'utf8'));
  const almaty = await load('almaty');
  const astana = await load('astana');
  const aktobe = await load('aktobe');
  assert.equal(almaty.osmId, 2465058);
  assert.ok(pointInBoundary(76.9286, 43.2567, almaty), 'центр Алматы');
  assert.ok(!pointInBoundary(77.2397, 43.3036, almaty), 'Талгар — не Алматы');
  assert.ok(!pointInBoundary(76.6236, 43.2006, almaty), 'Каскелен — не Алматы');
  assert.ok(pointInBoundary(71.4304, 51.1282, astana), 'центр Астаны');
  assert.ok(!pointInBoundary(71.6703, 51.2131, astana), 'степь к северо-востоку — не Астана');
  assert.ok(pointInBoundary(57.18519, 50.28907, aktobe), 'центр Актобе');
  assert.ok(!pointInBoundary(76.9286, 43.2567, aktobe), 'Алматы — не Актобе');
  for (const [id, c] of Object.entries(CITIES)) {
    const b = { almaty, astana, aktobe }[id];
    assert.ok(pointInBoundary(c.probe[0], c.probe[1], b), `точка-зонд ${id} внутри своей границы`);
  }
});

test('Overpass rejects an HTTP 200 error and keeps waiting for a valid mirror', async t => {
  const { overpass } = await import('../js/geo.js');
  const elements = [{ type: 'node', id: 42, tags: { shop: 'supermarket' } }];
  let calls = 0;
  t.mock.method(globalThis, 'fetch', async () => {
    if (++calls === 1) return Response.json({ error: 'Upstream refused request' });
    await new Promise(resolve => setTimeout(resolve, 10));
    return Response.json({ elements });
  });
  assert.deepEqual((await overpass('test query')).elements, elements);
});

test('Overpass separates an unavailable dataset from a valid empty dataset', async t => {
  const { overpass } = await import('../js/geo.js');
  const upstream = t.mock.method(globalThis, 'fetch', async () => Response.json({}));
  await assert.rejects(overpass('test query'), { kind: 'upstream' });
  upstream.mock.mockImplementation(async () => Response.json({ elements: [] }));
  assert.deepEqual((await overpass('test query')).elements, []);
});

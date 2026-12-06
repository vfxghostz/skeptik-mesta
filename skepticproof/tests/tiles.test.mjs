// Тесты разбора векторных тайлов и правил «здесь нельзя открыть бизнес».
// Тайлы собираются здесь же маленьким кодировщиком MVT, чтобы не зависеть от сети.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { decodeTile, decodeGeometry, polygonsOf, polygonAt, tileToLngLat, lngLatToTile, tilesForRadius } from '../js/mvt.js';
import { evaluateRestrictions, poiToElement, isAnchor } from '../js/tilesource.js';
import { classify } from '../js/places.js';

// ── мини-кодировщик protobuf / MVT ──────────────────────────────────────────
const varint = (n) => { const out = []; while (n > 127) { out.push((n & 127) | 128); n = Math.floor(n / 128); } out.push(n); return out; };
const zz = (n) => (n < 0 ? -2 * n - 1 : 2 * n);
const field = (num, wire, payload) => [...varint((num << 3) | wire), ...payload];
const lenField = (num, bytes) => field(num, 2, [...varint(bytes.length), ...bytes]);
const str = (s) => [...new TextEncoder().encode(s)];
const packed = (num, arr) => lenField(num, arr.flatMap(varint));

function geomPoint(x, y) { return [9, zz(x), zz(y)]; }
function geomPolygon(rings) {
  const out = [];
  let cx = 0; let cy = 0;
  for (const ring of rings) {
    const [x0, y0] = ring[0];
    out.push(9, zz(x0 - cx), zz(y0 - cy)); cx = x0; cy = y0;
    out.push(((ring.length - 1) << 3) | 2);
    for (const [x, y] of ring.slice(1)) { out.push(zz(x - cx), zz(y - cy)); cx = x; cy = y; }
    out.push(15); // ClosePath
  }
  return out;
}

function layer(name, features) {
  const keys = []; const values = [];
  const k = (key) => { let i = keys.indexOf(key); if (i < 0) { keys.push(key); i = keys.length - 1; } return i; };
  const v = (val) => { let i = values.indexOf(val); if (i < 0) { values.push(val); i = values.length - 1; } return i; };
  const feats = features.map((f) => {
    const tags = Object.entries(f.props || {}).flatMap(([key, val]) => [k(key), v(val)]);
    return lenField(2, [...field(1, 0, varint(f.id || 1)), ...packed(2, tags), ...field(3, 0, varint(f.type)), ...packed(4, f.geometry)]);
  });
  return lenField(3, [
    ...field(15, 0, varint(2)), // version — поле до имени, проверяет пропуск полей
    ...lenField(1, str(name)),
    ...feats.flat(),
    ...keys.flatMap((key) => lenField(3, str(key))),
    ...values.flatMap((val) => lenField(4, typeof val === 'number' ? field(5, 0, varint(val)) : lenField(1, str(val)))),
    ...field(5, 0, varint(4096)),
  ]);
}
const tile = (...layers) => new Uint8Array(layers.flat());

// Квадрат по часовой стрелке в координатах тайла (ось y вниз) — внешнее кольцо.
const square = (x0, y0, s) => [[x0, y0], [x0 + s, y0], [x0 + s, y0 + s], [x0, y0 + s], [x0, y0]];

const Z = 14; const TX = 11178; const TY = 5585;
const at = (px, py) => tileToLngLat(TX + px / 4096, TY + py / 4096, Z); // [lng, lat]

const buf = tile(
  layer('transportation', [{ type: 2, props: { class: 'primary' }, geometry: [9, 0, 0, 10, 100, 100] }]),
  layer('poi', [
    { type: 1, props: { class: 'town_hall', subclass: 'courthouse', name: 'Городской суд' }, geometry: geomPoint(1050, 1050) },
    { type: 1, props: { class: 'cafe', subclass: 'cafe', name: 'Кофейня' }, geometry: geomPoint(3050, 3050) },
    { type: 1, props: { class: 'office', subclass: 'government', name: 'ТОО Ромашка' }, geometry: geomPoint(3060, 3060) },
    { type: 1, props: { class: 'bus', subclass: 'bus_stop', name: 'Остановка' }, geometry: geomPoint(3100, 3100) },
    { type: 1, props: { class: 'parking', subclass: 'parking' }, geometry: geomPoint(3200, 3200) },
  ]),
  // Два здания склеены в один признак, как в тайлах OpenFreeMap.
  layer('building', [{ type: 3, props: { render_height: 5 }, geometry: geomPolygon([square(1000, 1000, 200), square(3000, 3000, 200)]) }]),
  layer('landuse', [{ type: 3, props: { class: 'cemetery' }, geometry: geomPolygon([square(100, 3500, 300)]) }]),
  layer('water', [{ type: 3, props: { class: 'lake' }, geometry: geomPolygon([square(3500, 100, 300)]) }]),
);

test('разбор тайла: слои, свойства, пропуск ненужных слоёв', () => {
  const all = decodeTile(buf);
  assert.deepEqual(Object.keys(all).sort(), ['building', 'landuse', 'poi', 'transportation', 'water']);
  assert.equal(all.poi.features[0].props.subclass, 'courthouse');
  const only = decodeTile(buf, new Set(['poi', 'water']));
  assert.deepEqual(Object.keys(only).sort(), ['poi', 'water']);
  assert.equal(only.poi.features.length, 5);
});

test('геометрия: склеенные здания делятся на отдельные полигоны', () => {
  const b = decodeTile(buf).building;
  assert.equal(decodeGeometry(b.features[0].geometry).length, 2);
  assert.equal(polygonsOf(b.features[0]).length, 2);
  assert.ok(polygonAt(b, 1100 / 4096, 1100 / 4096));
  assert.equal(polygonAt(b, 2000 / 4096, 2000 / 4096), null);
});

test('координаты тайла туда и обратно', () => {
  const [lng, lat] = at(1000, 1000);
  const [fx, fy] = lngLatToTile(lng, lat, Z);
  assert.ok(Math.abs(fx - (TX + 1000 / 4096)) < 1e-9 && Math.abs(fy - (TY + 1000 / 4096)) < 1e-9);
  assert.ok(tilesForRadius(57.18519, 50.28907, 500).length <= 4);
});

const layers = decodeTile(buf);
const check = (px, py) => { const [lng, lat] = at(px, py); return evaluateRestrictions(layers, Z, TX, TY, lng, lat); };

test('ограничения: точка в здании суда (в углу здания, далеко от метки) — запрещено', () => {
  const r = check(1190, 1190);
  assert.equal(r.level, 'block');
  assert.equal(r.reasons[0].label, 'здание суда');
  assert.equal(r.reasons[0].name, 'Городской суд');
});

test('ограничения: соседнее здание из того же склеенного признака не запрещено', () => {
  const r = check(3150, 3150);
  assert.notEqual(r.level, 'block');
  assert.equal(r.level, 'warn', 'office=government — только предупреждение');
});

test('ограничения: кладбище и водоём', () => {
  assert.deepEqual([check(200, 3600).level, check(200, 3600).reasons[0].label], ['block', 'кладбище']);
  assert.deepEqual([check(3600, 200).level, check(3600, 200).reasons[0].label], ['block', 'водоём']);
});

test('ограничения: обычная улица — можно', () => {
  assert.equal(check(2000, 2000).level, 'ok');
});

test('объекты тайла превращаются в элементы как от Overpass', () => {
  const poi = (props) => poiToElement({ lng: 57, lat: 50, props });
  assert.deepEqual(poi({ class: 'cafe', subclass: 'cafe', name: 'К' }).tags, { name: 'К', amenity: 'cafe' });
  assert.equal(poi({ class: 'bus', subclass: 'bus_stop' }).tags.highway, 'bus_stop');
  assert.equal(poi({ class: 'grocery', subclass: 'supermarket' }).tags.shop, 'supermarket');
  assert.equal(poi({ class: 'parking', subclass: 'parking' }), null);
  assert.equal(classify(poi({ class: 'cafe', subclass: 'restaurant' }), 'cafe'), 'competitors');
  assert.equal(classify(poi({ class: 'bus', subclass: 'bus_stop' }), 'cafe'), 'transport');
  assert.ok(isAnchor({ shop: 'mall' }));
  assert.ok(!isAnchor({ shop: 'convenience' }));
});

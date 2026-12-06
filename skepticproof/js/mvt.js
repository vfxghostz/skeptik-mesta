/**
 * mvt.js — чтение векторных тайлов карты (Mapbox Vector Tile, схема OpenMapTiles) от OpenFreeMap.
 *
 * Зачем: публичные серверы Overpass часто перегружены. Тайлы карты раздаются быстро и уже
 * содержат кафе, магазины, аптеки, остановки, а также участки (кладбища, военные зоны,
 * школы, вода). Этого хватает, чтобы:
 *  - показать места вокруг точки, когда Overpass не отвечает;
 *  - понять, что точка стоит на территории, где бизнес открыть нельзя.
 *
 * Здесь только минимальный разбор protobuf, без сторонних библиотек.
 */

const TILEJSON_URL = 'https://tiles.openfreemap.org/planet';
export const POI_ZOOM = 14;

// ── protobuf ────────────────────────────────────────────────────────────────
class Pbf {
  constructor(buf) { this.buf = buf; this.pos = 0; this.len = buf.length; }
  varint() {
    let val = 0;
    let shift = 0;
    let b;
    do {
      b = this.buf[this.pos++];
      val += (b & 0x7f) * 2 ** shift;
      shift += 7;
    } while (b & 0x80 && shift < 70);
    return val;
  }
  svarint() { const v = this.varint(); return v % 2 === 1 ? (v + 1) / -2 : v / 2; }
  bytes() { const n = this.varint(); const s = this.buf.subarray(this.pos, this.pos + n); this.pos += n; return s; }
  string() { return new TextDecoder().decode(this.bytes()); }
  skip(wire) {
    if (wire === 0) this.varint();
    else if (wire === 1) this.pos += 8;
    else if (wire === 2) { const n = this.varint(); this.pos += n; } // сначала длина, потом сдвиг
    else if (wire === 5) this.pos += 4;
    else throw new Error(`неизвестный тип поля protobuf ${wire}`);
  }
  packed() {
    const end = this.varint() + this.pos;
    const out = [];
    while (this.pos < end) out.push(this.varint());
    return out;
  }
}

function readValue(p) {
  const end = p.varint() + p.pos;
  let v = null;
  while (p.pos < end) {
    const tag = p.varint();
    const f = tag >> 3;
    const w = tag & 7;
    if (f === 1) v = p.string();
    else if (f === 2) { v = new DataView(p.buf.buffer, p.buf.byteOffset + p.pos, 4).getFloat32(0, true); p.pos += 4; }
    else if (f === 3) { v = new DataView(p.buf.buffer, p.buf.byteOffset + p.pos, 8).getFloat64(0, true); p.pos += 8; }
    else if (f === 4 || f === 5) v = p.varint();
    else if (f === 6) v = p.svarint();
    else if (f === 7) v = Boolean(p.varint());
    else p.skip(w);
  }
  return v;
}

function readFeature(p) {
  const end = p.varint() + p.pos;
  const f = { id: null, tags: [], type: 0, geometry: [] };
  while (p.pos < end) {
    const tag = p.varint();
    const n = tag >> 3;
    const w = tag & 7;
    if (n === 1) f.id = p.varint();
    else if (n === 2) f.tags = p.packed();
    else if (n === 3) f.type = p.varint();
    else if (n === 4) f.geometry = p.packed();
    else p.skip(w);
  }
  return f;
}

function readLayer(p, wanted) {
  const end = p.varint() + p.pos;
  const layer = { name: '', extent: 4096, keys: [], values: [], features: [] };
  const rawFeatures = [];
  while (p.pos < end) {
    const tag = p.varint();
    const n = tag >> 3;
    const w = tag & 7;
    if (n === 1) layer.name = p.string();
    else if (n === 2) {
      if (wanted && layer.name && !wanted.has(layer.name)) p.skip(w);
      else rawFeatures.push(readFeature(p));
    } else if (n === 3) layer.keys.push(p.string());
    else if (n === 4) layer.values.push(readValue(p));
    else if (n === 5) layer.extent = p.varint();
    else p.skip(w);
  }
  layer.features = rawFeatures.map((f) => {
    const props = {};
    for (let i = 0; i + 1 < f.tags.length; i += 2) props[layer.keys[f.tags[i]]] = layer.values[f.tags[i + 1]];
    return { id: f.id, type: f.type, props, geometry: f.geometry };
  });
  return layer;
}

/** Разбирает тайл. `wanted` — набор имён слоёв, остальные пропускаются. */
export function decodeTile(buf, wanted = null) {
  const p = new Pbf(buf);
  const layers = {};
  while (p.pos < p.len) {
    const tag = p.varint();
    if (tag >> 3 === 3) {
      const layer = readLayer(p, wanted);
      if (!wanted || wanted.has(layer.name)) layers[layer.name] = layer;
    } else p.skip(tag & 7);
  }
  return layers;
}

/** Геометрия признака в координатах тайла: массив колец/линий/точек [[x, y], …]. */
export function decodeGeometry(cmds) {
  const parts = [];
  let cur = null;
  let x = 0;
  let y = 0;
  let i = 0;
  const zz = (v) => (v % 2 === 1 ? (v + 1) / -2 : v / 2);
  while (i < cmds.length) {
    const c = cmds[i++];
    const id = c & 7;
    const count = c >> 3;
    if (id === 1 || id === 2) {
      for (let k = 0; k < count; k++) {
        x += zz(cmds[i++]);
        y += zz(cmds[i++]);
        if (id === 1) { cur = [[x, y]]; parts.push(cur); } else cur?.push([x, y]);
      }
    } else if (id === 7 && cur) cur.push(cur[0]);
  }
  return parts;
}

// ── координаты ──────────────────────────────────────────────────────────────
export function lngLatToTile(lng, lat, z) {
  const n = 2 ** z;
  const x = ((lng + 180) / 360) * n;
  const r = (lat * Math.PI) / 180;
  const y = ((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * n;
  return [x, y];
}

export function tileToLngLat(tx, ty, z) {
  const n = 2 ** z;
  const lng = (tx / n) * 360 - 180;
  const lat = (Math.atan(Math.sinh(Math.PI * (1 - (2 * ty) / n))) * 180) / Math.PI;
  return [lng, lat];
}

/** Тайлы зума z, покрывающие круг радиуса radiusM вокруг точки. */
export function tilesForRadius(lng, lat, radiusM, z = POI_ZOOM) {
  const dLat = radiusM / 111320;
  const dLng = radiusM / (111320 * Math.cos((lat * Math.PI) / 180));
  const [x0, y0] = lngLatToTile(lng - dLng, lat + dLat, z);
  const [x1, y1] = lngLatToTile(lng + dLng, lat - dLat, z);
  const out = [];
  for (let x = Math.floor(x0); x <= Math.floor(x1); x++) {
    for (let y = Math.floor(y0); y <= Math.floor(y1); y++) out.push([z, x, y]);
  }
  return out;
}

// ── загрузка ────────────────────────────────────────────────────────────────
let tileTemplate = null;
const tileCache = new Map();

async function template(signal) {
  if (tileTemplate) return tileTemplate;
  const res = await fetch(TILEJSON_URL, { signal });
  if (!res.ok) throw new Error(`TileJSON ${res.status}`);
  const tj = await res.json();
  if (!tj.tiles?.[0]) throw new Error('В TileJSON нет адреса тайлов');
  tileTemplate = tj.tiles[0];
  return tileTemplate;
}

async function gunzipIfNeeded(buf) {
  if (buf[0] !== 0x1f || buf[1] !== 0x8b || typeof DecompressionStream === 'undefined') return buf;
  const stream = new Blob([buf]).stream().pipeThrough(new DecompressionStream('gzip'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** Загружает и разбирает тайл (с кэшем в памяти). */
export async function loadTile(z, x, y, { signal, layers } = {}) {
  const key = `${z}/${x}/${y}`;
  if (!tileCache.has(key)) {
    tileCache.set(key, (async () => {
      const url = (await template(signal)).replace('{z}', z).replace('{x}', x).replace('{y}', y);
      const res = await fetch(url, { signal });
      if (res.status === 204 || res.status === 404) return new Uint8Array(0);
      if (!res.ok) throw new Error(`Тайл ${res.status}`);
      return gunzipIfNeeded(new Uint8Array(await res.arrayBuffer()));
    })().catch((e) => { tileCache.delete(key); throw e; }));
  }
  const buf = await tileCache.get(key);
  return decodeTile(buf, layers ? new Set(layers) : null);
}

/** Точечные объекты слоя poi в виде {lng, lat, props}. */
export function poiFeatures(layers, z, x, y) {
  const layer = layers.poi;
  if (!layer) return [];
  const out = [];
  for (const f of layer.features) {
    if (f.type !== 1) continue;
    const [pt] = decodeGeometry(f.geometry);
    if (!pt?.[0]) continue;
    const [px, py] = pt[0];
    const [lng, lat] = tileToLngLat(x + px / layer.extent, y + py / layer.extent, z);
    out.push({ id: f.id, lng, lat, props: f.props });
  }
  return out;
}

/** Попадает ли точка (в долях тайла 0..1) в полигон признака. Чётно-нечётное правило по всем кольцам. */
export function featureContains(f, extent, u, v) {
  if (f.type !== 3) return false;
  const px = u * extent;
  const py = v * extent;
  let inside = false;
  for (const ring of decodeGeometry(f.geometry)) {
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [xi, yi] = ring[i];
      const [xj, yj] = ring[j];
      if ((yi > py) !== (yj > py) && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi) inside = !inside;
    }
  }
  return inside;
}

/** Знаковая площадь кольца (в координатах тайла, ось y вниз). У внешних колец MVT она положительна. */
export function ringArea(ring) {
  let a = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) a += ring[j][0] * ring[i][1] - ring[i][0] * ring[j][1];
  return a / 2;
}

/**
 * Делит полигональный признак на отдельные полигоны [внешнее кольцо, …дыры].
 * Это важно: в тайлах OpenFreeMap многие здания склеены в один признак.
 */
export function polygonsOf(f) {
  if (f.type !== 3) return [];
  const polys = [];
  for (const ring of decodeGeometry(f.geometry)) {
    if (ring.length < 4) continue;
    const area = ringArea(ring);
    if (area > 0 || !polys.length) polys.push([ring]);
    else if (area < 0) polys[polys.length - 1].push(ring);
  }
  return polys;
}

/** Точка (px, py в координатах тайла) внутри полигона с дырами. */
export function polygonContains(rings, px, py) {
  let inside = false;
  for (const ring of rings) {
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [xi, yi] = ring[i];
      const [xj, yj] = ring[j];
      if ((yi > py) !== (yj > py) && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi) inside = !inside;
    }
  }
  return inside;
}

/** Отдельный полигон слоя, содержащий точку (u, v — доли тайла), или null. */
export function polygonAt(layer, u, v) {
  if (!layer) return null;
  const px = u * layer.extent;
  const py = v * layer.extent;
  for (const f of layer.features) {
    for (const poly of polygonsOf(f)) {
      if (polygonContains(poly, px, py)) return { rings: poly, props: f.props, extent: layer.extent };
    }
  }
  return null;
}

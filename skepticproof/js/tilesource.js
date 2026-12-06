/**
 * tilesource.js — данные из векторных тайлов карты (OpenFreeMap, схема OpenMapTiles).
 *
 * 1) Запасной источник мест вокруг точки, когда Overpass перегружен или долго не отвечает.
 *    Объекты тайла превращаются в «элементы как от Overpass», и дальше работает обычная
 *    логика: группы, расстояния, проверка границы города.
 * 2) Проверка «можно ли здесь открыть бизнес»: суды, полиция, акиматы, военные
 *    территории, кладбища, школы, больницы, водоёмы и т. п.
 */
import { tilesForRadius, loadTile, poiFeatures, featureContains, polygonAt, polygonContains, lngLatToTile, POI_ZOOM } from './mvt.js';
import { filterZoneElements, classify } from './places.js';

// ── Восстановление тегов OSM по классам OpenMapTiles ─────────────────────────
// В тайлах у объекта есть class (обобщение) и subclass (исходное значение тега).
const AMENITY = new Set(['cafe', 'restaurant', 'fast_food', 'bar', 'pub', 'food_court', 'pharmacy', 'clinic', 'doctors',
  'dentist', 'hospital', 'school', 'college', 'university', 'kindergarten', 'language_school', 'driving_school',
  'car_wash', 'coworking_space', 'marketplace', 'bus_station', 'bank', 'cinema', 'theatre', 'library', 'courthouse',
  'police', 'prison', 'townhall', 'fire_station', 'embassy', 'place_of_worship', 'grave_yard', 'post_office',
  'fuel', 'veterinary', 'nightclub', 'ice_cream', 'arts_centre', 'community_centre']);
const LEISURE = new Set(['fitness_centre', 'sports_centre', 'park', 'stadium', 'water_park', 'swimming_pool']);
const TOURISM = new Set(['hotel', 'hostel', 'guest_house', 'motel', 'apartment', 'museum', 'attraction', 'gallery', 'zoo']);
const SHOP_CLASSES = new Set(['shop', 'grocery', 'clothing_store', 'alcohol_shop', 'bakery', 'butcher', 'jewelry', 'furniture',
  'florist', 'hardware', 'mobile_phone', 'electronics', 'books', 'gift', 'toys', 'sports', 'pet', 'optician',
  'stationery', 'beer', 'car', 'hairdresser', 'cosmetics', 'laundry', 'music', 'art', 'shoes', 'department_store']);
// Мелочь, которая в анализе только мешает.
const NOISE = new Set(['parking', 'gate', 'lift_gate', 'playground', 'shelter', 'waste_basket', 'toilets', 'bench',
  'bicycle_parking', 'atm', 'drinking_water', 'vending_machine', 'recycling', 'artwork', 'pitch', 'entrance',
  'telephone', 'post_box', 'parking_entrance', 'motorcycle_parking', 'charging_station', 'information']);

/** Объект тайла → элемент «как от Overpass» (теги восстановлены по class/subclass). */
export function poiToElement(p) {
  const { props } = p;
  const sub = String(props.subclass || '');
  const cls = String(props.class || '');
  if (NOISE.has(sub) || NOISE.has(cls)) return null;
  const tags = {};
  const name = props['name:ru'] || props.name || '';
  if (name) tags.name = name;
  if (props['name:ru']) tags['name:ru'] = props['name:ru'];

  if (sub === 'bus_stop') tags.highway = 'bus_stop';
  else if (sub === 'tram_stop') tags.railway = 'tram_stop';
  else if (cls === 'railway' || sub === 'station' || sub === 'subway' || sub === 'halt') {
    tags.railway = 'station';
    if (sub === 'subway') tags.station = 'subway';
  } else if (sub === 'mall') tags.shop = 'mall';
  else if (AMENITY.has(sub)) tags.amenity = sub;
  else if (LEISURE.has(sub)) tags.leisure = sub;
  else if (TOURISM.has(sub)) tags.tourism = sub;
  else if (sub === 'government' || cls === 'office') tags.office = sub || 'yes';
  else if (SHOP_CLASSES.has(cls) || cls === 'shop') tags.shop = sub || 'yes';
  else if (sub === 'construction') tags.landuse = 'construction';
  else return null;

  return {
    type: 'tile',
    id: `${p.lat.toFixed(6)},${p.lng.toFixed(6)},${sub}`,
    lat: p.lat,
    lon: p.lng,
    tags,
  };
}

/** Точки притяжения — те же, что в CONTEXT_GROUPS.anchors для Overpass. */
export function isAnchor(t) {
  return t.shop === 'mall' || t.amenity === 'marketplace' || t.amenity === 'university'
    || (t.leisure === 'park' && Boolean(t.name)) || t.tourism === 'museum' || t.tourism === 'attraction';
}

/** Места в зоне по тайлам карты. Возвращает тот же формат, что loadZonePlaces. */
export async function loadZonePlacesFromTiles({ lat, lng, radiusM, categoryId, city, boundary, signal }) {
  const tiles = tilesForRadius(lng, lat, radiusM, POI_ZOOM);
  if (tiles.length > 36) throw new Error('Слишком большая зона для тайлов карты');
  const layers = await Promise.all(tiles.map(([z, x, y]) => loadTile(z, x, y, { signal, layers: ['poi'] })
    .then((L) => poiFeatures(L, z, x, y))));
  // Как в запросе к Overpass: конкуренты, транспорт и только «настоящие» точки притяжения.
  const elements = layers.flat().map(poiToElement).filter(Boolean)
    .filter((el) => classify(el, categoryId) !== 'anchors' || isAnchor(el.tags));
  const res = filterZoneElements(elements, { lat, lng, radiusM, categoryId, city, boundary });
  res.places.forEach((pl) => {
    pl.fromTiles = true;
    pl.osmType = null;
    pl.osmId = null;
    pl.lastEdit = '';
    pl.version = null;
    pl.source = 'Карта OpenFreeMap (данные OpenStreetMap)';
    pl.sourceUrl = `https://www.openstreetmap.org/?mlat=${pl.lat.toFixed(6)}&mlon=${pl.lon.toFixed(6)}#map=19/${pl.lat.toFixed(6)}/${pl.lon.toFixed(6)}`;
  });
  return res;
}

// ── Где нельзя открыть бизнес ────────────────────────────────────────────────
/** Объекты (subclass), в здании которых бизнес открыть нельзя. */
export const BLOCKED_POI = {
  courthouse: 'здание суда',
  police: 'полиция',
  prison: 'исправительное учреждение',
  townhall: 'акимат или другой госорган',
  fire_station: 'пожарная часть',
  embassy: 'посольство',
  diplomatic: 'дипломатическое представительство',
  ranger_station: 'служебный объект',
  military: 'военный объект',
  grave_yard: 'кладбище',
};
/** Классы-культовые здания: subclass там — религия (muslim, christian…). */
const WORSHIP_CLASSES = new Set(['place_of_worship']);
/** Объекты, рядом с которыми стоит предупредить, но не запрещать. */
export const WARN_POI = {
  government: 'возможно, госучреждение (в OpenStreetMap так иногда отмечены и частные компании)',
};
/** Участки (слой landuse), на территории которых бизнес открыть нельзя. */
export const BLOCKED_LANDUSE = {
  military: 'военная территория',
  cemetery: 'кладбище',
  school: 'территория школы',
  kindergarten: 'территория детского сада',
  hospital: 'территория больницы',
  prison: 'территория исправительного учреждения',
};
export const WARN_LANDUSE = {
  college: 'территория колледжа: аренда возможна только по договору с учебным заведением',
  university: 'территория университета: аренда возможна только по договору с учебным заведением',
  railway: 'железнодорожная территория',
};
const BLOCKED_WATER = new Set(['lake', 'pond', 'river', 'reservoir', 'ocean', 'basin', 'dock', 'canal', 'stream']);
const NEAR_POI_M = 25;

function metersBetween(a, b) {
  const R = 6371000;
  const dLat = ((b[1] - a[1]) * Math.PI) / 180;
  const dLng = ((b[0] - a[0]) * Math.PI) / 180;
  const x = dLng * Math.cos((((a[1] + b[1]) / 2) * Math.PI) / 180);
  return Math.sqrt(x * x + dLat * dLat) * R;
}

function poiRule(props) {
  const sub = String(props.subclass || '');
  const cls = String(props.class || '');
  if (WORSHIP_CLASSES.has(cls) || sub === 'place_of_worship') return { level: 'block', label: 'культовое здание' };
  if (BLOCKED_POI[sub]) return { level: 'block', label: BLOCKED_POI[sub] };
  if (cls === 'military') return { level: 'block', label: 'военный объект' };
  if (WARN_POI[sub]) return { level: 'warn', label: WARN_POI[sub] };
  return null;
}

/**
 * Проверяет точку. Возвращает { level: 'block' | 'warn' | 'ok', reasons: [{ label, name }] }.
 * Здание определяется по контуру из слоя building: если внутри того же контура (или в 25 м от точки)
 * стоит суд, полиция и т. п. — бизнес здесь открыть нельзя.
 */
export function evaluateRestrictions(layers, z, x, y, lng, lat) {
  const [fx, fy] = lngLatToTile(lng, lat, z);
  const u = fx - x;
  const v = fy - y;
  const reasons = [];
  const add = (level, label, name = '') => {
    if (!reasons.some((r) => r.label === label && r.name === name)) reasons.push({ level, label, name });
  };

  // Конкретное здание под точкой (отдельный контур, а не склеенный признак).
  const building = polygonAt(layers.building, u, v);
  const pois = poiFeatures(layers, z, x, y);
  for (const p of pois) {
    const rule = poiRule(p.props);
    if (!rule) continue;
    const name = p.props['name:ru'] || p.props.name || '';
    const [pu, pv] = lngLatToTile(p.lng, p.lat, z);
    const inSameBuilding = Boolean(building)
      && polygonContains(building.rings, (pu - x) * building.extent, (pv - y) * building.extent);
    const near = metersBetween([lng, lat], [p.lng, p.lat]) <= NEAR_POI_M;
    if (inSameBuilding || near) add(rule.level, rule.label, name);
  }

  for (const f of layers.landuse?.features || []) {
    const cls = String(f.props.class || '');
    if (!BLOCKED_LANDUSE[cls] && !WARN_LANDUSE[cls]) continue;
    if (!featureContains(f, layers.landuse.extent, u, v)) continue;
    if (BLOCKED_LANDUSE[cls]) add('block', BLOCKED_LANDUSE[cls], f.props.name || '');
    else add('warn', WARN_LANDUSE[cls], f.props.name || '');
  }

  for (const f of layers.water?.features || []) {
    if (!BLOCKED_WATER.has(String(f.props.class || ''))) continue;
    if (featureContains(f, layers.water.extent, u, v)) add('block', 'водоём', f.props.name || '');
  }

  const level = reasons.some((r) => r.level === 'block') ? 'block' : (reasons.length ? 'warn' : 'ok');
  return { level, reasons: reasons.sort((a, b) => (a.level === b.level ? 0 : a.level === 'block' ? -1 : 1)) };
}

/** Загружает тайл под точкой и проверяет ограничения. */
export async function checkRestrictions(lng, lat, { signal } = {}) {
  const [fx, fy] = lngLatToTile(lng, lat, POI_ZOOM);
  const x = Math.floor(fx);
  const y = Math.floor(fy);
  const layers = await loadTile(POI_ZOOM, x, y, { signal, layers: ['poi', 'building', 'landuse', 'water'] });
  return evaluateRestrictions(layers, POI_ZOOM, x, y, lng, lat);
}

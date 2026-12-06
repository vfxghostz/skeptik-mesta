/**
 * places.js — загрузка реальных мест из OpenStreetMap и приведение их к модели «место».
 */

import { BUSINESS_CATEGORIES, CONTEXT_GROUPS } from './config.js';
import { overpass, pointInBoundary, haversine, cacheGet, cacheSet } from './geo.js';

const ZONE_TTL = 1000 * 60 * 30; // 30 минут

/** Человекочитаемые названия типов OSM (частые случаи). */
const TYPE_LABELS = {
  'amenity=cafe': 'Кафе', 'amenity=restaurant': 'Ресторан', 'amenity=fast_food': 'Фастфуд',
  'amenity=bar': 'Бар', 'amenity=pub': 'Паб', 'amenity=pharmacy': 'Аптека',
  'amenity=clinic': 'Клиника', 'amenity=doctors': 'Врачебный кабинет', 'amenity=dentist': 'Стоматология',
  'amenity=hospital': 'Больница', 'amenity=school': 'Школа', 'amenity=college': 'Колледж',
  'amenity=university': 'Университет', 'amenity=kindergarten': 'Детский сад',
  'amenity=language_school': 'Языковая школа', 'amenity=driving_school': 'Автошкола',
  'amenity=training': 'Учебный центр', 'amenity=marketplace': 'Рынок', 'amenity=car_wash': 'Автомойка',
  'amenity=coworking_space': 'Коворкинг', 'office=coworking': 'Коворкинг',
  'shop=mall': 'Торговый центр', 'shop=supermarket': 'Супермаркет', 'shop=convenience': 'Продукты',
  'shop=clothes': 'Одежда', 'shop=beauty': 'Салон красоты', 'shop=hairdresser': 'Парикмахерская',
  'shop=cosmetics': 'Косметика', 'shop=car_repair': 'Автосервис', 'shop=tyres': 'Шиномонтаж',
  'shop=mobile_phone': 'Мобильные телефоны', 'shop=computer': 'Компьютеры', 'shop=laundry': 'Прачечная',
  'shop=dry_cleaning': 'Химчистка', 'shop=bakery': 'Пекарня', 'shop=florist': 'Цветы',
  'leisure=park': 'Парк', 'leisure=fitness_centre': 'Фитнес-клуб', 'leisure=sports_centre': 'Спортивный центр',
  'tourism=hotel': 'Гостиница', 'tourism=hostel': 'Хостел', 'tourism=guest_house': 'Гостевой дом',
  'tourism=apartment': 'Апартаменты', 'tourism=motel': 'Мотель', 'tourism=museum': 'Музей',
  'tourism=attraction': 'Достопримечательность',
  'highway=bus_stop': 'Остановка', 'railway=station': 'Станция', 'railway=tram_stop': 'Остановка трамвая / LRT',
  'public_transport=station': 'Транспортный узел',
  'landuse=construction': 'Стройплощадка', 'building=construction': 'Строящееся здание',
  'highway=construction': 'Строящаяся / ремонтируемая дорога', 'railway=construction': 'Строящаяся линия',
};

export function typeLabel(tags = {}) {
  const keys = ['amenity', 'shop', 'leisure', 'tourism', 'office', 'healthcare', 'craft', 'railway', 'highway', 'public_transport', 'landuse', 'building'];
  for (const k of keys) {
    if (!tags[k]) continue;
    if (k === 'railway' && tags.railway === 'station' && tags.station === 'subway') return 'Станция метро';
    if (k === 'railway' && tags.railway === 'station' && tags.station === 'light_rail') return 'Станция LRT';
    const label = TYPE_LABELS[`${k}=${tags[k]}`];
    if (label) return label;
    if (k === 'shop') return 'Магазин';
    if (k === 'craft') return 'Мастерская';
    if (k === 'healthcare') return 'Медицина';
  }
  return 'Объект';
}

export function formatAddress(tags = {}) {
  const street = tags['addr:street'];
  const house = tags['addr:housenumber'];
  if (street && house) return `${street}, ${house}`;
  if (street) return street;
  if (tags['addr:full']) return tags['addr:full'];
  return '';
}

/** Преобразует элемент Overpass в модель места. */
export function toPlace(el, groupId, cityId) {
  const tags = el.tags || {};
  const lat = el.lat ?? el.center?.lat;
  const lon = el.lon ?? el.center?.lon;
  if (lat == null || lon == null) return null;
  const name = tags['name:ru'] || tags.name || tags.brand || '';
  return {
    id: `${el.type}/${el.id}`,
    osmType: el.type,
    osmId: el.id,
    name,
    displayName: name || typeLabel(tags),
    unnamed: !name,
    type: typeLabel(tags),
    group: groupId,
    lat,
    lon,
    cityId,
    address: formatAddress(tags),
    description: tags.description || tags['description:ru'] || '',
    website: tags.website || tags['contact:website'] || '',
    phone: tags.phone || tags['contact:phone'] || '',
    openingHours: tags.opening_hours || '',
    wikidata: tags.wikidata || '',
    brand: tags.brand || '',
    startDate: tags.start_date || tags.opening_date || '',
    lastEdit: el.timestamp || '',
    version: el.version || null,
    source: 'OpenStreetMap',
    sourceUrl: `https://www.openstreetmap.org/${el.type}/${el.id}`,
  };
}

/** Собирает Overpass-запрос для зоны вокруг точки, строго внутри города. */
export function buildZoneQuery({ lat, lng, radiusM, categoryId }) {
  const around = `(around:${Math.round(radiusM)},${lat.toFixed(6)},${lng.toFixed(6)})`;
  // Фильтр по границе города делается в браузере (pointInBoundary), а не на сервере:
  // area-фильтр Overpass на перегруженных публичных серверах не укладывается в таймаут.
  const parts = [];
  const cat = BUSINESS_CATEGORIES[categoryId];
  if (cat) {
    cat.selectors.forEach((s) => parts.push(`nwr${s}${around};`));
  }
  Object.values(CONTEXT_GROUPS).forEach((g) => {
    g.selectors.forEach((s) => parts.push(`${s}${around};`));
  });
  return `[out:json][timeout:25];
(
${parts.join('\n')}
);
out center meta 900;`;
}

/** Определяет, к какой группе относится элемент. */
export function classify(el, categoryId) {
  const t = el.tags || {};
  if (t.landuse === 'construction' || t.building === 'construction' || t.highway === 'construction' || t.railway === 'construction') {
    return 'construction';
  }
  if (t.highway === 'bus_stop' || t.railway === 'station' || t.railway === 'tram_stop' || t.public_transport === 'station') {
    return 'transport';
  }
  const cat = BUSINESS_CATEGORIES[categoryId];
  if (cat && matchesCategory(t, categoryId)) return 'competitors';
  return 'anchors';
}

function matchesCategory(t, categoryId) {
  switch (categoryId) {
    case 'cafe': return /^(cafe|restaurant|fast_food|bar|pub)$/.test(t.amenity || '');
    case 'retail': return Boolean(t.shop) && !/^(mall|vacant)$/.test(t.shop);
    case 'pharmacy': return t.amenity === 'pharmacy';
    case 'clinic': return /^(clinic|doctors|dentist|hospital)$/.test(t.amenity || '') || Boolean(t.healthcare);
    case 'gym': return /^(fitness_centre|sports_centre)$/.test(t.leisure || '');
    case 'salon': return /^(beauty|hairdresser|cosmetics)$/.test(t.shop || '');
    case 'edu': return /^(school|college|university|kindergarten|language_school|driving_school|training)$/.test(t.amenity || '');
    case 'service': return /^(car_repair|tyres|laundry|dry_cleaning|mobile_phone|computer)$/.test(t.shop || '') || Boolean(t.craft) || t.amenity === 'car_wash';
    case 'cowork': return t.amenity === 'coworking_space' || t.office === 'coworking';
    case 'hotel': return /^(hotel|hostel|guest_house|apartment|motel)$/.test(t.tourism || '');
    default: return false;
  }
}

/**
 * Загружает места в зоне. Двойная гарантия географической точности:
 * 1) Overpass ищет только в радиусе зоны (быстрый запрос без area-фильтра);
 * 2) клиент повторно проверяет точку-в-полигоне и расстояние до центра зоны.
 */
export async function loadZonePlaces({ lat, lng, radiusM, categoryId, city, boundary, signal }) {
  const cacheKey = `zone:${city.id}:${categoryId}:${lat.toFixed(4)}:${lng.toFixed(4)}:${radiusM}`;
  let json = cacheGet(cacheKey, ZONE_TTL);
  if (!json) {
    const query = buildZoneQuery({ lat, lng, radiusM, categoryId });
    json = await overpass(query, { signal, timeoutMs: 30000 });
    cacheSet(cacheKey, { elements: json.elements || [] });
  }
  return filterZoneElements(json.elements || [], { lat, lng, radiusM, categoryId, city, boundary });
}

export function filterZoneElements(elements, { lat, lng, radiusM, categoryId, city, boundary }) {
  const seen = new Set();
  const places = [];
  let outside = 0;
  for (const el of elements) {
    const group = classify(el, categoryId);
    const place = toPlace(el, group, city.id);
    if (!place || seen.has(place.id)) continue;
    seen.add(place.id);
    if (!pointInBoundary(place.lon, place.lat, boundary)) { outside++; continue; }
    place.distance = haversine(lat, lng, place.lat, place.lon);
    if (place.distance > radiusM * 1.02) continue;
    places.push(place);
  }
  places.sort((a, b) => a.distance - b.distance);
  return { places, outsideCity: outside };
}

/**
 * Убирает дубли: в OSM один объект часто отмечен дважды — точкой и контуром здания
 * («Музыкальный фонтан» как node и как way), а остановка — по разу на каждой стороне улицы.
 * Одинаковое название в одной группе ближе maxM метров друг к другу считаем одним объектом
 * и оставляем ближайший к точке анализа. Одноимённые филиалы сети дальше maxM не трогаем.
 * Пары остановок по разные стороны улицы бывают разнесены на 200–300 м, поэтому для транспорта порог больше.
 */
export function dedupePlaces(places, maxM = 150, transportM = 350) {
  const kept = [];
  const byKey = new Map();
  const sorted = [...places].sort((a, b) => (a.distance ?? 0) - (b.distance ?? 0));
  for (const p of sorted) {
    if (p.unnamed) { kept.push(p); continue; }
    const key = `${p.group}|${p.displayName.toLowerCase().replace(/\s+/g, ' ').trim()}`;
    const twins = byKey.get(key) || [];
    const limit = p.group === 'transport' ? transportM : maxM;
    if (twins.some((t) => haversine(t.lat, t.lon, p.lat, p.lon) <= limit)) continue;
    twins.push(p);
    byKey.set(key, twins);
    kept.push(p);
  }
  return kept;
}

/** Ищет места определённой категории в видимой области карты (внутри города). */
export async function searchCategoryInView({ categoryId, bounds, city, boundary, signal }) {
  const cat = BUSINESS_CATEGORIES[categoryId];
  if (!cat) return [];
  const [w, s, e, n] = bounds;
  const bbox = `(${s.toFixed(5)},${w.toFixed(5)},${n.toFixed(5)},${e.toFixed(5)})`;
  const q = `[out:json][timeout:25];
(
${cat.selectors.map((sel) => `nwr${sel}[name]${bbox};`).join('\n')}
);
out center meta 120;`;
  const json = await overpass(q, { signal });
  return (json.elements || [])
    .map((el) => toPlace(el, 'competitors', city.id))
    .filter((p) => p && pointInBoundary(p.lon, p.lat, boundary));
}

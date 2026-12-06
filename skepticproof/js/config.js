/**
 * config.js — конфигурация городов, категорий и внешних сервисов.
 *
 * Здесь НЕТ данных об объектах. Все места загружаются в реальном времени
 * из OpenStreetMap (Overpass API) и фильтруются по административной границе
 * выбранного города. Это и есть исправление ошибки прошлой версии, где
 * «объекты инфраструктуры» были вписаны вручную с выдуманными координатами.
 */

/** URL backend-а для AI-проверки (Cloudflare Worker). Пустая строка = AI выключен. */
export const DEFAULT_API_BASE = '/api/proof';

export const OVERPASS_ENDPOINTS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.private.coffee/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
  'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
];
export const PHOTON_URL = 'https://photon.komoot.io/api/';
export const NOMINATIM_URL = 'https://nominatim.openstreetmap.org';

/**
 * Города. `probe` — точка внутри города (координаты узла place=city в OSM),
 * по которой Overpass находит административную границу (is_in).
 * Алматы и Астана — города республиканского значения (admin_level=4),
 * Актобе — городская администрация «Ақтөбе Қ.Ә.» (admin_level=6).
 * `fallbackBbox` используется, только если граница не загрузилась.
 */
export const CITIES = {
  almaty: {
    id: 'almaty',
    name: 'Алматы',
    nameEn: 'Almaty',
    probe: [76.9126, 43.2380],
    center: [76.9126, 43.2380],
    zoom: 12,
    adminLevel: '4',
    nameRe: /алматы|almaty/i,
    fallbackBbox: [76.74, 43.13, 77.10, 43.40],
    slug2gis: 'almaty',
  },
  astana: {
    id: 'astana',
    name: 'Астана',
    nameEn: 'Astana',
    probe: [71.4460, 51.1694],
    center: [71.4460, 51.1694],
    zoom: 12,
    adminLevel: '4',
    nameRe: /астана|astana/i,
    fallbackBbox: [71.20, 51.00, 71.70, 51.30],
    slug2gis: 'astana',
  },
  aktobe: {
    id: 'aktobe',
    name: 'Актобе',
    nameEn: 'Aktobe',
    probe: [57.2299, 50.2836],
    center: [57.1900, 50.2900],
    zoom: 12.3,
    adminLevel: '6',
    nameRe: /ақтөбе|актобе|aqt[öo]be|aktobe/i,
    fallbackBbox: [57.00, 50.18, 57.40, 50.40],
    slug2gis: 'aktobe',
  },
};

/**
 * Категории бизнеса → теги OSM для поиска конкурентов.
 * Каждый селектор — фрагмент Overpass QL после `nwr`.
 */
export const BUSINESS_CATEGORIES = {
  cafe: {
    label: 'Кафе, ресторан, кофейня',
    nouns: ['заведение общепита', 'заведения общепита', 'заведений общепита'],
    selectors: ['[amenity~"^(cafe|restaurant|fast_food|bar|pub)$"]'],
    keywords: ['кафе', 'кофейня', 'ресторан', 'бар', 'фастфуд', 'кофе', 'еда'],
  },
  retail: {
    label: 'Магазин',
    nouns: ['магазин', 'магазина', 'магазинов'],
    selectors: ['[shop][shop!~"^(mall|vacant)$"]'],
    keywords: ['магазин', 'супермаркет', 'продукты'],
  },
  pharmacy: {
    label: 'Аптека',
    nouns: ['аптека', 'аптеки', 'аптек'],
    selectors: ['[amenity=pharmacy]'],
    keywords: ['аптека'],
  },
  clinic: {
    label: 'Клиника, медцентр',
    nouns: ['клиника', 'клиники', 'клиник'],
    selectors: ['[amenity~"^(clinic|doctors|dentist|hospital)$"]', '[healthcare]'],
    keywords: ['клиника', 'больница', 'поликлиника', 'стоматология', 'медцентр'],
  },
  gym: {
    label: 'Фитнес, спорт',
    nouns: ['спортзал', 'спортзала', 'спортзалов'],
    selectors: ['[leisure~"^(fitness_centre|sports_centre)$"]'],
    keywords: ['фитнес', 'спортзал', 'тренажёрный', 'тренажерный'],
  },
  salon: {
    label: 'Салон красоты, барбершоп',
    nouns: ['салон', 'салона', 'салонов'],
    selectors: ['[shop~"^(beauty|hairdresser|cosmetics)$"]'],
    keywords: ['салон', 'барбершоп', 'парикмахерская'],
  },
  edu: {
    label: 'Образование, курсы',
    nouns: ['учебное заведение', 'учебных заведения', 'учебных заведений'],
    selectors: ['[amenity~"^(school|college|university|kindergarten|language_school|driving_school|training)$"]'],
    keywords: ['школа', 'курсы', 'университет', 'колледж', 'детский сад'],
  },
  service: {
    label: 'Сервис и услуги',
    nouns: ['сервис', 'сервиса', 'сервисов'],
    selectors: ['[shop~"^(car_repair|tyres|laundry|dry_cleaning|mobile_phone|computer)$"]', '[craft]', '[amenity=car_wash]'],
    keywords: ['автосервис', 'шиномонтаж', 'автомойка', 'ремонт', 'химчистка'],
  },
  cowork: {
    label: 'Коворкинг, офис',
    nouns: ['коворкинг', 'коворкинга', 'коворкингов'],
    selectors: ['[amenity=coworking_space]', '[office=coworking]'],
    keywords: ['коворкинг'],
  },
  hotel: {
    label: 'Гостиница, хостел',
    nouns: ['гостиница', 'гостиницы', 'гостиниц'],
    selectors: ['[tourism~"^(hotel|hostel|guest_house|apartment|motel)$"]'],
    keywords: ['гостиница', 'отель', 'хостел'],
  },
};

/** Слои окружения, общие для любой категории. */
export const CONTEXT_GROUPS = {
  transport: {
    label: 'Транспорт',
    color: '#1f6f8b',
    selectors: [
      'node[highway=bus_stop]',
      'nwr[railway=station]',
      'node[railway=tram_stop]',
      'node[public_transport=station]',
    ],
  },
  anchors: {
    label: 'Точки притяжения',
    color: '#7a4bc4',
    selectors: [
      'nwr[shop=mall]',
      'nwr[amenity=marketplace]',
      'nwr[amenity=university]',
      'nwr[leisure=park][name]',
      'nwr[tourism~"^(museum|attraction)$"]',
    ],
  },
  construction: {
    label: 'Стройки и ремонт',
    color: '#c2571a',
    selectors: [
      'nwr[landuse=construction]',
      'nwr[building=construction]',
      'way[highway=construction]',
      'way[railway=construction]',
    ],
  },
};

export const COMPETITOR_COLOR = '#c0392b';

/** Карта. OpenFreeMap — бесплатные векторные тайлы из данных OSM, без ключа. */
export const BASEMAPS = {
  light: {
    label: 'Светлая',
    style: 'https://tiles.openfreemap.org/styles/positron',
  },
  detailed: {
    label: 'Подробная',
    style: 'https://tiles.openfreemap.org/styles/liberty',
  },
  satellite: {
    label: 'Спутник',
    style: {
      version: 8,
      glyphs: 'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf',
      sources: {
        esri: {
          type: 'raster',
          tiles: ['https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}'],
          tileSize: 256,
          maxzoom: 19,
          attribution: 'Снимки © Esri, Maxar, Earthstar Geographics',
        },
      },
      layers: [{ id: 'esri', type: 'raster', source: 'esri' }],
    },
  },
};

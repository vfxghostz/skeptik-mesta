import { haversine } from './geo.js';

// A null coordinate denotes city context and never establishes proximity.
// A plan year is the published horizon for the event described in its summary.
export const futureEvents = [
  {
    id: 'almaty-closure',
    cityId: 'almaty',
    title: 'Ограничение движения на проспекте Алатау',
    year: 2026,
    status: 'official',
    coordinates: [76.793367, 43.204596],
    sourceUrl: 'https://www.gov.kz/org/almaty/press/news/details/1327763?lang=ru',
    summary: 'Акимат объявил объезд с 13 ноября на время строительства станции. Маркер стоит у южной границы участка. В объявлении отсутствует дата снятия ограничения.',
  },
  {
    id: 'almaty-metro',
    cityId: 'almaty',
    title: 'Третья очередь метро от Калкамана до рынка «Барлык»',
    year: 2029,
    status: 'plan',
    coordinates: [76.793367, 43.204596],
    sourceUrl: 'https://www.gov.kz/api/v1/public/assets/2026/3/20/b4d7517cc6f2974e6df5d0fcd93cec3b_original.4298944.pdf#page=50',
    locationSourceUrl: 'https://www.gov.kz/org/almaty/press/news/details/1327763?lang=ru',
    summary: 'В транспортном ТЭО указан период работ 2026–2029. Маркер обозначает ориентир первой станции на проспекте Алатау. Дату открытия и конкретные входы нужно уточнить.',
  },
  {
    id: 'astana-lrt-open',
    cityId: 'astana',
    title: 'Первая линия ЛРТ работает',
    year: 2026,
    status: 'official',
    coordinates: [71.402775, 51.088722],
    sourceUrl: 'https://www.gov.kz/org/astana/press/news/details/1299651?lang=ru',
    summary: 'Акимат подтвердил пассажирские поездки в 2026 году. Маркер обозначает станцию «Университет». Поток у выбранной двери требует отдельных замеров.',
  },
  {
    id: 'astana-lrt-plan',
    cityId: 'astana',
    title: 'Продление ЛРТ в сторону Косшы',
    year: 2027,
    status: 'plan',
    coordinates: null,
    sourceUrl: 'https://www.gov.kz/org/astana/press/news/details/1328835?lang=ru',
    summary: 'В ноябре 2026 года акимат назвал конец 2027 года целевым сроком запуска. Событие относится к городской сети, связь с выбранной точкой требует проверки.',
  },
  {
    id: 'astana-new-streets',
    cityId: 'astana',
    title: 'Пять улиц у шоссе Каркаралы',
    year: 2029,
    status: 'plan',
    coordinates: [71.397636, 51.061847],
    sourceUrl: 'https://hearings.ndbecology.gov.kz/Public/PubHearings/PublicHearingDetail?hearingId=37794',
    summary: 'В объявлении о слушаниях указан период строительства с апреля 2027 по март 2029. Маркер показывает опубликованный ориентир проекта.',
  },
  {
    id: 'aktobe-school',
    cityId: 'aktobe',
    title: 'Школа №81 открылась в Алтын Орде',
    year: 2026,
    status: 'official',
    coordinates: [57.142532, 50.26302],
    sourceUrl: 'https://www.gov.kz/org/aktobe-bilim/press/news/details/1285543?lang=ru',
    summary: 'Управление образования сообщило об открытии школы в сентябре 2026 года. Маршруты от школы до выбранной точки нужно проверить на месте.',
  },
  {
    id: 'aktobe-saya',
    cityId: 'aktobe',
    title: 'ТРЦ Saya Park в Алтын Орде',
    year: 2028,
    status: 'plan',
    coordinates: [57.144078, 50.276363],
    sourceUrl: 'https://www.gov.kz/org/aktobe/press/news/details/1247391?lang=ru',
    locationSourceUrl: 'https://www.qazprojects.com/ru/investmentprojects/saya-park-shopping-and-entertainment-center',
    summary: 'В публикации акимата 2028 год назван плановым сроком завершения строительства. Маркер показывает ориентировочную площадку. Фактическая дата открытия требует подтверждения.',
  },
  {
    id: 'aktobe-road-plan',
    cityId: 'aktobe',
    title: 'Объездная дорога в Алтын Орде',
    year: null,
    status: 'plan',
    coordinates: null,
    sourceUrl: 'https://www.gov.kz/org/aktobe-sayasat/press/news/details/788784?lang=ru',
    summary: 'В публикации названа четырёхполосная дорога от проспекта Санкибай батыра до Южного обхода. Актуальный срок и подробная геометрия требуют уточнения.',
  },
];

export function eventsForPoint(cityId, point, radiusM, throughYear) {
  if (!Number.isFinite(point?.lng) || !Number.isFinite(point?.lat)
    || Math.abs(point.lng) > 180 || Math.abs(point.lat) > 90
    || !Number.isFinite(radiusM) || radiusM < 0) return [];
  return futureEvents
    .filter(event => event.cityId === cityId && (throughYear === undefined || event.year === null || event.year <= throughYear))
    .map(event => ({
      ...event,
      distanceM: event.coordinates === null ? null : haversine(point.lat, point.lng, event.coordinates[1], event.coordinates[0]),
    }))
    .filter(event => event.distanceM === null || event.distanceM <= radiusM)
    .sort((first, second) => (first.year ?? Infinity) - (second.year ?? Infinity));
}

import { scenarioCase } from './case.js';
import type { PlannerEvent, PlannerMapData, PlannerSource, PlannerZoneId } from './planner-config.js';

const mapFiles: Record<PlannerZoneId, () => Promise<{ default: unknown }>> = {
  alatau: () => import('./maps/alatau.js'),
  expo: () => import('./maps/expo.js'),
  batys: () => import('./maps/batys.js'),
};

export async function getPlannerMap(zoneId: PlannerZoneId): Promise<PlannerMapData> {
  return (await mapFiles[zoneId]()).default as PlannerMapData;
}

type ZoneEvidence = { sources: PlannerSource[]; events: PlannerEvent[] };

export const plannerEvidence: Record<PlannerZoneId, ZoneEvidence> = {
  alatau: {
    sources: [
      { id: 'almaty-closure', title: scenarioCase.source.title, url: scenarioCase.source.url, date: scenarioCase.source.publishedAt },
      { id: 'almaty-plan', title: 'Алматы · транспортный план 2025–2030, таблица 2.7', url: 'https://www.gov.kz/api/v1/public/assets/2026/3/20/b4d7517cc6f2974e6df5d0fcd93cec3b_original.4298944.pdf#page=54' },
    ],
    events: [
      {
        id: 'almaty-closure', title: 'Ограничение движения на проспекте Алатау',
        detail: 'Акимат объявил ограничение с 13 ноября 2026 на время строительства станции. Дата снятия ограничения в объявлении отсутствует.',
        year: 2026, status: 'official', sourceId: 'almaty-closure', geometry: scenarioCase.restrictedRoad,
      },
      {
        id: 'almaty-metro', title: 'Метро на проспекте Алатау',
        detail: 'Для третьей очереди от Калкамана до рынка «Барлык» указан период работ 2026–2029. На срезе 2030 показан плановый объект. Пассажиропоток и дата открытия станции требуют отдельного подтверждения.',
        year: 2030, status: 'plan', sourceId: 'almaty-plan',
        geometry: { type: 'Point', coordinates: scenarioCase.restrictedRoad.coordinates[0] },
      },
    ],
  },
  expo: {
    sources: [
      { id: 'astana-lrt-open', title: 'Акимат Астаны · поездки на Tarlan Astana и данные по станциям', url: 'https://www.gov.kz/org/astana/press/news/details/1299651?lang=ru' },
      { id: 'astana-plan', title: 'Акимат Астаны · план запуска ЛРТ в сторону Косшы', url: 'https://www.gov.kz/org/astana/press/news/details/1328835?lang=ru', date: '2026-11-12' },
      { id: 'astana-stations', title: 'Акимат Астаны · три станции в сторону Косшы', url: 'https://www.gov.kz/org/astana/press/news/details/1313628?lang=ru' },
      { id: 'astana-current-count', title: 'Маслихат Астаны · 18 станций первой линии', url: 'https://www.gov.kz/org/astana-maslihat/press/news/details/1259294?lang=ru', date: '2026-07-17' },
      { id: 'astana-new-streets', title: 'Проект улиц у шоссе Каркаралы', url: 'https://hearings.ndbecology.gov.kz/Public/PubHearings/PublicHearingDetail?hearingId=37794' },
    ],
    events: [
      {
        id: 'astana-lrt-open', title: 'Первая линия ЛРТ работает',
        detail: 'Акимат подтвердил пассажирские поездки в 2026 году. Метка показывает станцию «Университет» по карте. Поток у выбранного помещения требует отдельных наблюдений.',
        year: 2026, status: 'official', sourceId: 'astana-lrt-open',
        geometry: { type: 'Point', coordinates: [71.402775, 51.088722] },
      },
      {
        id: 'astana-lrt-plan', title: 'Вторая очередь ЛРТ в сторону Косшы',
        detail: 'Акимат указал запуск в 2027 году и три станции на направлении Косшы.',
        year: 2027, status: 'plan', sourceId: 'astana-plan',
      },
      {
        id: 'astana-new-streets', title: 'Пять улиц для перспективной застройки',
        detail: 'Рабочий проект дорог у шоссе Каркаралы ориентируется на 2027–2029 годы. Метка взята из объявления о слушаниях.',
        year: 2029, status: 'plan', sourceId: 'astana-new-streets',
        geometry: { type: 'Point', coordinates: [71.397636, 51.061847] },
      },
    ],
  },
  batys: {
    sources: [
      { id: 'aktobe-school', title: 'Управление образования · открытие школы №81 в Алтын Орде', url: 'https://www.gov.kz/org/aktobe-bilim/press/news/details/1285543?lang=ru', date: '2026-09-04' },
      { id: 'aktobe-road-plan', title: 'Служба центральных коммуникаций · дорожные проекты Актюбинской области', url: 'https://www.gov.kz/org/aktobe-sayasat/press/news/details/788784?lang=ru' },
      { id: 'aktobe-saya', title: 'Акимат области · строительство Saya Park', url: 'https://www.gov.kz/memleket/entities/aktobe/press/news/details/1247391?lang=ru' },
      { id: 'aktobe-saya-site', title: 'QazProjects · ориентировочная площадка Saya Park', url: 'https://www.qazprojects.com/ru/investmentprojects/saya-park-shopping-and-entertainment-center' },
      { id: 'aktobe-housing', title: 'Акимат области · ввод ЖК Exclusive в Алтын Орде', url: 'https://www.gov.kz/org/aktobe-digital/press/news/details/1126907?lang=ru', date: '2025-12-17' },
    ],
    events: [
      {
        id: 'aktobe-school', title: 'Школа №81 открылась в Алтын Орде',
        detail: 'Управление образования сообщило об открытии школы 1 сентября 2026 года. Фактические пешие пути от школы до вашей точки нужно проверить.',
        year: 2026, status: 'official', sourceId: 'aktobe-school',
        geometry: { type: 'Point', coordinates: [57.142532, 50.26302] },
      },
      {
        id: 'aktobe-road-plan', title: 'Объявлен проект объездной дороги',
        detail: 'В публикации названа четырёхполосная дорога в Алтын Орде. Точная геометрия и актуальный срок нуждаются в уточнении.',
        year: null, status: 'plan', sourceId: 'aktobe-road-plan',
      },
      {
        id: 'aktobe-saya', title: 'ТРЦ Saya Park',
        detail: 'Акимат описывает 60 000 м² с ресторанами и торговыми галереями. 2028 год — заявленный срок завершения строительства. Метка площадки ориентировочная.',
        year: 2028, status: 'plan', sourceId: 'aktobe-saya',
        geometry: { type: 'Point', coordinates: [57.144078, 50.276363] },
      },
      {
        id: 'aktobe-housing', title: 'Введён ЖК Exclusive',
        detail: 'В декабре 2025 года акимат сообщил о вводе дома на 80 квартир. Адрес контура и фактическая заселённость требуют отдельных данных.',
        year: 2025, status: 'official', sourceId: 'aktobe-housing',
      },
    ],
  },
};

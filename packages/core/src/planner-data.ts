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
        detail: 'Акимат сообщил о целевом запуске в 2027 году. Это событие транспортной сети города. Влияние на выбранную точку не оценивалось.',
        year: 2027, status: 'plan', sourceId: 'astana-plan',
      },
    ],
  },
  batys: {
    sources: [
      { id: 'aktobe-school', title: 'Управление образования · открытие школы №81 в Алтын Орде', url: 'https://www.gov.kz/org/aktobe-bilim/press/news/details/1285543?lang=ru', date: '2026-09-04' },
      { id: 'aktobe-road-plan', title: 'Служба центральных коммуникаций · дорожные проекты Актюбинской области', url: 'https://www.gov.kz/org/aktobe-sayasat/press/news/details/788784?lang=ru' },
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
    ],
  },
};

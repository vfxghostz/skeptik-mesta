import snapshotJson from '../data/alatau-osm.v1.json' with { type: 'json' };
import type { FeatureCollection, LineString, Polygon, Position, RouteEdge, ScenarioKey } from './types.js';

type RoadProperties = { id: string; name: string; kind: string };
type RouteNode = { id: string; coordinates: Position };

const snapshot = snapshotJson as unknown as {
  asOf: string;
  sourceUrl: string;
  attribution: string;
  license: string;
  licenseUrl: string;
  roads: FeatureCollection<LineString, RoadProperties>;
  buildings: FeatureCollection<Polygon, { id: string }>;
  routeWays: Record<string, RouteNode[]>;
};

function selectWay(wayId: string, from: string, to: string): Position[] {
  const way = snapshot.routeWays[wayId];
  const startIndex = way.findIndex(node => node.id === from);
  const endIndex = way.findIndex(node => node.id === to);
  if (startIndex < 0 || endIndex < 0 || startIndex === endIndex) {
    throw new Error(`Missing route segment: ${wayId} ${from} → ${to}`);
  }
  const segment = way.slice(Math.min(startIndex, endIndex), Math.max(startIndex, endIndex) + 1);
  if (startIndex > endIndex) segment.reverse();
  return segment.map(node => node.coordinates);
}

const approach = selectWay('637941579', '6013275512', '6013270381');
const restrictedSegment = selectWay('637941310', '6013270381', '6013270377');
const departure = selectWay('1144242778', '6013270377', '10650915628');
const detour: Position[] = [
  approach[approach.length - 1],
  [76.79399, 43.20486],
  [76.79406, 43.20542],
  [76.79343, 43.20655],
  [76.79254, 43.20748],
  [76.79235, 43.20828],
  [76.79195, 43.20927],
  [76.79142, 43.21017],
  [76.79078, 43.21041],
  departure[0],
];

function edge(id: string, from: string, to: string, coordinates: Position[]): RouteEdge {
  return { id, from, to, geometry: { type: 'LineString', coordinates } };
}

export const caseRouteNodes = { start: 'origin', end: 'store' };

export const caseGraphs: Record<ScenarioKey, RouteEdge[]> = {
  baseline: [
    edge('approach', caseRouteNodes.start, 'south-link', approach),
    edge('restricted-segment', 'south-link', 'north-link', restrictedSegment),
    edge('local-access', 'north-link', caseRouteNodes.end, departure),
  ],
  works: [
    edge('approach', caseRouteNodes.start, 'south-link', approach),
    edge('eastern-detour', 'south-link', 'north-link', detour),
    edge('local-access', 'north-link', caseRouteNodes.end, departure),
  ],
};

export const scenarioCase = {
  id: 'alatau' as const,
  title: 'Заезд после перекрытия',
  location: 'Алматы · Наурызбайский район',
  center: [76.79225, 43.20735] as Position,
  bounds: [[76.784, 43.198], [76.801, 43.216]] as [Position, Position],
  shop: {
    title: 'Условный магазин',
    description: 'Точка на ул. Улугбека для демонстрации. Доступ к реальному помещению не проверялся.',
    coordinates: departure[departure.length - 1],
  },
  origin: {
    title: 'Старт заезда',
    description: 'Одна фиксированная точка на проспекте Алатау у проспекта Абая.',
    coordinates: approach[0],
  },
  source: {
    id: 'almaty-akimat-detour',
    publisher: 'Акимат города Алматы',
    title: 'В Алматы изменится схема движения на участке строительства новой станции метро',
    url: 'https://www.gov.kz/org/almaty/press/news/details/1327763?lang=ru',
    diagramUrl: 'https://www.gov.kz/uploads/2026/11/11/22a1b8209696ce2ffe804b5e970419ebad5c35716a6c181d589462b27f242493_1280x720.jpeg',
    publishedAt: '2026-11-11',
    effectiveDate: '2026-11-13',
    fact: 'На период строительства меняется движение по проспекту Алатау от Абая до Улугбека. Схема акимата показывает двусторонний объезд с востока.',
    scope: 'Официальный источник описывает движение транспорта. Точная дата окончания ограничения в объявлении отсутствует.',
  },
  mapSource: {
    id: 'osm-alatau',
    asOf: snapshot.asOf,
    url: snapshot.sourceUrl,
    attribution: snapshot.attribution,
    license: snapshot.license,
    licenseUrl: snapshot.licenseUrl,
  },
  roads: snapshot.roads,
  buildings: snapshot.buildings,
  restrictedRoad: { type: 'LineString', coordinates: restrictedSegment } as LineString,
  defaultMaxExtraMeters: 80,
  assumptions: [
    'Магазин, точка начала заезда и допустимое удлинение заданы для демонстрации.',
    'Объезд схематично восстановлен по плану акимата. Дистанции приближённые.',
    'Сравниваются два заданных коридора с одинаковыми концами. Пробки, спрос и проезд к двери требуют отдельной проверки.',
  ],
};

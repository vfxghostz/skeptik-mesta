import { plannerFactorCatalog } from './planner-catalog.js';
import { getPlannerMap, plannerEvidence } from './planner-data.js';
import { isPlannerPoint, plannerBusinessTypes, plannerScales, type PlannerBusinessId, type PlannerFactor, type PlannerInput, type PlannerResult } from './planner-config.js';
import { buildPlannerVisual } from './planner-visual.js';
import { segmentMeters } from './routing.js';
import type { LineString, Position } from './types.js';

const competitors: Record<PlannerBusinessId, string[]> = {
  coffee: ['cafe', 'coffee_shop'],
  cafe: ['cafe', 'restaurant', 'fast_food'],
  grocery: ['convenience', 'supermarket', 'grocery'],
  pharmacy: ['pharmacy'],
  pickup: ['parcel_locker', 'post_office', 'parcel_pickup'],
  beauty: ['hairdresser', 'beauty', 'barber'],
  fitness: ['fitness_centre', 'gym', 'sports_centre'],
  kids: ['childcare', 'kindergarten', 'language_school', 'music_school'],
  car: ['car_repair', 'car_wash'],
};

const roadLabels: Record<string, string> = {
  motorway: 'Автомагистраль', trunk: 'Магистраль', primary: 'Главная дорога',
  secondary: 'Дорога районного значения', tertiary: 'Местная дорога',
  minor: 'Местная улица', service: 'Служебный проезд',
};

const fieldChecks: Record<string, string> = {
  A01: 'Нужны данные о жителях и пешеходная сеть для расчёта времени пути.',
  A02: 'Проверьте, сколько людей работает рядом и есть ли массовый выход на обед.',
  A04: 'Проверьте средний чек похожих точек и спрос на ваш формат.',
  A05: 'Проверьте, пользуются ли семьи маршрутом мимо выбранного входа.',
  B01: 'Посчитайте прохожих у входа в часы работы. Поток для этой точки не измерен.',
  B03: 'Осмотрите вывеску и вход с обоих направлений улицы.',
  C01: 'Проверьте время подъезда в часы, когда обычно приезжают ваши клиенты.',
  C03: 'Для оценки заезда нужны сторона входа, старт маршрута и допустимый объезд.',
  C04: 'Пройдите от соседних домов до входа. Отметьте переходы и обходы.',
  C05: 'Проверьте бордюр, порог, ширину двери и доступность пандуса.',
  C06: 'Проверьте освещение, тротуар и безопасность переходов в часы работы.',
  E03: 'Оцените шум и пыль в часы работы во время осмотра.',
  E04: 'Запросите назначение помещения и документы у собственника до задатка.',
  F02: 'Запросите план помещения и проверьте площадь, электромощность и коммуникации.',
  F04: 'Для безубыточности нужны расходы, средний чек, маржа и рабочие дни. Для сравнения нужен замер потока и допущение о конверсии.',
  F05: 'Проверьте, где поставщик сможет подъехать и разгрузиться.',
};

type FactorValue = Pick<PlannerFactor, 'status' | 'value' | 'detail' | 'sourceId'>;
const measuredOrder = ['E01', 'E02', 'B06', 'D01', 'B04', 'A03', 'C02', 'B02', 'D04', 'C03'];

function distanceToLine(point: Position, line: LineString): number {
  const metersPerLatitude = 111_195;
  const metersPerLongitude = metersPerLatitude * Math.cos(point[1] * Math.PI / 180);
  let nearest = Infinity;
  for (let index = 1; index < line.coordinates.length; index++) {
    const from = line.coordinates[index - 1];
    const to = line.coordinates[index];
    const x = (from[0] - point[0]) * metersPerLongitude;
    const y = (from[1] - point[1]) * metersPerLatitude;
    const dx = (to[0] - from[0]) * metersPerLongitude;
    const dy = (to[1] - from[1]) * metersPerLatitude;
    const squareLength = dx * dx + dy * dy;
    const fraction = squareLength === 0 ? 0 : Math.min(1, Math.max(0, -(x * dx + y * dy) / squareLength));
    nearest = Math.min(nearest, Math.hypot(x + fraction * dx, y + fraction * dy));
  }
  return nearest;
}

export async function analyzePlanner(input: PlannerInput): Promise<PlannerResult> {
  const { zoneId, point, scaleKm, businessTypeId } = input;
  const businessIndex = plannerBusinessTypes.findIndex(business => business.id === businessTypeId);
  if (businessIndex < 0 || !isPlannerPoint(zoneId, point) || !plannerScales.includes(scaleKm)) {
    throw new RangeError('Planner input is out of bounds');
  }

  const [lng, lat] = point;
  const halfLatitude = scaleKm / (2 * 111.195);
  const halfLongitude = halfLatitude / Math.cos(lat * Math.PI / 180);
  const map = await getPlannerMap(zoneId);
  const evidence = plannerEvidence[zoneId];
  const mapSourceId = 'open-map';
  const localPlaces = map.places.features.flatMap(({ geometry, properties }) => {
    const [x, y] = geometry.coordinates;
    if (Math.abs(x - lng) > halfLongitude || Math.abs(y - lat) > halfLatitude) return [];
    return [{ ...properties, distance: segmentMeters(point, geometry.coordinates) }];
  });
  const closest = map.roads.features.reduce<{ kind: string; distance: number } | null>((nearest, road) => {
    if (!roadLabels[road.properties.kind]) return nearest;
    const distance = distanceToLine(point, road.geometry);
    return !nearest || distance < nearest.distance ? { kind: road.properties.kind, distance } : nearest;
  }, null);

  function countPlaces(kinds: string[], meters: number, detail: string): FactorValue {
    const count = localPlaces.filter(place => place.distance <= meters && kinds.includes(place.kind)).length;
    return { status: 'modeled', value: count + ' на карте · ' + meters + ' м', detail, sourceId: mapSourceId };
  }

  const values: Record<string, FactorValue> = {
    A03: countPlaces(['school', 'college', 'university'], 500, 'Учебные заведения по меткам карты в радиусе. Проверьте, как учащиеся идут к входу.'),
    B04: countPlaces(['bus_stop', 'tram_stop', 'station'], 300, 'Точки остановок и станций по радиусу. Режим работы и путь пешком требуют сверки.'),
    B06: {
      status: 'modeled',
      value: localPlaces.filter(place => ['mall', 'marketplace', 'hospital', 'university', 'park'].includes(place.kind)).length + ' в зоне',
      detail: 'Парки, рынки, ТРЦ, больницы и вузы в квадрате выбранного масштаба по данным карты.',
      sourceId: mapSourceId,
    },
    C02: countPlaces(['parking'], 200, 'Отмеченные площадки парковки. Число свободных мест и условия доступа проверьте на месте.'),
    D01: countPlaces(competitors[businessTypeId], 500, 'Похожие объекты по категориям карты. Карта может пропускать новые точки, а фактический формат заведения требует проверки.'),
    D04: countPlaces(['mall', 'supermarket'], 300, 'Объекты категории ТРЦ или супермаркет. Принадлежность к сети и пересечение аудитории требуют отдельной проверки.'),
  };
  if (closest && closest.distance <= 300) {
    values.B02 = {
      status: 'observed', value: roadLabels[closest.kind] + ' · ' + Math.round(closest.distance) + ' м',
      detail: 'Класс ближайшей нанесённой дороги. Загруженность и шум требуют наблюдений.',
      sourceId: mapSourceId,
    };
  }

  const closure = evidence.events.find(event => event.id === 'almaty-closure');
  if (closure?.geometry?.type === 'LineString') {
    const distance = Math.round(distanceToLine(point, closure.geometry));
    values.E01 = {
      status: 'observed', value: distance + ' м до участка работ',
      detail: closure.detail + ' Проверьте сторону входа и разрешённый заезд.',
      sourceId: closure.sourceId,
    };
  }
  const preferred = { batys: 'aktobe-saya', expo: 'astana-lrt-plan', alatau: 'almaty-metro' };
  const plan = evidence.events.find(event => event.id === preferred[zoneId]) ?? evidence.events.find(event => event.status === 'plan');
  if (plan) {
    values.E02 = { status: 'observed', value: plan.title, detail: plan.detail, sourceId: plan.sourceId };
  }

  const factors = plannerFactorCatalog
    .filter(([, , criticalities]) => criticalities[businessIndex] !== '-')
    .map(([id, label, criticalities]): PlannerFactor => ({
      id, label, critical: criticalities[businessIndex] === 'K',
      ...(values[id] ?? { status: 'needs-check', value: 'Нужна проверка', detail: fieldChecks[id] ?? 'Для этой точки пока нет проверенных данных по фактору.' }),
    }));

  const selected = factors.filter(factor => factor.critical);
  for (const id of measuredOrder) {
    const factor = factors.find(item => item.id === id && !item.critical && item.status !== 'needs-check');
    if (factor && selected.length < 12) selected.push(factor);
  }
  for (const factor of factors) {
    if (selected.length >= 8) break;
    if (!selected.includes(factor)) selected.push(factor);
  }

  return {
    ...input,
    businessLabel: plannerBusinessTypes[businessIndex].label,
    factors: selected,
    factorContext: plannerFactorCatalog.map(([id, label, grades]) => ({
      id, label, criticality: grades[businessIndex], value: values[id]?.value,
      detail: values[id]?.detail, sourceId: values[id]?.sourceId,
    })),
    ...buildPlannerVisual(input, map, evidence.events, competitors[businessTypeId]),
    sources: [
      { id: mapSourceId, title: 'Снимок OpenStreetMap · OpenFreeMap / OpenMapTiles', url: map.sourceUrl, date: map.asOf },
      ...evidence.sources,
    ],
    events: evidence.events,
  };
}

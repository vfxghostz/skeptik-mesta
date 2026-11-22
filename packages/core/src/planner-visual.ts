import { assessScenario } from './assessment.js';
import { plannerZones, type PlannerEvent, type PlannerForecast, type PlannerInput, type PlannerLayer, type PlannerMapData, type PlannerPoint } from './planner-config.js';
import { segmentMeters } from './routing.js';
import type { Polygon, Position } from './types.js';

type Feature = PlannerLayer['features']['features'][number];
type Layer = Omit<PlannerLayer, 'features'>;

const blue = '#6eaeff';
const amber = '#ffb15e';
const violet = '#c49aff';
const mint = '#70e4b0';

function layer(config: Layer, features: Feature[]): PlannerLayer {
  return { ...config, features: { type: 'FeatureCollection', features } };
}

function eventFeature(event: PlannerEvent): Feature[] {
  if (!event.geometry) return [];
  return [{
    type: 'Feature', geometry: event.geometry,
    properties: { label: event.title, detail: event.detail, sourceId: event.sourceId, year: event.year ?? undefined },
  }];
}

function circleAround([longitude, latitude]: Position, radius: number): Polygon {
  const latDegree = 111_195;
  const lonDegree = latDegree * Math.cos(latitude * Math.PI / 180);
  const ring: Position[] = [];
  for (let step = 0; step < 48; step++) {
    const angle = step * Math.PI / 24;
    ring.push([longitude + Math.cos(angle) * radius / lonDegree, latitude + Math.sin(angle) * radius / latDegree]);
  }
  ring.push(ring[0]);
  return { type: 'Polygon', coordinates: [ring] };
}

function markedArea(center: Position, radius: number, properties: Feature['properties']): Feature {
  return { type: 'Feature', geometry: circleAround(center, radius), properties };
}

function roadInk(map: PlannerMapData, point: Position, radius: number, kinds: string[], label: string, detail: string): Feature[] {
  return map.roads.features
    .filter(road => kinds.includes(road.properties.kind) && road.geometry.coordinates.some(p => segmentMeters(point, p) <= radius))
    .slice(0, 650)
    .map(road => ({ type: 'Feature', geometry: road.geometry, properties: { label: road.properties.name || label, detail, sourceId: 'open-map' } }));
}

function proximityLayers(input: PlannerInput, map: PlannerMapData, businessKinds: string[]): PlannerLayer[] {
  const categories = [
    { id: 'similar-businesses', label: 'Похожие точки', factorId: 'D01', color: violet, kinds: businessKinds },
    { id: 'destinations', label: 'Точки притяжения', factorId: 'B06', color: mint, kinds: ['mall', 'marketplace', 'park', 'school', 'university', 'hospital'] },
    { id: 'transit-stops', label: 'Остановки', factorId: 'B04', color: blue, kinds: ['bus_stop', 'tram_stop', 'station'] },
    { id: 'parking', label: 'Парковки', factorId: 'C02', color: '#8adc8e', kinds: ['parking'] },
  ];
  const radius = input.scaleKm * 500;
  const latitudeSpan = radius / 111_195;
  const longitudeSpan = latitudeSpan / Math.cos(input.point[1] * Math.PI / 180);
  const nearby = map.places.features.filter(place =>
    Math.abs(place.geometry.coordinates[0] - input.point[0]) <= longitudeSpan
    && Math.abs(place.geometry.coordinates[1] - input.point[1]) <= latitudeSpan);
  return categories.map(({ kinds, ...config }) => {
    const features: Feature[] = nearby
      .filter(place => kinds.includes(place.properties.kind))
      .sort((a, b) => segmentMeters(input.point, a.geometry.coordinates) - segmentMeters(input.point, b.geometry.coordinates))
      .slice(0, 180)
      .map(place => ({
        type: 'Feature', geometry: place.geometry,
        properties: {
          label: place.properties.name || config.label,
          detail: Math.round(segmentMeters(input.point, place.geometry.coordinates)) + ' м от выбранной точки по прямой',
          sourceId: 'open-map',
        },
      }));
    return layer({ ...config, status: 'fact', sourceId: 'open-map', detail: 'Объекты на открытой карте в выбранном квадрате.' }, features);
  }).filter(item => item.features.features.length > 0);
}

export function buildPlannerVisual(input: PlannerInput, map: PlannerMapData, events: PlannerEvent[], businessKinds: string[]) {
  const { point, zoneId, scaleKm } = input;
  const layers: PlannerLayer[] = [];
  const forecasts: PlannerForecast[] = [];
  const zoneYears = plannerZones.find(zone => zone.id === zoneId)?.years ?? [2026];

  function forecast(config: Omit<PlannerForecast, 'points'>, milestone: number, baseline: number, expected: number) {
    const years = [...new Set([...zoneYears, milestone])].sort((a, b) => a - b);
    forecasts.push({ ...config, points: years.map(year => ({ year, value: year < milestone ? baseline : expected })) });
  }

  if (zoneId === 'alatau') {
    const closure = events.find(event => event.id === 'almaty-closure');
    if (closure?.geometry) {
      layers.push(layer({ id: 'construction', label: 'Участок работ', detail: 'Ограничение объявлено с 13 ноября 2026.', color: amber, status: 'fact', factorId: 'E01', sourceId: closure.sourceId },
        eventFeature(closure).map(feature => ({ ...feature, properties: { ...feature.properties, style: 'closed', endYear: 2026 } }))));
    }
    const baseline = assessScenario({ scenario: 'baseline' });
    const works = assessScenario({ scenario: 'works' });
    const routes: Feature[] = [baseline, works].flatMap(result => result.route ? [{
      type: 'Feature', geometry: result.route,
      properties: {
        label: result.scenario === 'baseline' ? 'Обычный заезд' : 'Объезд по схеме акимата',
        detail: result.distanceMeters + ' м · контрольный маршрут по коридору Абая — Улугбека',
        sourceId: 'almaty-closure', style: result.scenario === 'baseline' ? 'baseline' : 'detour', endYear: 2026,
      },
    }] : []);
    layers.push(layer({ id: 'detour', label: 'Маршрут и объезд', detail: '1 229 м → 1 353 м по контрольному коридору. Заезд к выбранной двери оценивается отдельно.', color: amber, status: 'model', factorId: 'C03', sourceId: 'almaty-closure' }, routes));

    const metro = events.find(event => event.id === 'almaty-metro');
    if (metro?.geometry?.type === 'Point') {
      const distance = Math.round(segmentMeters(point, metro.geometry.coordinates));
      layers.push(layer({ id: 'metro-plan', label: 'Метро по плану', detail: 'Станция №1 · ' + distance + ' м от точки', color: blue, status: 'plan', factorId: 'E02', sourceId: metro.sourceId }, [
        ...eventFeature(metro), markedArea(metro.geometry.coordinates, 500, { label: '500 м от плановой станции', detail: 'Зона по прямой от станции №1.', year: 2030, sourceId: metro.sourceId }),
      ]));
      forecast({ id: 'station-walk', label: 'Новые станции в 500 м', unit: 'станц.', detail: 'Станция №1 · ' + distance + ' м от точки. Сценарий при реализации плана.', layerId: 'metro-plan' }, 2030, 0, distance <= 500 ? 1 : 0);
    }
  }

  if (zoneId === 'expo') {
    const rail = roadInk(map, point, scaleKm * 650, ['transit'], 'Линия ЛРТ', 'Геометрия транспортной линии из OpenStreetMap.');
    const stops = map.places.features.filter(place => place.properties.kind === 'station');
    const closestStop = stops.reduce<typeof stops[number] | null>((best, place) =>
      !best || segmentMeters(point, place.geometry.coordinates) < segmentMeters(point, best.geometry.coordinates) ? place : best, null);
    const localStation = closestStop ? Math.round(segmentMeters(point, closestStop.geometry.coordinates)) : null;
    const railFeatures: Feature[] = [...rail];
    if (closestStop && localStation !== null) {
      railFeatures.push({
        type: 'Feature', geometry: closestStop.geometry,
        properties: { label: closestStop.properties.name || 'Ближайшая станция', detail: localStation + ' м по прямой от выбранной точки.', sourceId: 'open-map' },
      });
      railFeatures.push(markedArea(closestStop.geometry.coordinates, 500, {
        label: 'Первая линия и направление Косшы', detail: 'Сценарий расширяет связанное направление на три станции.', year: 2027, sourceId: 'astana-stations',
      }));
    }
    layers.push(layer({ id: 'lrt-network', label: 'ЛРТ и расширение', detail: localStation === null ? 'Первая линия и ветка в сторону Косшы.' : 'До ближайшей станции: ' + localStation + ' м по прямой.', color: blue, status: 'plan', factorId: 'E02', sourceId: 'astana-stations' }, railFeatures));
    forecast({ id: 'lrt-span', label: 'Остановки сети ЛРТ', unit: 'станц.', detail: '18 станций на первой линии. Ещё 3 по направлению Косшы при реализации плана.' + (localStation === null ? '' : ' Ближайшая станция в ' + localStation + ' м от точки.'), layerId: 'lrt-network' }, 2027, 18, 21);

    layers.push(layer({ id: 'barriers', label: 'Магистрали', detail: 'Крупные дороги вокруг точки. Пешеходные переходы влияют на фактический путь.', color: amber, status: 'fact', factorId: 'C04', sourceId: 'open-map' },
      roadInk(map, point, scaleKm * 550, ['primary', 'secondary', 'trunk', 'motorway'], 'Магистраль', 'Возможный барьер для пешего пути. Геометрия OpenStreetMap.')));

    const streets = events.find(event => event.id === 'astana-new-streets');
    if (streets?.geometry?.type === 'Point') {
      const distance = Math.round(segmentMeters(point, streets.geometry.coordinates));
      layers.push(layer({ id: 'new-streets', label: 'Будущая застройка', detail: 'Дорожный проект на юге Есиля · ' + distance + ' м от точки', color: violet, status: 'plan', factorId: 'E02', sourceId: streets.sourceId }, eventFeature(streets)));
      forecast({ id: 'roads-planned', label: 'Улицы в проекте', unit: 'улиц', detail: 'Пять улиц в зоне будущей застройки. До ориентировочной метки проекта ' + distance + ' м.', layerId: 'new-streets' }, 2029, 0, 5);
    }
  }

  if (zoneId === 'batys') {
    const mall = events.find(event => event.id === 'aktobe-saya');
    if (mall?.geometry?.type === 'Point') {
      const location: PlannerPoint = mall.geometry;
      const distance = Math.round(segmentMeters(point, location.coordinates));
      const close = distance <= 1200;
      const mallFeatures = eventFeature(mall);
      mallFeatures.push(markedArea(location.coordinates, 1200, {
        label: 'Радиус сравнения 1,2 км', detail: 'Сценарный радиус конкуренции и притяжения вокруг Saya Park.', year: 2028, sourceId: 'aktobe-saya-site',
      }));
      layers.push(layer({ id: 'saya-park', label: 'ТРЦ Saya Park', detail: 'Площадка в ' + distance + ' м. По плану строительство завершится в 2028 году.', color: violet, status: 'plan', factorId: 'E02', sourceId: mall.sourceId }, mallFeatures));
      forecast({ id: 'retail-m2', label: 'Новая площадь ТРЦ в 1,2 км', unit: 'м²', detail: close
        ? 'Saya Park в ' + distance + ' м от точки. Сценарий по заявленной площади всего комплекса.'
        : 'Saya Park в ' + distance + ' м, за пределами радиуса сравнения.', layerId: 'saya-park' }, 2028, 0, close ? 60_000 : 0);
      forecast({ id: 'new-attractor', label: 'Новые ТРЦ в 1,2 км', unit: 'ТРЦ', detail: 'Saya Park появится на сценарной карте при выборе 2028 года. До площадки ' + distance + ' м.', layerId: 'saya-park' }, 2028, 0, close ? 1 : 0);
    }

    const school = events.find(event => event.id === 'aktobe-school');
    if (school) {
      layers.push(layer({ id: 'school-81', label: 'Школа №81', detail: 'Открылась в 2026 году в Алтын Орде.', color: mint, status: 'fact', factorId: 'A03', sourceId: school.sourceId }, eventFeature(school)));
    }
  }

  return { layers: [...layers, ...proximityLayers(input, map, businessKinds)].filter(item => item.features.features.length > 0), forecasts };
}

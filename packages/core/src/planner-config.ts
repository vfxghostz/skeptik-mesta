import type { FeatureCollection, LineString, Polygon, Position } from './types.js';

export type PlannerZoneId = 'alatau' | 'expo' | 'batys';
export type PlannerScale = 1 | 3 | 5;
export type PlannerBusinessId = 'coffee' | 'cafe' | 'grocery' | 'pharmacy' | 'pickup' | 'beauty' | 'fitness' | 'kids' | 'car';

export interface PlannerZone {
  id: PlannerZoneId;
  city: string;
  name: string;
  center: Position;
  bounds: [Position, Position];
  years: number[];
  context: string;
}

export const plannerZones: PlannerZone[] = [
  { id: 'alatau', city: 'Алматы', name: 'Проспект Алатау', center: [76.79225, 43.20735], bounds: [[76.784, 43.198], [76.801, 43.216]], years: [2026, 2030, 2035, 2040], context: 'Коридор Абая — Улугбека' },
  { id: 'expo', city: 'Астана', name: 'ЭКСПО и Ботанический сад', center: [71.4145, 51.0944], bounds: [[71.394, 51.084], [71.435, 51.111]], years: [2026, 2030, 2035], context: 'Левый берег, район Есиль' },
  { id: 'batys', city: 'Актобе', name: 'Алтын Орда / Батыс‑2', center: [57.1406, 50.2738], bounds: [[57.117, 50.259], [57.164, 50.291]], years: [2026, 2030, 2035, 2040], context: 'Западная жилая зона' },
];

export const plannerBusinessTypes: { id: PlannerBusinessId; label: string }[] = [
  { id: 'coffee', label: 'Кофейня навынос' },
  { id: 'cafe', label: 'Кафе / ресторан' },
  { id: 'grocery', label: 'Магазин у дома' },
  { id: 'pharmacy', label: 'Аптека' },
  { id: 'pickup', label: 'Пункт выдачи заказов' },
  { id: 'beauty', label: 'Салон красоты / барбершоп' },
  { id: 'fitness', label: 'Фитнес-студия' },
  { id: 'kids', label: 'Детский центр / курсы' },
  { id: 'car', label: 'Автосервис / автомойка' },
];

export const plannerScales = [1, 3, 5] as const;

export type PlannerPoint = { type: 'Point'; coordinates: Position };
type MapProperties = { kind: string; name: string };

export interface PlannerMapData {
  roads: FeatureCollection<LineString, MapProperties>;
  places: FeatureCollection<PlannerPoint, MapProperties>;
  attribution: string;
  sourceUrl: string;
  asOf: string;
}

export interface PlannerInput {
  zoneId: PlannerZoneId;
  point: Position;
  scaleKm: PlannerScale;
  businessTypeId: PlannerBusinessId;
}

export interface PlannerFactor {
  id: string;
  label: string;
  value: string;
  detail: string;
  status: 'observed' | 'modeled' | 'needs-check' | 'flag';
  critical: boolean;
  sourceId?: string;
}

export interface PlannerSource { id: string; title: string; url: string; date?: string }

export interface PlannerEvent {
  id: string;
  title: string;
  detail: string;
  year: number | null;
  status: 'official' | 'plan';
  sourceId: string;
  geometry?: LineString | PlannerPoint | Polygon;
}

export interface PlannerLayerFeature {
  label: string;
  detail?: string;
  sourceId?: string;
  year?: number;
  endYear?: number;
  style?: 'baseline' | 'detour' | 'closed';
}

export interface PlannerLayer {
  id: string;
  label: string;
  detail: string;
  color: string;
  status: 'fact' | 'model' | 'plan' | 'needs-check';
  sourceId?: string;
  factorId?: string;
  features: FeatureCollection<LineString | Polygon | PlannerPoint, PlannerLayerFeature>;
}

export interface PlannerForecast {
  id: string;
  label: string;
  unit: string;
  detail: string;
  layerId: string;
  points: { year: number; value: number | null }[];
}

export interface PlannerFactorContext {
  id: string;
  label: string;
  criticality: string;
  value?: string;
  detail?: string;
  sourceId?: string;
}

export interface PlannerResult extends PlannerInput {
  businessLabel: string;
  factors: PlannerFactor[];
  sources: PlannerSource[];
  events: PlannerEvent[];
  layers: PlannerLayer[];
  forecasts: PlannerForecast[];
  factorContext: PlannerFactorContext[];
  assistant?: {
    provider: 'gemini';
    summary: string;
    title?: string;
    focusFactorId?: string;
    layerIds?: string[];
    forecastId?: string;
    weights?: number[];
  };
}

export function isPlannerPoint(zoneId: PlannerZoneId, [longitude, latitude]: Position): boolean {
  const zone = plannerZones.find(item => item.id === zoneId);
  if (!zone || !Number.isFinite(longitude) || !Number.isFinite(latitude)) return false;
  const [[west, south], [east, north]] = zone.bounds;
  return longitude >= west && longitude <= east && latitude >= south && latitude <= north;
}

const cellsPerSide: Record<PlannerScale, number> = { 1: 10, 3: 12, 5: 10 };

export function getPlannerGrid([longitude, latitude]: Position, scaleKm: PlannerScale): FeatureCollection<Polygon, { id: string }> {
  const cells = cellsPerSide[scaleKm];
  const stepY = scaleKm / (111.195 * cells);
  const stepX = stepY / Math.cos(latitude * Math.PI / 180);
  const west = longitude - cells * stepX / 2;
  const south = latitude - cells * stepY / 2;
  const features: FeatureCollection<Polygon, { id: string }>['features'] = [];
  for (let row = 0; row < cells; row++) {
    for (let column = 0; column < cells; column++) {
      const x = west + column * stepX;
      const y = south + row * stepY;
      features.push({
        type: 'Feature',
        geometry: { type: 'Polygon', coordinates: [[[x, y], [x + stepX, y], [x + stepX, y + stepY], [x, y + stepY], [x, y]]] },
        properties: { id: (row + 1) + '-' + (column + 1) },
      });
    }
  }
  return { type: 'FeatureCollection', features };
}

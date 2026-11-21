export type Position = [longitude: number, latitude: number];
export type LineString = { type: 'LineString'; coordinates: Position[] };
export type Polygon = { type: 'Polygon'; coordinates: Position[][] };
export type FeatureCollection<Geometry, Properties> = {
  type: 'FeatureCollection';
  features: { type: 'Feature'; geometry: Geometry; properties: Properties }[];
};

export type ScenarioKey = 'baseline' | 'works';
export type RiskStatus = 'pass' | 'fail' | 'needs-check';

export interface AssessmentInput {
  scenario: ScenarioKey;
  maxExtraMeters?: number;
}

export interface Criterion {
  id: string;
  label: string;
  status: RiskStatus;
  value: string;
  summary: string;
}

export interface Assessment {
  scenario: ScenarioKey;
  maxExtraMeters: number;
  status: RiskStatus;
  distanceMeters: number | null;
  baselineDistanceMeters: number | null;
  extraMeters: number | null;
  route: LineString | null;
  title: string;
  summary: string;
  criteria: Criterion[];
}

export interface RouteEdge {
  id: string;
  from: string;
  to: string;
  geometry: LineString;
}

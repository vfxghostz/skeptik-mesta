import { alg, Graph, type Label } from '@dagrejs/graphlib';
import type { LineString, Position, RouteEdge } from './types.js';

const earthRadiusMeters = 6_371_008.8;
const radians = Math.PI / 180;

export function segmentMeters([longitudeA, latitudeA]: Position, [longitudeB, latitudeB]: Position): number {
  const latitudeDifference = (latitudeB - latitudeA) * radians;
  const longitudeDifference = (longitudeB - longitudeA) * radians;
  const a = Math.sin(latitudeDifference / 2) ** 2
    + Math.cos(latitudeA * radians) * Math.cos(latitudeB * radians)
    * Math.sin(longitudeDifference / 2) ** 2;
  return 2 * earthRadiusMeters * Math.asin(Math.sqrt(Math.min(1, a)));
}

function lengthMeters(line: LineString): number {
  return line.coordinates.reduce((distance, coordinate, index, coordinates) => (
    index === 0 ? distance : distance + segmentMeters(coordinates[index - 1], coordinate)
  ), 0);
}

export interface RouteResult {
  distanceMeters: number;
  edgeIds: string[];
  geometry: LineString;
}

export function findRoute(edges: RouteEdge[], origin: string, destination: string): RouteResult | null {
  const graph = new Graph<Label, Label, { edge: RouteEdge; distance: number }>({ directed: true });
  for (const edge of edges) {
    const distance = lengthMeters(edge.geometry);
    const existing = graph.hasEdge(edge.from, edge.to) ? graph.edge(edge.from, edge.to) : undefined;
    if (distance > 0 && Number.isFinite(distance) && (!existing || distance < existing.distance)) {
      graph.setEdge(edge.from, edge.to, { edge, distance });
    }
  }
  if (!graph.hasNode(origin) || !graph.hasNode(destination) || origin === destination) return null;

  const paths = alg.dijkstra(graph, origin, connection => graph.edge(connection).distance);
  if (!Number.isFinite(paths[destination].distance)) return null;

  const route: RouteEdge[] = [];
  for (let current = destination; current !== origin;) {
    const previous = paths[current].predecessor;
    if (previous === undefined) return null;
    route.unshift(graph.edge(previous, current).edge);
    current = previous;
  }

  return {
    distanceMeters: Math.round(paths[destination].distance),
    edgeIds: route.map(edge => edge.id),
    geometry: {
      type: 'LineString',
      coordinates: route.flatMap((edge, index) => edge.geometry.coordinates.slice(index === 0 ? 0 : 1)),
    },
  };
}

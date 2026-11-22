import { mkdir, writeFile } from 'node:fs/promises';
import { VectorTile } from '@mapbox/vector-tile';
import Pbf from 'pbf';
import { plannerZones } from '../src/planner-config.ts';

const zoom = 14;
const extent = 2 ** zoom;
const degrees = Math.PI / 180;
const tileJsonUrl = 'https://tiles.openfreemap.org/planet';

function tileIndex(longitude, latitude) {
  return [
    Math.floor((longitude + 180) / 360 * extent),
    Math.floor((1 - Math.asinh(Math.tan(latitude * degrees)) / Math.PI) / 2 * extent),
  ];
}

async function download(url) {
  const response = await fetch(url, { signal: AbortSignal.timeout(24_000) });
  if (!response.ok) throw new Error('OpenFreeMap HTTP ' + response.status + ' at ' + url);
  return response;
}

function trimPosition(point) {
  return point.map(value => Math.round(value * 1_000_000) / 1_000_000);
}

function featureCollection(features) {
  return { type: 'FeatureCollection', features };
}

const metadata = await (await download(tileJsonUrl)).json();
const template = metadata.tiles[0];
const stamp = /\/(\d{4})(\d{2})(\d{2})_/.exec(template);
if (!stamp) throw new Error('Cannot identify the dated tile snapshot');
const asOf = stamp.slice(1).join('-');
const attribution = '© OpenStreetMap contributors · OpenFreeMap · OpenMapTiles';

for (const zone of plannerZones) {
  const [[west, south], [east, north]] = zone.bounds;
  const paddingY = 2.5 / 111.195;
  const paddingX = paddingY / Math.cos(zone.center[1] * degrees);
  const [minX, minY] = tileIndex(west - paddingX, north + paddingY);
  const [maxX, maxY] = tileIndex(east + paddingX, south - paddingY);
  const roads = [];
  const places = [];
  const seen = new Set();

  for (let x = minX; x <= maxX; x++) {
    await Promise.all(Array.from({ length: maxY - minY + 1 }, async (_, index) => {
      const y = minY + index;
      const url = template.replace('{z}', String(zoom)).replace('{x}', String(x)).replace('{y}', String(y));
      const tile = new VectorTile(new Pbf(await (await download(url)).arrayBuffer()));
      for (const layerName of ['transportation', 'poi']) {
        const layer = tile.layers[layerName];
        for (let i = 0; i < (layer?.length ?? 0); i++) {
          const item = layer.feature(i);
          const properties = item.properties;
          const isRoad = layerName === 'transportation';
          const kind = String((isRoad ? properties.class : properties.subclass) ?? properties.class ?? '');
          if (!kind || (isRoad && ['ferry', 'aerialway'].includes(kind))) continue;
          const name = String(properties['name:ru'] ?? properties.name ?? '');
          const geometry = item.toGeoJSON(x, y, zoom).geometry;
          const lines = geometry.type === 'LineString' ? [geometry.coordinates]
            : geometry.type === 'MultiLineString' ? geometry.coordinates : [];
          if (isRoad) {
            for (const line of lines) {
              roads.push({ type: 'Feature', properties: { kind, name }, geometry: { type: 'LineString', coordinates: line.map(trimPosition) } });
            }
            continue;
          }
          if (geometry.type !== 'Point') continue;
          const coordinates = trimPosition(geometry.coordinates);
          if (coordinates[0] < west - paddingX || coordinates[0] > east + paddingX || coordinates[1] < south - paddingY || coordinates[1] > north + paddingY) continue;
          const owningTile = tileIndex(...geometry.coordinates);
          if (owningTile[0] !== x || owningTile[1] !== y) continue;
          const key = [kind, name, ...coordinates].join('|');
          if (seen.has(key)) continue;
          seen.add(key);
          places.push({ type: 'Feature', properties: { kind, name }, geometry: { type: 'Point', coordinates } });
        }
      }
    }));
  }

  if (roads.length < 10 || places.length === 0) throw new Error('Unexpectedly empty map around ' + zone.id);
  roads.sort((a, b) => a.geometry.coordinates[0][0] - b.geometry.coordinates[0][0] || a.geometry.coordinates[0][1] - b.geometry.coordinates[0][1]);
  places.sort((a, b) => a.geometry.coordinates[0] - b.geometry.coordinates[0] || a.geometry.coordinates[1] - b.geometry.coordinates[1]);
  const output = new URL('../data/planner/', import.meta.url);
  await mkdir(output, { recursive: true });
  await writeFile(new URL(zone.id + '.json', output), JSON.stringify({
    asOf, attribution, sourceUrl: tileJsonUrl, roads: featureCollection(roads), places: featureCollection(places),
  }) + '\n');
  console.log(zone.id, asOf, roads.length + ' road geometries, ' + places.length + ' places');
}

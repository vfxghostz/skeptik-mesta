import { crc32, deflateSync } from 'node:zlib';
import { getPlannerMap, type PlannerResult, type Position } from '../../../packages/core/src/index.js';

const size = 480;
const stride = 1 + size * 3;
const lastPixel = size - 1;
const centerPixel = Math.floor(size / 2);
const palette = ['#c084fc', '#f87171', '#22d3ee', '#a3e635', '#fb923c', '#93c5fd', '#ec4899', '#14b8a6'];
const originColor = '#fde047';
const nmPerLatitude = 111.195;
const majorRoad = /^(motorway|trunk|primary|secondary|tertiary)(?:_link)?$/;

type Pixel = [number, number];
type Color = [number, number, number];

function rgb(hex: string): Color {
  return [1, 3, 5].map(index => parseInt(hex.slice(index, index + 2), 16)) as Color;
}

function chunk(type: string, bytes: Buffer): Buffer {
  const name = Buffer.from(type, 'ascii');
  const prefix = Buffer.alloc(4);
  const checksum = Buffer.alloc(4);
  prefix.writeUInt32BE(bytes.length, 0);
  checksum.writeUInt32BE(crc32(bytes, crc32(name)), 0);
  return Buffer.concat([prefix, name, bytes, checksum]);
}

function png(pixels: Buffer): Buffer {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  header[8] = 8;
  header[9] = 2;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(pixels)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

function clip([x, y]: Pixel, [toX, toY]: Pixel): [Pixel, Pixel] | null {
  const dx = toX - x;
  const dy = toY - y;
  let from = 0;
  let to = 1;
  for (const [p, q] of [[-dx, x], [dx, lastPixel - x], [-dy, y], [dy, lastPixel - y]]) {
    if (p === 0) {
      if (q < 0) return null;
      continue;
    }
    const fraction = q / p;
    if (p < 0) from = Math.max(from, fraction);
    else to = Math.min(to, fraction);
    if (from > to) return null;
  }
  return [
    [Math.round(x + from * dx), Math.round(y + from * dy)],
    [Math.round(x + to * dx), Math.round(y + to * dy)],
  ];
}

export async function renderPlannerImage(report: PlannerResult): Promise<{
  image: { inlineData: { mimeType: 'image/png'; data: string } };
  legend: { point: string; roads: string; orientation: string; layers: { id: string; color: string; label: string }[] };
}> {
  const map = await getPlannerMap(report.zoneId);
  const pixels = Buffer.alloc(size * stride);
  const [longitude, latitude] = report.point;
  const halfLatitude = report.scaleKm / nmPerLatitude / 2;
  const halfLongitude = halfLatitude / Math.cos(latitude * Math.PI / 180);
  const project = ([lon, lat]: Position): Pixel => [
    centerPixel + (lon - longitude) * centerPixel / halfLongitude,
    centerPixel - (lat - latitude) * centerPixel / halfLatitude,
  ];

  function pixel(x: number, y: number, color: Color) {
    if (x < 0 || y < 0 || x >= size || y >= size) return;
    const index = y * stride + 1 + 3 * x;
    pixels[index] = color[0];
    pixels[index + 1] = color[1];
    pixels[index + 2] = color[2];
  }

  function dot([x, y]: Pixel, radius: number, color: Color) {
    if (x < -radius || y < -radius || x > lastPixel + radius || y > lastPixel + radius) return;
    for (let dy = -radius; dy <= radius; dy++) {
      for (let dx = -radius; dx <= radius; dx++) {
        if (dx * dx + dy * dy <= radius * radius) pixel(Math.round(x) + dx, Math.round(y) + dy, color);
      }
    }
  }

  function path(coordinates: Position[], color: Color, radius: number) {
    for (let i = 1; i < coordinates.length; i++) {
      const portion = clip(project(coordinates[i - 1]), project(coordinates[i]));
      if (!portion) continue;
      const [[x, y], [endX, endY]] = portion;
      const steps = Math.max(Math.abs(endX - x), Math.abs(endY - y), 1);
      for (let step = 0; step <= steps; step++) {
        const fraction = step / steps;
        dot([x + fraction * (endX - x), y + fraction * (endY - y)], radius, color);
      }
    }
  }

  const background = rgb('#142028');
  const grid = rgb('#23323c');
  const nearbyRoads = rgb('#5c707c');
  const arterials = rgb('#b3bec5');
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) pixel(x, y, x % 48 === 0 || y % 48 === 0 ? grid : background);
  }
  for (const feature of map.roads.features) {
    const arterial = majorRoad.test(feature.properties.kind);
    path(feature.geometry.coordinates, arterial ? arterials : nearbyRoads, arterial ? 1 : 0);
  }

  const importantFactors = new Set(report.factors.filter(factor => factor.critical).map(factor => factor.id));
  const mapLayers = report.layers
    .filter(layer => layer.features.features.length > 0)
    .sort((left, right) => Number(importantFactors.has(right.factorId ?? '')) - Number(importantFactors.has(left.factorId ?? '')))
    .slice(0, palette.length);
  const paintedLayers = mapLayers.map((layer, index) => {
    const color = palette[index];
    const ink = rgb(color);
    for (const feature of layer.features.features.slice(0, 120)) {
      const geometry = feature.geometry;
      if (geometry.type === 'Point') dot(project(geometry.coordinates), 3, ink);
      else if (geometry.type === 'LineString') path(geometry.coordinates, ink, 1);
      else for (const ring of geometry.coordinates) path(ring, ink, 1);
    }
    return { id: layer.id, color, label: layer.label };
  });
  dot([centerPixel, centerPixel], 9, background);
  dot([centerPixel, centerPixel], 7, rgb(originColor));
  dot([centerPixel, centerPixel], 2, background);

  return {
    image: { inlineData: { mimeType: 'image/png', data: png(pixels).toString('base64') } },
    legend: {
      point: `Жёлтый маркер ${originColor} в центре показывает выбранную пользователем точку.`,
      roads: 'Светлые линии — крупные дороги OpenStreetMap, серые линии — остальные дороги набора. Сетка служит ориентиром масштаба.',
      orientation: 'Север вверху.',
      layers: paintedLayers,
    },
  };
}

const groups = {
  transport: 'Остановки и станции',
  anchors: 'Точки притяжения',
  competitors: 'Объекты выбранной категории бизнеса',
};

export function parseMapContext(context, radiusM) {
  if (!context || !['osm', 'tiles', 'demo'].includes(context.source) || !Array.isArray(context.groups)) return undefined;
  const found = [];
  for (const group of Object.keys(groups)) {
    const entry = context.groups.find(candidate => candidate?.group === group);
    if (!entry || !Number.isInteger(entry.count) || entry.count < 1 || entry.count > 10000) continue;
    const { name, type, distanceM } = entry.nearest || {};
    if (!Number.isFinite(distanceM) || distanceM < 0 || distanceM > radiusM * 1.02) continue;
    const label = value => typeof value === 'string' ? value.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 100) : '';
    found.push({ group, count: entry.count, name: label(name), type: label(type), distanceM: Math.round(distanceM) });
  }
  return found.length ? { source: context.source, radiusM, groups: found } : undefined;
}

export function mapEvidence(point) {
  const context = point?.mapContext;
  if (!context) return null;
  const title = context.source === 'osm' ? 'OpenStreetMap' : context.source === 'demo' ? 'Сохранённый снимок OpenStreetMap' : 'OpenFreeMap (данные OpenStreetMap)';
  const observations = context.groups.map(({ group, count, name, type, distanceM }) => {
    const nearest = [name, type === name ? '' : type].filter(Boolean).join(', ');
    return `${groups[group]}: отмечено ${count}. Ближайший объект${nearest ? ` — ${nearest},` : ' —'} ${distanceM} м по прямой.`;
  });
  return {
    title,
    url: `https://www.openstreetmap.org/?mlat=${point.lat.toFixed(6)}&mlon=${point.lon.toFixed(6)}#map=15/${point.lat.toFixed(6)}/${point.lon.toFixed(6)}`,
    content: `В радиусе ${context.radiusM} м по данным карты. ${observations.join(' ')} Это объекты на карте и расстояния по прямой.`,
  };
}

export function trafficAssessment(promise, events = []) {
  if (!promise || !/проходим|трафик|поток|людно/i.test(promise.text)) return '';
  const mapped = (promise.mapContext?.groups || []).filter(entry => entry.group !== 'competitors').map(entry => ({
    name: entry.name || entry.type || (entry.group === 'transport' ? 'Остановка' : 'Точка притяжения'),
    distanceM: entry.distanceM,
    implication: entry.group === 'transport' ? 'даёт ориентир по доступности на транспорте' : 'может притягивать посетителей в эту часть района',
  }));
  const published = events.filter(event => event.trafficSignal && Number.isFinite(event.distanceM) && event.distanceM <= (promise.radiusM ?? 1000))
    .map(event => ({ ...event.trafficSignal, distanceM: Math.round(event.distanceM) }));
  const nearby = [...mapped, ...published].sort((a, b) => a.distanceM - b.distanceM)[0];
  if (!nearby) return '';
  return `${nearby.name} в ${nearby.distanceM} м по прямой ${nearby.implication}. Оценивайте ставку аренды без надбавки за обещанный поток у входа.`;
}

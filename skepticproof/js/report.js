/**
 * report.js — итог в одну строку и «Отчёт по точке» для печати / PDF.
 * Никаких баллов и рейтингов: только выводы, которые прямо следуют из найденных объектов.
 */

import { formatDistance, formatCoords } from './geo.js';
import { STATUS } from './verify.js';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/** Радиус «по-человечески»: 1 км, 2,5 км, 500 м. */
export function radiusLabel(m) {
  if (m < 1000) return `${Math.round(m)} м`;
  return `${String(Math.round(m / 100) / 10).replace('.', ',')} км`;
}

export function pluralRu(n, one, few, many) {
  const n10 = n % 10;
  const n100 = n % 100;
  if (n10 === 1 && n100 !== 11) return one;
  if (n10 >= 2 && n10 <= 4 && (n100 < 12 || n100 > 14)) return few;
  return many;
}

/** Пороги, по которым строится итог. Вынесены отдельно, чтобы их было видно и легко поменять. */
export const SUMMARY_RULES = {
  // конкурентов на км² — так итог одинаково честен для радиуса 500 м и 2,5 км
  competitionLow: 1,
  competitionHigh: 3.2,
  // расстояние до ближайшей остановки
  transportGood: 400,
  transportOk: 800,
};

/**
 * Итог по найденным объектам.
 * @returns {{ level: 'good'|'mid'|'bad'|'risk'|'none', text: string }[]}
 */
export function buildSummary(places, { category, radius, source }) {
  const competitors = places.filter((p) => p.group === 'competitors');
  const stops = places.filter((p) => p.group === 'transport').sort((a, b) => a.distance - b.distance);
  const construction = places.filter((p) => p.group === 'construction').sort((a, b) => a.distance - b.distance);
  const parts = [];

  const n = competitors.length;
  const nouns = category?.nouns || ['конкурент', 'конкурента', 'конкурентов'];
  const where = `в ${radiusLabel(radius)}`;
  const areaKm2 = Math.PI * (radius / 1000) ** 2;
  const density = n / areaKm2;
  if (n === 0) {
    parts.push({ level: 'none', text: `Конкуренты на карте не найдены ${where}` });
  } else {
    const what = `${n} ${pluralRu(n, ...nouns)} ${where}`;
    if (density <= SUMMARY_RULES.competitionLow) parts.push({ level: 'good', text: `Конкуренция низкая: ${what}` });
    else if (density <= SUMMARY_RULES.competitionHigh) parts.push({ level: 'mid', text: `Конкуренция средняя: ${what}` });
    else parts.push({ level: 'bad', text: `Конкуренция высокая: ${what}` });
  }

  const stop = stops[0];
  if (!stop) parts.push({ level: 'none', text: `Остановки на карте не найдены ${where}` });
  else if (stop.distance <= SUMMARY_RULES.transportGood) parts.push({ level: 'good', text: `Транспорт хороший: остановка в ${formatDistance(stop.distance)}` });
  else if (stop.distance <= SUMMARY_RULES.transportOk) parts.push({ level: 'mid', text: `Транспорт средний: остановка в ${formatDistance(stop.distance)}` });
  else parts.push({ level: 'bad', text: `Транспорт далеко: остановка в ${formatDistance(stop.distance)}` });

  if (construction.length) parts.push({ level: 'risk', text: `Риск: стройка в ${formatDistance(construction[0].distance)}` });
  else if (source === 'tiles') parts.push({ level: 'none', text: 'Стройки: данные недоступны' });
  else parts.push({ level: 'none', text: 'Стройки на карте не отмечены' });

  return parts;
}

export function summaryText(parts) {
  return parts.map((p) => `${p.text}.`).join(' ');
}

// ═══════════════════════════════════════════════════════════════════════════
// Отчёт по точке
// ═══════════════════════════════════════════════════════════════════════════

function verdictHtml(result) {
  if (!result) return '';
  const st = STATUS[result.overall?.status] || STATUS.insufficient;
  const claims = (result.claims || []).map((c) => {
    const s = STATUS[c.status] || STATUS.insufficient;
    const refs = (c.sourceIds || []).map((id) => `[${esc(id)}]`).join(' ');
    return `<li><b class="v v-${s.tone}">${esc(s.short)}</b> ${esc(c.text || '')}${c.explanation ? ` — <span class="muted">${esc(c.explanation)}</span>` : ''} ${refs}</li>`;
  }).join('');
  const sources = (result.sources || []).map((s) => `<li>[${esc(s.id)}] ${esc(s.title || s.url)}<br><span class="url">${esc(s.url)}</span></li>`).join('');
  return `
    <p><b class="v v-${st.tone}">${esc(st.label)}</b> ${esc(result.summary || '')}</p>
    ${result.overall?.explanation ? `<p class="muted">${esc(result.overall.explanation)}</p>` : ''}
    ${claims ? `<ul class="claims">${claims}</ul>` : ''}
    ${sources ? `<p class="label">Источники</p><ol class="sources">${sources}</ol>` : ''}
    <p class="muted small">Проверено ${esc(new Date(result.checkedAt || Date.now()).toLocaleString('ru-RU'))}.</p>`;
}

function table(rows, empty) {
  if (!rows.length) return `<p class="muted">${esc(empty)}</p>`;
  return `<table><thead><tr><th>Название</th><th>Тип</th><th>Адрес</th><th class="r">Расстояние</th></tr></thead><tbody>${rows.map((p) => `
    <tr><td>${esc(p.displayName)}</td><td>${esc(p.type)}</td><td>${esc(p.address || '—')}</td><td class="r">${esc(formatDistance(p.distance))}</td></tr>`).join('')}</tbody></table>`;
}

/**
 * Полный HTML отчёта. Открывается в отдельном окне и печатается в PDF средствами браузера:
 * так кириллица, ссылки и таблицы выглядят правильно без сторонних библиотек.
 */
export function buildReportHtml({ city, point, category, radius, places, analysis, summary, promise, area, mapImage, pageUrl }) {
  const allCompetitors = places.filter((p) => p.group === 'competitors');
  const competitors = allCompetitors.filter((p) => !p.unnamed);
  const stops = places.filter((p) => p.group === 'transport');
  const anchors = places.filter((p) => p.group === 'anchors' && !p.unnamed);
  const construction = places.filter((p) => p.group === 'construction');
  const sourceName = analysis.source === 'demo' ? 'сохранённый снимок OpenStreetMap'
    : analysis.source === 'tiles' ? 'данные карты OpenFreeMap (OpenStreetMap)' : 'OpenStreetMap';
  const made = new Date().toLocaleString('ru-RU', { dateStyle: 'long', timeStyle: 'short' });
  const dataDate = new Date(analysis.capturedAt || analysis.at).toLocaleString('ru-RU', { dateStyle: 'long', timeStyle: 'short' });

  return `<!DOCTYPE html>
<html lang="ru"><head><meta charset="UTF-8">
<title>Отчёт по точке — ${esc(point.address || formatCoords(point.lat, point.lng))}</title>
<style>
  @page { size: A4; margin: 16mm 14mm; }
  * { box-sizing: border-box; }
  body { font-family: 'Golos Text', 'Segoe UI', Roboto, Arial, sans-serif; color: #1d2421; font-size: 11pt; line-height: 1.45; margin: 0; padding: 24px; max-width: 820px; margin-inline: auto; }
  header { border-bottom: 2px solid #1d2421; padding-bottom: 10px; margin-bottom: 16px; display: flex; justify-content: space-between; gap: 16px; align-items: flex-end; }
  .brand { font-weight: 700; font-size: 10pt; color: #2747d4; }
  h1 { font-size: 20pt; margin: 2px 0 0; line-height: 1.15; }
  h2 { font-size: 13pt; margin: 22px 0 8px; break-after: avoid; }
  .meta { font-size: 9.5pt; color: #4f5954; text-align: right; }
  dl { display: grid; grid-template-columns: 150px 1fr; gap: 3px 12px; margin: 0; }
  dt { color: #4f5954; } dd { margin: 0; }
  .summary { border: 1.5px solid #1d2421; border-radius: 8px; padding: 12px 14px; font-size: 12pt; font-weight: 600; margin: 14px 0; }
  .summary span { display: inline; }
  .s-good { color: #1e7a4c; } .s-mid { color: #8a5a00; } .s-bad, .s-risk { color: #b3261e; } .s-none { color: #5f6b66; }
  .map { width: 100%; max-height: 340px; object-fit: cover; border-radius: 6px; border: 1px solid #dcdfdb; margin-top: 10px; }
  table { width: 100%; border-collapse: collapse; font-size: 9.5pt; }
  th, td { text-align: left; padding: 5px 6px; border-bottom: 1px solid #e9ebe8; vertical-align: top; }
  th { color: #4f5954; font-weight: 600; border-bottom-color: #1d2421; }
  .r { text-align: right; white-space: nowrap; }
  tr { break-inside: avoid; }
  .v { font-size: 9pt; padding: 1px 6px; border-radius: 4px; white-space: nowrap; }
  .v-ok { background: #e5f3ec; color: #1e7a4c; } .v-partial { background: #fbf1d9; color: #8a5a00; }
  .v-bad { background: #fbe9e7; color: #b3261e; } .v-muted { background: #eef0ee; color: #5f6b66; }
  .claims { padding-left: 18px; } .claims li { margin-bottom: 4px; }
  .sources { font-size: 9pt; padding-left: 20px; } .url { color: #2747d4; word-break: break-all; }
  .label { font-weight: 600; margin: 10px 0 4px; }
  .muted { color: #5f6b66; } .small { font-size: 9pt; }
  .quote { font-family: 'PT Serif', Georgia, serif; font-size: 12pt; border-left: 3px solid #2747d4; padding-left: 10px; margin: 6px 0 10px; }
  footer { margin-top: 26px; padding-top: 10px; border-top: 1px solid #dcdfdb; font-size: 8.5pt; color: #5f6b66; }
  .toolbar { position: sticky; top: 0; background: #2747d4; color: #fff; padding: 10px 14px; border-radius: 8px; margin-bottom: 18px; display: flex; gap: 12px; align-items: center; justify-content: space-between; }
  .toolbar button { font: inherit; font-weight: 600; background: #fff; color: #2747d4; border: 0; border-radius: 6px; padding: 7px 14px; cursor: pointer; }
  @media print { body { padding: 0; } .toolbar { display: none; } }
</style></head>
<body>
<div class="toolbar"><span>Нажмите «Сохранить в PDF» и в окне печати выберите принтер «Сохранить как PDF».</span><button type="button" onclick="window.print()">Сохранить в PDF</button></div>
<header>
  <div><div class="brand">SkepticProof</div><h1>Отчёт по точке</h1></div>
  <div class="meta">Сформирован ${esc(made)}<br>${esc(city.name)}</div>
</header>

<dl>
  <dt>Адрес</dt><dd>${esc(point.address || 'Адрес не определён')}${point.district ? `, ${esc(point.district)}` : ''}</dd>
  <dt>Координаты</dt><dd>${esc(formatCoords(point.lat, point.lng))}</dd>
  <dt>Вид бизнеса</dt><dd>${esc(category?.label || '—')}</dd>
  <dt>Радиус анализа</dt><dd>${esc(radiusLabel(radius))}</dd>
  <dt>Источник данных</dt><dd>${esc(sourceName)}, состояние на ${esc(dataDate)}</dd>
</dl>

<div class="summary">${summary.map((p) => `<span class="s-${p.level}">${esc(p.text)}.</span>`).join(' ')}</div>
${mapImage ? `<img class="map" src="${mapImage}" alt="Карта зоны анализа">` : ''}

${promise?.result ? `<h2>Проверка обещания</h2><p class="quote">«${esc(promise.text)}»</p>${verdictHtml(promise.result)}` : ''}

<h2>Конкуренты: ${allCompetitors.length}</h2>
${allCompetitors.length > competitors.length || competitors.length > 15 ? `<p class="muted small">В таблице ${Math.min(competitors.length, 15)} ближайших с названием${allCompetitors.length > competitors.length ? `; ещё ${allCompetitors.length - competitors.length} отмечены на карте без названия` : ''}.</p>` : ''}
${table(competitors.slice(0, 15), 'Именованных конкурентов в зоне не найдено.')}

<h2>Транспорт: ${stops.length}</h2>
${table(stops.slice(0, 8), 'Остановок в зоне не найдено.')}

<h2>Стройки и ремонт: ${construction.length}</h2>
${table(construction.slice(0, 8), analysis.source === 'tiles' ? 'Нет данных: сервер OpenStreetMap был перегружен.' : 'В зоне не отмечено.')}

<h2>Точки притяжения: ${anchors.length}</h2>
${table(anchors.slice(0, 10), 'Не найдено.')}

${area?.result ? `<h2>Планы развития района</h2>${verdictHtml(area.result)}` : ''}

<footer>
  <p>Как читать отчёт. Итог строится только из объектов OpenStreetMap в радиусе ${esc(radiusLabel(radius))}, без оценок и баллов.
  Конкуренция «высокая» — больше ${String(SUMMARY_RULES.competitionHigh).replace('.', ',')} конкурента на км², «низкая» — не больше ${SUMMARY_RULES.competitionLow}.
  Транспорт «хороший» — остановка ближе ${SUMMARY_RULES.transportGood} м.</p>
  <p>OpenStreetMap заполняют люди: новое заведение может ещё не появиться на карте, закрытое — ещё не исчезнуть. Выводы AI-проверки опираются только на перечисленные источники.
  Отчёт не заменяет выписку из реестра, разрешительные документы и личный осмотр помещения.</p>
  <p>Данные мест © участники OpenStreetMap, лицензия ODbL.${pageUrl ? ` Открыть точку на сайте: ${esc(pageUrl)}` : ''}</p>
</footer>
</body></html>`;
}

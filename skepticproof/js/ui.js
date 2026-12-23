/**
 * ui.js — вспомогательные функции отрисовки. Весь пользовательский и внешний
 * текст экранируется: данные OSM и ответы AI — это недоверенный ввод.
 */

import { STATUS } from './verify.js';

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

export function esc(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** Разрешаем только http(s)-ссылки. */
export function safeUrl(url) {
  try {
    const u = new URL(url);
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.href : '';
  } catch {
    return '';
  }
}

export function hostOf(url) {
  try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return ''; }
}

const dateFmt = new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'long', year: 'numeric' });
const dateTimeFmt = new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });

export function fmtDate(iso, withTime = false) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return (withTime ? dateTimeFmt : dateFmt).format(d);
}

export function plural(n, one, few, many) {
  const m10 = n % 10;
  const m100 = n % 100;
  if (m10 === 1 && m100 !== 11) return one;
  if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return few;
  return many;
}

export function statusTag(status, { long = false } = {}) {
  const s = STATUS[status] || STATUS.insufficient;
  return `<span class="verdict verdict-${s.tone}">${esc(long ? s.label : s.short)}</span>`;
}

/** Номер сноски на источник. */
function footnotes(ids, sourcesById) {
  const valid = (ids || []).filter((id) => sourcesById.has(id));
  if (!valid.length) return '';
  return `<span class="fn-list">${valid.map((id) => `<button type="button" class="fn" data-source="${id}" aria-label="Источник ${id}">${id}</button>`).join('')}</span>`;
}

/** Отрисовка результата AI-проверки (вкладка «Проверка»). */
export function renderVerification(result) {
  const sourcesById = new Map((result.sources || []).map((s) => [s.id, s]));
  const claims = result.claims || [];
  const overall = result.overall || {};
  const businessReview = result.mode === 'promise' || result.mode === 'area';

  const notes = (result.notes || []).map((n) => `<p class="notice">${esc(n)}</p>`).join('');

  const claimRows = claims.map((c) => `
    <li class="claim claim-${(STATUS[c.status] || STATUS.insufficient).tone}">
      <div class="claim-head">
        ${statusTag(c.status)}
        ${footnotes(c.sourceIds, sourcesById)}
      </div>
      <p class="claim-text">${esc(c.text)}</p>
      ${c.explanation ? `<p class="claim-why">${esc(c.explanation)}</p>` : ''}
      ${!c.sourceIds?.length && (c.status === 'confirmed' || c.status === 'partial')
        ? '<p class="claim-flag">Для вывода не указан источник.</p>' : ''}
    </li>`).join('');

  const list = (title, items, cls) => (items && items.length
    ? `<div class="check-block ${cls}"><h4>${esc(title)}</h4><ul>${items.map((i) => `<li>${esc(i)}</li>`).join('')}</ul></div>`
    : '');

  return `
    <div class="check-result">
      <div class="overall overall-${(STATUS[overall.status] || STATUS.insufficient).tone}">
        <div class="overall-row">${statusTag(overall.status, { long: true })}<span class="check-date">Проверено ${esc(fmtDate(result.checkedAt, true))}</span></div>
        ${result.summary ? `<p class="overall-summary">${esc(result.summary)}</p>` : ''}
        ${overall.explanation && overall.explanation !== result.summary ? `<p class="overall-why">${esc(overall.explanation)}</p>` : ''}
      </div>
      ${notes}
      <h3 class="block-title">Утверждения <span class="muted">${claims.length}</span></h3>
      <ol class="claims">${claimRows || '<li class="muted">Нет утверждений для показа.</li>'}</ol>
      ${list('Противоречия', result.contradictions, 'block-bad')}
      ${businessReview && result.gaps?.length
        ? `<details class="area-sources"><summary>Границы оценки</summary>${list('Каких данных не хватает', result.gaps, 'block-gap')}</details>`
        : list('Чего не хватает для вывода', result.gaps, 'block-gap')}
      <p class="ai-disclaimer">${result.searchProvider === 'catalog'
        ? (result.model ? 'Оценка Gemini по доступным материалам карты и каталога.' : 'Оценка по доступным материалам карты и каталога.')
        : `Оценка Gemini по материалам в разделе «Источники».`}</p>
    </div>`;
}

const SOURCE_TYPE_ORDER = ['official', 'government', 'media', 'reference', 'encyclopedia', 'business', 'social', 'other'];

export function renderSources(result) {
  const sources = (result?.sources || []).slice().sort((a, b) => SOURCE_TYPE_ORDER.indexOf(a.type) - SOURCE_TYPE_ORDER.indexOf(b.type) || a.id - b.id);
  if (!sources.length) {
    return `<div class="empty"><p>${result ? 'Поиск не вернул источников для этой проверки. Выводы без источников нельзя считать подтверждёнными.' : 'Источники появятся после проверки.'}</p></div>`;
  }
  const queries = (result.searchQueries || []).length
    ? `<p class="hint">Запросы, которые выполнила модель: ${result.searchQueries.map((q) => `«${esc(q)}»`).join(', ')}</p>` : '';
  return `
    ${queries}
    <ol class="sources">
      ${sources.map((s) => {
        const url = safeUrl(s.url);
        const usedIn = (result.claims || []).map((c, i) => ((c.sourceIds || []).includes(s.id) ? i + 1 : 0)).filter(Boolean);
        return `
        <li class="source" id="src-${s.id}">
          <span class="source-num">${s.id}</span>
          <div class="source-main">
            <p class="source-title">${url ? `<a href="${esc(url)}" target="_blank" rel="noopener noreferrer">${esc(s.title || s.domain || url)}</a>` : esc(s.title || 'Источник')}</p>
            <p class="source-meta">${esc(s.domain || hostOf(url))} · ${esc(s.typeLabel || 'Тип не определён')}${s.resolved === false ? ' · адрес через переадресацию Google' : ''}</p>
            ${usedIn.length ? `<p class="source-meta">Подкрепляет ${usedIn.length > 1 ? 'утверждения' : 'утверждение'} № ${usedIn.join(', ')}</p>` : ''}
            ${s.supports?.length ? `<div class="source-supports"><p class="label-sm">Утверждения, которые опираются на этот источник:</p>${s.supports.slice(0, 3).map((t) => `<blockquote>${esc(t)}</blockquote>`).join('')}</div>` : ''}
            ${!usedIn.length && !s.supports?.length ? '<p class="source-meta">Найден при поиске, но не привязан к конкретному выводу.</p>' : ''}
            <p class="source-meta">Дата публикации: не определена автоматически · Дата проверки: ${esc(fmtDate(result.checkedAt))}</p>
          </div>
        </li>`;
      }).join('')}
    </ol>`;
}

export function renderDataSources() {
  const rows = [
    ['OpenStreetMap', 'Все места, адреса, границы городов', 'ODbL 1.0, обязательна атрибуция', 'https://www.openstreetmap.org/copyright'],
    ['Overpass API', 'Запросы к данным OSM в реальном времени', 'Открытый сервис, мягкие лимиты', 'https://wiki.openstreetmap.org/wiki/Overpass_API'],
    ['Photon (komoot)', 'Подсказки при вводе в поиске', 'Данные OSM, честное использование', 'https://photon.komoot.io'],
    ['Nominatim', 'Поиск по Enter и адрес точки', 'Не более 1 запроса в секунду, без автоподсказок', 'https://operations.osmfoundation.org/policies/nominatim/'],
    ['OpenFreeMap', 'Векторная подложка карты', 'Бесплатно, без ключа, © OpenMapTiles', 'https://openfreemap.org'],
    ['Esri World Imagery', 'Спутниковые снимки', 'С атрибуцией Esri', 'https://www.esri.com/en-us/legal/terms/full-master-agreement'],
    ['Wikidata', 'Независимая сверка координат и названия', 'CC0', 'https://www.wikidata.org'],
    ['Gemini API', 'Разбор утверждений по найденным страницам', 'Через наш сервер, ключ не попадает в браузер', 'https://ai.google.dev/gemini-api/docs'],
    ['Tavily Search API', 'Поиск страниц-источников в интернете', 'Через наш сервер, ключ не попадает в браузер', 'https://docs.tavily.com/'],
  ];
  return `
    <p class="prose">Прошлая версия показывала объекты из файла, заполненного вручную: часть названий, координат и ссылок не соответствовала реальности (например, «ТРЦ Saya Park» и участок «LRT Алматы» с вымышленными сроками). Теперь заранее записанных объектов нет: всё загружается из открытых источников в момент запроса.</p>
    <table class="table">
      <thead><tr><th scope="col">Источник</th><th scope="col">Для чего</th><th scope="col">Условия</th></tr></thead>
      <tbody>${rows.map(([n, what, lic, url]) => `<tr><td><a href="${url}" target="_blank" rel="noopener">${n}</a></td><td>${what}</td><td>${lic}</td></tr>`).join('')}</tbody>
    </table>`;
}

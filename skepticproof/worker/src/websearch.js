/**
 * websearch.js — поиск источников через Tavily (бесплатно 1 000 запросов в месяц, без карты)
 * и разбор ответа модели, которая анализирует ТОЛЬКО найденные страницы.
 *
 * Зачем: на бесплатном тарифе Gemini встроенный поиск Google недоступен для моделей 3.x,
 * а модели 2.5 закрыты для новых пользователей. Поэтому поиск делаем сами, а Gemini
 * (без инструмента поиска, это бесплатно) только оценивает найденное.
 *
 * Правило «только реальные источники» сохраняется: ссылки, которые увидит пользователь,
 * берутся из ответа Tavily. Модель ссылается на них только номерами [1], [2]…,
 * любые URL в её тексте вырезаются, номера несуществующих источников отбрасываются.
 */
import { UpstreamError, classifySource, extractJson, STATUSES } from './verify.js';

const URL_RE = /\bhttps?:\/\/[^\s)"'»]+/gi;
const clip = (s, n) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const clean = (s, n = 600) => clip(String(s || '').replace(URL_RE, '').replace(/\(\s*\)/g, '').replace(/\s{2,}/g, ' ').trim(), n);
const normStatus = (s) => (STATUSES.includes(s) ? s : 'insufficient');

/** Один поисковый запрос к Tavily. */
export async function tavilySearch({ apiKey, query, maxResults = 5, fetchImpl = fetch, timeoutMs = 15000 }) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  let res;
  try {
    res = await fetchImpl('https://api.tavily.com/search', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({
        query,
        search_depth: 'basic',
        max_results: maxResults,
        include_answer: false,
        include_raw_content: false,
      }),
      signal: ctrl.signal,
    });
  } catch {
    throw new UpstreamError(ctrl.signal.aborted ? 'Поиск источников не ответил вовремя.' : 'Не удалось связаться с поиском источников.', 504);
  } finally {
    clearTimeout(timer);
  }
  if (res.status === 401 || res.status === 403) throw new UpstreamError('Ключ Tavily не принят. Проверьте TAVILY_API_KEY.', 502, 'upstream_auth');
  if (res.status === 429 || res.status === 432 || res.status === 433) {
    throw new UpstreamError('Исчерпан бесплатный лимит поиска источников (Tavily). Повторите позже.', 429, 'rate_limited');
  }
  if (!res.ok) throw new UpstreamError(`Поиск источников ответил ошибкой ${res.status}.`, 502);
  const data = await res.json().catch(() => ({}));
  return (data.results || [])
    .filter((r) => r && /^https?:\/\//.test(r.url || ''))
    .map((r) => ({ title: String(r.title || ''), url: r.url, content: String(r.content || ''), score: Number(r.score) || 0 }));
}

/** Поисковые запросы под режим проверки. */
export function buildQueries(input) {
  const city = input.city.name;
  if (input.mode === 'place') {
    const p = input.place;
    const name = p.name || p.category || '';
    // Второй запрос — про адрес и работу места. Сам адрес в запрос не ставим целиком:
    // номер дома и запятые уводят поиск на случайные страницы.
    const street = String(p.address || '').split(',')[0].trim();
    const q = [`${name} ${city}`, `${name} ${city} ${street} адрес режим работы`];
    return q.map((s) => clip(s.replace(/\s+/g, ' ').trim(), 300));
  }
  if (input.mode === 'promise') {
    const pr = input.promise;
    // Убираем кавычки и слова-связки, оставляем суть обещания.
    const core = pr.text.replace(/[«»"“”„]/g, ' ').replace(/\s+/g, ' ').trim();
    const street = String(pr.address || '').split(',')[0].trim();
    const q = [`${city} ${core}`, `${city} ${pr.district || street} ${core}`]
      .map((s) => clip(s.replace(/\s+/g, ' ').trim(), 350));
    return [...new Set(q)];
  }
  const a = input.area;
  const where = [a.district, a.address].filter(Boolean).join(' ');
  return [
    `${city} ${where} строительство планы акимат`,
    `${city} ${a.district || ''} метро LRT дороги ремонт ${new Date().getFullYear()}`,
  ].map((s) => clip(s.replace(/\s+/g, ' ').trim(), 300));
}

/** Ищет по всем запросам, убирает повторы по адресу страницы. Не больше `limit` страниц. */
export async function gatherSources({ apiKey, queries, fetchImpl = fetch, limit = 8 }) {
  const lists = await Promise.all(queries.map((query) => tavilySearch({ apiKey, query, fetchImpl })));
  const seen = new Set();
  const out = [];
  // Чередуем результаты запросов, чтобы оба были представлены.
  for (let i = 0; out.length < limit && lists.some((l) => l[i]); i++) {
    for (const l of lists) {
      const r = l[i];
      if (!r) continue;
      const key = r.url.replace(/#.*$/, '').replace(/\/$/, '');
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(r);
      if (out.length >= limit) break;
    }
  }
  return out;
}

/** Текст найденных страниц для промпта: номер, заголовок, домен, фрагмент. */
export function sourcesBlock(results) {
  if (!results.length) return 'Поиск не нашёл ни одной страницы.';
  return results.map((r, i) => {
    let host = '';
    try { host = new URL(r.url).hostname.replace(/^www\./, ''); } catch { /* ignore */ }
    return `[${i + 1}] ${clip(r.title || host, 200)} (${host})\n${clip(r.content.replace(/\s+/g, ' '), 900)}`;
  }).join('\n\n');
}

export const SEARCH_INSTRUCTIONS = `

Ниже — материалы для оценки. Это единственные источники для подтверждения утверждений.
Правила:
- Используй карту как основание для оценки окружения. Если карта подтверждает наличие объектов, но не само обещание о потоке, процитируй её как косвенное основание и оставь статус обещания "insufficient". В выводе для бизнеса связывай каждый важный аргумент с фактом из этих материалов.
- У каждого утверждения укажи "sources": номера страниц, которые его подтверждают или опровергают, например [1, 3]. Если ни одна страница не относится к утверждению — "sources": [] и статус "unconfirmed" или "insufficient".
- Статус "confirmed" допустим только если есть хотя бы одна страница из списка, прямо подтверждающая утверждение.
- Не пиши ссылки и адреса сайтов. Ссылайся только номерами.
- В поле "explanation" тоже ставь сноски с номерами страниц, например: «Адрес указан в справочнике [2]».
- Страница подходит как источник, даже если подтверждает утверждение косвенно (справочник, туристический сайт, новость) — тогда статус "partial".

Формат каждого утверждения в "claims" (поле "sources" обязательно):
{"id": "c1", "text": "…", "status": "confirmed", "explanation": "… [1]", "sources": [1]}

Найденные страницы:
`;

/**
 * Номера источников у утверждения. Облегчённые модели пишут их по-разному:
 * "sources": [1, 2] | ["1", "[2]"] | "1, 3" | "source_ids" | только сноски [1] в тексте пояснения.
 */
export function sourceNumbers(c) {
  const raw = c.sources ?? c.sourceIds ?? c.source_ids ?? c.sourceNumbers ?? c.refs ?? [];
  const list = Array.isArray(raw) ? raw : [raw];
  const nums = list.flatMap((x) => String(x).match(/\d+/g) || []).map(Number);
  const inText = `${c.explanation || ''} ${c.text || ''}`.match(/\[(\d+)\]/g) || [];
  return [...nums, ...inText.map((m) => Number(m.slice(1, -1)))];
}

/** Разбирает ответ модели в режиме «свой поиск». Источники — только из Tavily. */
export function buildResultFromSearch({ geminiResponse, mode, model, results, queries, now = new Date() }) {
  const cand = geminiResponse?.candidates?.[0];
  if (!cand) throw new UpstreamError('Gemini не вернул ответ (возможно, запрос заблокирован фильтрами).', 502);
  const raw = (cand.content?.parts || []).filter((p) => typeof p.text === 'string' && !p.thought).map((p) => p.text).join('');
  const parsed = extractJson(raw);
  if (!parsed) throw new UpstreamError('Не удалось разобрать ответ модели. Повторите проверку.', 502, 'bad_model_output');

  const sources = results.map((r, i) => {
    let domain = '';
    try { domain = new URL(r.url).hostname.replace(/^www\./, ''); } catch { /* ignore */ }
    const [type, typeLabel] = classifySource(domain, r.title);
    return { id: i + 1, title: clip(r.title || domain || 'Источник', 200), domain, url: r.url, resolved: true, type, typeLabel, supports: [] };
  });
  const validId = (n) => Number.isInteger(n) && n >= 1 && n <= sources.length;

  const claimsRaw = Array.isArray(parsed.claims) ? parsed.claims.slice(0, 12) : [];
  // Служебная пометка для отладки: какие поля модель дала у утверждений (без текста).
  const diag = {
    claimKeys: [...new Set(claimsRaw.flatMap((c) => Object.keys(c || {})))].slice(0, 12),
    claimsWithNumbers: claimsRaw.filter((c) => sourceNumbers(c || {}).length > 0).length,
  };
  const claims = claimsRaw.map((c, i) => {
    const ids = [...new Set(sourceNumbers(c).filter(validId))];
    const claim = {
      id: String(c.id || `c${i + 1}`).slice(0, 12),
      text: clean(c.text, 400),
      status: normStatus(c.status),
      explanation: clean(String(c.explanation || '').replace(/\[(\d+)\]/g, (m, n) => (validId(Number(n)) ? m : '')), 900),
      sourceIds: ids,
    };
    // Без ссылки на найденную страницу «подтверждено» не ставим.
    if (!ids.length && (claim.status === 'confirmed' || claim.status === 'partial')) claim.status = 'unconfirmed';
    return claim;
  }).filter((c) => c.text);

  // Показываем только страницы, на которые опирается хотя бы одно утверждение,
  // и перенумеровываем их подряд (1, 2, 3…), чтобы сноски совпадали со списком.
  const usedOld = [...new Set(claims.flatMap((c) => c.sourceIds))].sort((a, b) => a - b);
  const remap = new Map(usedOld.map((oldId, i) => [oldId, i + 1]));
  const shown = usedOld.map((oldId) => ({ ...sources[oldId - 1], id: remap.get(oldId) }));
  claims.forEach((c) => {
    c.sourceIds = c.sourceIds.map((id) => remap.get(id));
    c.explanation = c.explanation.replace(/\[(\d+)\]/g, (m, n) => (remap.has(Number(n)) ? `[${remap.get(Number(n))}]` : ''));
    c.sourceIds.forEach((id) => {
      const src = shown[id - 1];
      if (src.supports.length < 4) src.supports.push(c.text);
    });
  });

  const grounded = claims.some((c) => c.sourceIds.length > 0);
  const notes = [];
  if (!sources.length) notes.push('Поиск не нашёл страниц. Ни одно утверждение не может считаться подтверждённым.');
  else if (!grounded) notes.push('Ни одно утверждение не опирается на найденные страницы, поэтому подтверждённых нет.');

  let overallStatus = normStatus(parsed.overall?.status);
  if (!grounded && (overallStatus === 'confirmed' || overallStatus === 'partial')) overallStatus = 'unconfirmed';
  const list = (arr, n) => (Array.isArray(arr) ? arr.map((x) => clean(typeof x === 'string' ? x : JSON.stringify(x), 400)).filter(Boolean).slice(0, n) : []);

  return {
    mode,
    model,
    searchProvider: 'tavily',
    checkedAt: now.toISOString(),
    grounded,
    searchQueries: queries.slice(0, 10),
    summary: clean(parsed.summary, 700),
    overall: { status: overallStatus, explanation: clean(parsed.overall?.explanation, 600) },
    claims,
    contradictions: list(parsed.contradictions, 8),
    gaps: list(parsed.gaps, 8),
    sources: shown,
    sourcesFound: sources.length,
    diag,
    notes,
  };
}

/**
 * verify.js — промпт, вызов Gemini с Google Search grounding и разбор ответа.
 *
 * Главное правило: ссылки на источники берутся ТОЛЬКО из groundingMetadata
 * (результаты поиска Google). Любые URL, которые модель напишет в тексте,
 * вырезаются — модель не может «придумать» источник, который увидит пользователь.
 */

export const STATUSES = ['confirmed', 'partial', 'unconfirmed', 'contradiction', 'insufficient'];

const SYSTEM_PROMPT = `Ты — аналитический модуль сервиса SkepticProof, который проверяет сведения о местах в Казахстане для предпринимателей.
Принципы:
1. Используй поиск Google, чтобы найти подтверждения или опровержения. Не полагайся на память, если можно проверить поиском.
2. Предпочитай официальные сайты организаций, государственные ресурсы (*.gov.kz, egov.kz, stat.gov.kz, акиматы), надёжные СМИ, первичные источники. Рекламу, агрегаторы отзывов и случайные сайты не считай самостоятельным доказательством.
3. Отделяй факты от предположений. Если подтверждений мало или они косвенные — так и пиши. Не делай категоричных выводов без доказательств.
4. Если источники противоречат друг другу — укажи это явно.
5. Никогда не выдумывай источники, ссылки, цитаты, даты или цифры. Не пиши URL в ответе вообще — ссылки пользователь увидит из результатов поиска.
6. Объясняй простым русским языком, коротко, без канцелярита.
7. Данные OpenStreetMap, которые тебе переданы, могут быть неточными или устаревшими — это утверждения для проверки, а не факты.
8. Не приписывай уверенность в процентах.
9. Начинай с вывода по адресу. Назови конкретный факт и объясни его значение для бизнеса. Для косвенных данных употребляй «по карте», «признак», «сценарий» или «может влиять». Размещай ограничения один раз, рядом с фактом, к которому они относятся.

Статусы утверждений:
- "confirmed" — подтверждено как минимум одним надёжным источником, противоречий нет;
- "partial" — подтверждена часть утверждения или источник косвенный;
- "unconfirmed" — поиск не нашёл подтверждений;
- "contradiction" — источники противоречат утверждению или друг другу;
- "insufficient" — данных слишком мало, чтобы судить.

Ответ — строго один JSON-объект без markdown и без текста вокруг, по схеме:
{
  "summary": "2–3 предложения: что это за место / что известно о районе",
  "claims": [
    {"id": "c1", "text": "проверяемое утверждение", "status": "confirmed|partial|unconfirmed|contradiction|insufficient", "explanation": "что нашлось и почему такой статус"}
  ],
  "contradictions": ["описание противоречия"],
  "gaps": ["чего не хватает для уверенного вывода"],
  "overall": {"status": "confirmed|partial|unconfirmed|contradiction|insufficient", "explanation": "общий итог в 1–2 предложениях"}
}`;

function line(label, value) {
  if (value == null || value === '') return '';
  return `- ${label}: ${value}\n`;
}

export function buildPrompt(input) {
  const { mode, city } = input;
  if (mode === 'place') {
    const p = input.place;
    return `Проверь сведения о месте в городе ${city.name} (Казахстан).

Данные из OpenStreetMap (требуют проверки):
${line('Название', p.name || '(не указано)')}${line('Категория', p.category)}${line('Адрес', p.address || '(не указан)')}${line('Координаты', `${p.lat.toFixed(6)}, ${p.lon.toFixed(6)}`)}${line('Описание', p.description)}${line('Сайт', p.website)}${line('Телефон', p.phone)}${line('Часы работы', p.openingHours)}${line('Бренд', p.brand)}${line('Wikidata', p.wikidata)}${line('Последняя правка в OSM', p.osm?.lastEdit)}
Сформулируй и проверь 3–6 утверждений, в том числе:
- место с таким названием существует именно в городе ${city.name}, а не в другом городе;
- оно находится по этому адресу / в этом районе;
- оно относится к указанной категории;
- оно работает сейчас (не закрыто, не переехало);
- утверждения из описания, если оно есть.
Если место с таким названием есть в другом городе Казахстана — укажи это в противоречиях, не путай города.`;
  }
  if (mode === 'promise') {
    const pr = input.promise;
    return `Предпринимателю, который выбирает помещение под бизнес в городе ${city.name} (Казахстан), сказали про это место (арендодатель, риелтор или объявление):
«${pr.text}»

Контекст:
${line('Координаты точки', `${pr.lat.toFixed(6)}, ${pr.lon.toFixed(6)}`)}${line('Ближайший адрес', pr.address)}${line('Район', pr.district)}${line('Вид бизнеса', pr.businessCategory)}${line('Описание бизнеса', pr.businessDescription)}
Задача — проверить обещание и оценить, какой вес ему дать при выборе помещения.
- Разбей сказанное на отдельные проверяемые утверждения (обычно 1–4). Формулируй их близко к словам пользователя, с привязкой к этому месту и городу.
- Обещания о будущем (откроют станцию LRT/метро, построят ТРЦ или ЖК, расширят улицу, сделают парк) проверяй по официальным планам: акимат ${city.name}, генплан, госпрограммы, госзакупки, надёжные СМИ. Укажи найденные сроки и статус проекта. Если проект есть, но не рядом с этой точкой или в другом городе — это "contradiction" или "partial", а не "confirmed".
- Для проходимости оцени потенциал по конкретным признакам: остановкам, точкам притяжения, доступу и соседним заведениям. Укажи ближайшие релевантные объекты и расстояния, если они даны. Используй сведения о действующих школах, станциях и других местах из публикаций наравне с данными карты. Объясни, чей поток может быть полезен выбранному бизнесу и на что разумно опираться в решении об аренде. Различай поток к объекту и поток мимо выбранного входа. Без данных о маршрутах не говори, что точка находится в стороне от людных улиц или на пути к объекту. Дистанция по прямой описывает только близость. Число объектов на карте описывает результат выборки. Не используй слова «лишь», «только» или «нет объектов» как оценку реального окружения по этой выборке. Не выводи числа посетителей, спроса или выручки из карты.
- Если замеров нет, оцени по косвенным признакам и оставь статус самого обещания "insufficient" при отсутствии подтверждений. При полном отсутствии релевантных фактов дай одну ясную рекомендацию по обещанию, например «Ставку аренды стоит оценивать без надбавки за заявленную проходимость». Не отправляй пользователя самостоятельно считать трафик и не добавляй общих советов «уточнить на месте».
- Рекламный текст объявления и слова самого арендодателя не считаются подтверждением.
- В "summary" дай до двух предложений: оценка для бизнеса и самое существенное основание. В "overall.explanation" добавь только новый смысл или оставь пустую строку. В "gaps" добавляй только конкретный пробел, который меняет решение и ещё не назван. Не дублируй вывод в карточках утверждений.`;
  }
  const a = input.area;
  return `Проверь, какие изменения городской среды известны или планируются рядом с точкой в городе ${city.name} (Казахстан).

Контекст:
${line('Координаты точки', `${a.lat.toFixed(6)}, ${a.lon.toFixed(6)}`)}${line('Ближайший адрес', a.address)}${line('Район', a.district)}${line('Радиус интереса', `${a.radiusM} м`)}${line('Вид бизнеса', a.businessCategory)}${line('Описание бизнеса', a.businessDescription)}${line('Стройки, отмеченные в OpenStreetMap рядом', (a.osmConstruction || []).join('; '))}${line('Станции метро/LRT в OpenStreetMap рядом', (a.osmTransit || []).join('; '))}
Найди официальные сведения (акимат ${city.name}, генплан, госпрограммы, надёжные СМИ) о:
- строительстве или планах линий метро, LRT, BRT, крупных дорожных работах и перекрытиях рядом с этой улицей/районом;
- крупных стройках (ТРЦ, ЖК, общественные здания) поблизости;
- сроках и текущем статусе этих проектов.
Каждое найденное изменение — отдельное утверждение со статусом. В summary выдели самое значимое изменение для указанного бизнеса и объясни возможный эффект. Различай опубликованный план и уже действующий объект. Если сведений о планах мало, оцени текущие факторы вокруг точки по данным карты, если они переданы. Не переноси факты из других городов. Не повторяй summary в overall.explanation и не заполняй gaps общими оговорками.`;
}

// ── Вызов Gemini ─────────────────────────────────────────────────────────────
export class UpstreamError extends Error {
  constructor(message, status = 502, code = 'upstream') {
    super(message);
    this.status = status;
    this.code = code;
  }
}

/**
 * Краткое описание ошибки Google: статус, какая квота кончилась (quotaId, лимит) и причина.
 * Текст message у Google длинный и общий, а суть — в details.
 */
export function describeGoogleError(raw) {
  let e;
  try { e = JSON.parse(raw)?.error; } catch { return String(raw || '').slice(0, 300); }
  if (!e) return String(raw || '').slice(0, 300);
  const parts = [];
  if (e.status) parts.push(e.status);
  for (const d of e.details || []) {
    for (const v of d.violations || []) {
      const q = [v.quotaId || v.quotaMetric, v.quotaValue != null ? `limit ${v.quotaValue}` : '', v.quotaDimensions?.model].filter(Boolean).join(', ');
      if (q) parts.push(q);
      else if (v.description) parts.push(v.description);
    }
    if (d.reason) parts.push(d.reason);
    if (d.retryDelay) parts.push(`retry ${d.retryDelay}`);
  }
  const msg = String(e.message || '').split('. For more information')[0];
  if (msg) parts.push(msg);
  return [...new Set(parts)].join('; ').slice(0, 600);
}

export async function callGemini({ apiKey, model, prompt, fetchImpl = fetch, timeoutMs = 60000, googleSearch = true }) {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  let res;
  try {
    res = await fetchImpl(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: SYSTEM_PROMPT }] },
        contents: [{ role: 'user', parts: [{ text: prompt }] }],
        ...(googleSearch
          ? { tools: [{ google_search: {} }], generationConfig: { temperature: 0.2, maxOutputTokens: 4096 } }
          : { generationConfig: { temperature: 0.2, maxOutputTokens: 4096, responseMimeType: 'application/json' } }),
      }),
      signal: ctrl.signal,
    });
  } catch (e) {
    throw new UpstreamError(ctrl.signal.aborted ? 'Gemini не ответил вовремя.' : 'Не удалось связаться с Gemini.', 504);
  } finally {
    clearTimeout(timer);
  }
  if (!res.ok) {
    let detail = '';
    try {
      const raw = await res.text();
      detail = describeGoogleError(raw);
    } catch { /* ignore */ }
    console.warn('gemini error', model, res.status, detail);
    if (res.status === 429) {
      // У каждой модели свой лимит. На бесплатном тарифе у новых моделей он бывает нулевым,
      // поэтому помечаем ошибку, чтобы callGeminiAuto попробовал другую модель.
      const err = new UpstreamError(`Исчерпан лимит запросов к Gemini для модели ${model}. Повторите позже.${detail ? ` (${clip(detail, 600)})` : ''}`, 429, 'rate_limited');
      err.modelRejected = true;
      throw err;
    }
    if (res.status === 401 || res.status === 403) {
      throw new UpstreamError(`Ключ Gemini не принят (${res.status}${detail ? `: ${detail}` : ''}). Проверьте GEMINI_API_KEY.`, 502, 'upstream_auth');
    }
    if (res.status === 400 || res.status === 404) {
      const err = new UpstreamError(`Gemini отклонил запрос к модели ${model} (${res.status}${detail ? `: ${detail}` : ''}).`, 502, 'upstream_config');
      err.modelRejected = true;
      throw err;
    }
    throw new UpstreamError(`Gemini ответил ошибкой ${res.status}.`, 502);
  }
  return res.json();
}

/**
 * Список моделей, доступных ключу, которые умеют generateContent.
 * Нужен, чтобы не зависеть от одного жёстко прописанного названия модели.
 */
/**
 * Диагностика: короткий запрос к модели с поиском Google и без него.
 * Возвращает только статусы и описание ошибки, без ключа и без текста ответа.
 */
export async function probeModel({ apiKey, model, fetchImpl = fetch }) {
  const one = async (withSearch) => {
    try { return await oneRaw(withSearch); } catch (e) { return { status: 0, error: String(e?.name || e) }; }
  };
  const oneRaw = async (withSearch) => {
    const res = await fetchImpl(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
      method: 'POST',
      signal: AbortSignal.timeout(20000),
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
      body: JSON.stringify({
        contents: [{ role: 'user', parts: [{ text: 'Ответь одним словом: столица Казахстана?' }] }],
        ...(withSearch ? { tools: [{ google_search: {} }] } : {}),
        generationConfig: { maxOutputTokens: 64 },
      }),
    });
    if (res.ok) return { status: res.status };
    return { status: res.status, error: describeGoogleError(await res.text()) };
  };
  return { model, plain: await one(false), search: await one(true) };
}

export async function listModels({ apiKey, fetchImpl = fetch }) {
  const res = await fetchImpl('https://generativelanguage.googleapis.com/v1beta/models?pageSize=200', {
    headers: { 'x-goog-api-key': apiKey },
  });
  if (!res.ok) return [];
  const data = await res.json().catch(() => ({}));
  return (data.models || [])
    .filter((m) => (m.supportedGenerationMethods || []).includes('generateContent'))
    .map((m) => String(m.name || '').replace(/^models\//, ''))
    .filter(Boolean);
}

/**
 * Упорядочивает доступные модели: сначала обычные flash (быстрые и дешёвые),
 * без вариантов image/tts/live/embedding, новые версии раньше старых.
 */
export function rankModels(names) {
  const bad = /(image|tts|audio|live|embed|vision|thinking-exp|learnlm|gemma|aqa|robotics|computer-use|native|transcribe|customtools|banana|omni)/i;
  const version = (n) => {
    const m = n.match(/gemini-(\d+(?:\.\d+)?)/);
    return m ? parseFloat(m[1]) : 0;
  };
  const score = (n) => {
    let s = version(n) * 10;
    if (/flash/.test(n) && !/lite/.test(n)) s += 5;
    else if (/flash-lite/.test(n)) s += 3;
    else if (/pro/.test(n)) s += 1;
    if (/latest/.test(n)) s += 0.5;
    if (/preview|exp/.test(n)) s -= 2;
    return s;
  };
  return names.filter((n) => /^gemini-/.test(n) && !bad.test(n)).sort((a, b) => score(b) - score(a));
}

const flashModels = ['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite', 'gemini-3.8-flash',
  'gemini-3.7-flash', 'gemini-3.6-flash', 'gemini-2.5-flash', 'gemini-2.5-flash-lite'];

export const defaultProofModel = flashModels[0];
export function proofModel(preferred) {
  return flashModels.includes(preferred) ? preferred : defaultProofModel;
}

let workingModel = null;
export function resetModelCache() { workingModel = null; }

export async function callGeminiAuto({ apiKey, preferred, prompt, fetchImpl = fetch, googleSearch = true }) {
  const first = workingModel || proofModel(preferred);
  async function attempt(model) {
    const response = await callGemini({ apiKey, model, prompt, fetchImpl, googleSearch });
    workingModel = model;
    return { response, model };
  }

  let lastError;
  try {
    return await attempt(first);
  } catch (error) {
    if (!error.modelRejected) throw error;
    lastError = error;
  }

  const listed = await listModels({ apiKey, fetchImpl });
  const order = googleSearch
    ? ['gemini-2.5-flash', 'gemini-2.5-flash-lite', ...flashModels.slice(0, -2)]
    : flashModels;
  for (const model of order.filter(model => model !== first && listed.includes(model))) {
    try {
      return await attempt(model);
    } catch (error) {
      if (!error.modelRejected) throw error;
      if (error.status === 429 || lastError.status !== 429) lastError = error;
    }
  }
  throw lastError;
}

// ── Разбор ответа ────────────────────────────────────────────────────────────
const URL_RE = /\bhttps?:\/\/[^\s)"'»]+/gi;
const stripUrls = (s) => String(s || '').replace(URL_RE, '').replace(/\(\s*\)/g, '').replace(/\s{2,}/g, ' ').trim();
const clip = (s, n) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const cleanText = (s, n = 600) => clip(stripUrls(s), n);

export function extractJson(text) {
  const t = String(text || '').replace(/```(?:json)?/gi, '').trim();
  const start = t.indexOf('{');
  const end = t.lastIndexOf('}');
  if (start === -1 || end <= start) return null;
  try {
    return JSON.parse(t.slice(start, end + 1));
  } catch {
    return null;
  }
}

function normStatus(s) {
  return STATUSES.includes(s) ? s : 'insufficient';
}

/** Классификация источника по домену (эвристика, не утверждение о надёжности). */
export function classifySource(domain, title = '') {
  const d = String(domain || title || '').toLowerCase();
  if (/(^|\.)gov\.kz$|egov\.kz$|akimat|stat\.gov\.kz|adilet\.zan\.kz|primeminister\.kz|akorda\.kz|parlam\.kz/.test(d)) return ['government', 'Государственный ресурс'];
  if (/wikipedia\.org$|wikidata\.org$/.test(d)) return ['encyclopedia', 'Энциклопедия'];
  if (/2gis\.|yandex\.|google\.|openstreetmap\.org$|tripadvisor|zoon\.|flamp\./.test(d)) return ['reference', 'Справочник / карты'];
  if (/tengrinews|inform\.kz|kazinform|zakon\.kz|kursiv|forbes\.kz|nur\.kz|vlast\.kz|azattyq|24\.kz|khabar|kapital\.kz|orda\.kz|informburo|lsm\.kz|ztb\.kz|caravan\.kz|bes\.media|ratel\.kz|kt\.kz|el\.kz|kazpravda|almaty\.tv|astana\.tv|aktobe-news|diapazon\.kz|aktobeinfo|newtimes\.kz|exclusive\.kz/.test(d)) return ['media', 'СМИ'];
  if (/instagram|facebook|vk\.com|t\.me|telegram|tiktok|youtube|threads\.net|x\.com|twitter/.test(d)) return ['social', 'Соцсети'];
  if (/krisha|olx|kolesa|satu\.kz|kaspi/.test(d)) return ['business', 'Объявления / коммерция'];
  return ['other', 'Другой сайт'];
}

/** Переводит байтовые смещения UTF-8 в индексы символов JS-строки. */
function byteToCharIndex(text, byteIndex) {
  let bytes = 0;
  let i = 0;
  for (const ch of text) {
    if (bytes >= byteIndex) return i;
    const cp = ch.codePointAt(0);
    bytes += cp < 0x80 ? 1 : cp < 0x800 ? 2 : cp < 0x10000 ? 3 : 4;
    i += ch.length;
  }
  return i;
}

/** Находит диапазоны объектов claims в сыром тексте ответа модели. */
function claimRanges(raw, claims) {
  const ranges = [];
  claims.forEach((c, idx) => {
    const re = new RegExp(`"id"\\s*:\\s*"${String(c.id).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}"`);
    const m = re.exec(raw);
    ranges.push(m ? m.index : -1);
    if (idx === claims.length - 1) ranges.push(raw.length);
  });
  return claims.map((c, i) => {
    const start = ranges[i];
    if (start < 0) return null;
    const nextStarts = ranges.slice(i + 1).filter((v) => v > start);
    let end = nextStarts.length ? Math.min(...nextStarts) : raw.length;
    const contradictionsAt = raw.indexOf('"contradictions"', start);
    if (contradictionsAt > start && contradictionsAt < end) end = contradictionsAt;
    return [start, end];
  });
}

/**
 * Собирает итоговый результат: валидирует JSON модели, берёт источники
 * из groundingMetadata и привязывает их к утверждениям через groundingSupports.
 */
export function buildResult({ geminiResponse, mode, model, now = new Date() }) {
  const cand = geminiResponse?.candidates?.[0];
  if (!cand) throw new UpstreamError('Gemini не вернул ответ (возможно, запрос заблокирован фильтрами).', 502);
  const parts = (cand.content?.parts || []).filter((p) => typeof p.text === 'string' && !p.thought);
  const raw = parts.map((p) => p.text).join('');
  const parsed = extractJson(raw);
  if (!parsed) throw new UpstreamError('Не удалось разобрать ответ модели. Повторите проверку.', 502, 'bad_model_output');

  const gm = cand.groundingMetadata || {};
  const chunks = Array.isArray(gm.groundingChunks) ? gm.groundingChunks : [];
  const supports = Array.isArray(gm.groundingSupports) ? gm.groundingSupports : [];

  // Источники — только web-чанки поиска Google, с дедупликацией по URL.
  const sources = [];
  const chunkToSource = new Map();
  chunks.forEach((ch, idx) => {
    const web = ch.web || ch.retrievedContext;
    if (!web?.uri || !/^https?:\/\//.test(web.uri)) return;
    const existing = sources.find((s) => s.originalUrl === web.uri);
    if (existing) { chunkToSource.set(idx, existing.id); return; }
    const domain = String(web.domain || web.title || '').replace(/^www\./, '');
    const [type, typeLabel] = classifySource(domain, web.title);
    const s = {
      id: sources.length + 1,
      title: clip(String(web.title || domain || 'Источник'), 200),
      domain,
      url: web.uri,
      originalUrl: web.uri,
      resolved: false,
      type,
      typeLabel,
      supports: [],
    };
    sources.push(s);
    chunkToSource.set(idx, s.id);
  });

  const claimsIn = Array.isArray(parsed.claims) ? parsed.claims.slice(0, 12) : [];
  const claims = claimsIn.map((c, i) => ({
    id: String(c.id || `c${i + 1}`).slice(0, 12),
    text: cleanText(c.text, 400),
    status: normStatus(c.status),
    explanation: cleanText(c.explanation, 900),
    sourceIds: [],
  })).filter((c) => c.text);

  const ranges = claimRanges(raw, claims);
  const attach = (claimIdx, sourceId) => {
    const c = claims[claimIdx];
    if (c && !c.sourceIds.includes(sourceId)) c.sourceIds.push(sourceId);
  };

  supports.forEach((sup) => {
    const seg = sup.segment || {};
    const ids = (sup.groundingChunkIndices || []).map((i) => chunkToSource.get(i)).filter(Boolean);
    if (!ids.length) return;
    // Позиция сегмента: сначала по тексту (надёжнее), затем по байтовым смещениям.
    let pos = seg.text ? raw.indexOf(seg.text) : -1;
    if (pos < 0 && Number.isFinite(seg.startIndex)) pos = byteToCharIndex(raw, seg.startIndex);
    const segText = cleanText(seg.text || '', 300);
    ids.forEach((sid) => {
      const src = sources[sid - 1];
      if (segText && src.supports.length < 4 && !src.supports.includes(segText)) src.supports.push(segText);
    });
    let matched = false;
    if (pos >= 0) {
      ranges.forEach((r, ci) => {
        if (r && pos >= r[0] && pos < r[1]) { ids.forEach((sid) => attach(ci, sid)); matched = true; }
      });
    }
    if (!matched && seg.text) {
      const needle = seg.text.trim().slice(0, 80);
      claims.forEach((c, ci) => {
        if (needle && (c.explanation.includes(needle) || c.text.includes(needle))) ids.forEach((sid) => attach(ci, sid));
      });
    }
  });

  const notes = [];
  const grounded = sources.length > 0;
  if (!grounded) {
    notes.push('Поиск Google не вернул источников. Ни одно утверждение не может считаться подтверждённым; статусы «подтверждено» понижены до «не подтверждено».');
    claims.forEach((c) => { if (c.status === 'confirmed' || c.status === 'partial') c.status = 'unconfirmed'; });
  }

  let overallStatus = normStatus(parsed.overall?.status);
  if (!grounded && (overallStatus === 'confirmed' || overallStatus === 'partial')) overallStatus = 'unconfirmed';

  const list = (arr, n) => (Array.isArray(arr) ? arr.map((x) => cleanText(typeof x === 'string' ? x : JSON.stringify(x), 400)).filter(Boolean).slice(0, n) : []);

  return {
    mode,
    model,
    checkedAt: now.toISOString(),
    grounded,
    searchQueries: Array.isArray(gm.webSearchQueries) ? gm.webSearchQueries.slice(0, 10).map((q) => clip(String(q), 160)) : [],
    summary: cleanText(parsed.summary, 700),
    overall: { status: overallStatus, explanation: cleanText(parsed.overall?.explanation, 600) },
    claims,
    contradictions: list(parsed.contradictions, 8),
    gaps: list(parsed.gaps, 8),
    sources,
    notes,
  };
}

/**
 * Ссылки поиска Google приходят через переадресацию vertexaisearch.cloud.google.com.
 * Пытаемся узнать конечный адрес (без загрузки страницы), чтобы показать реальный домен.
 */
export async function resolveSourceUrls(sources, { fetchImpl = fetch, timeoutMs = 3500, max = 12 } = {}) {
  await Promise.all(sources.slice(0, max).map(async (s) => {
    if (!/vertexaisearch\.cloud\.google\.com|grounding-api-redirect/.test(s.url)) {
      s.resolved = true;
      return;
    }
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const res = await fetchImpl(s.url, { method: 'GET', redirect: 'manual', signal: ctrl.signal });
      const loc = res.headers.get('location');
      if (loc && /^https?:\/\//.test(loc)) {
        s.url = loc;
        s.resolved = true;
        const host = new URL(loc).hostname.replace(/^www\./, '');
        if (!s.domain || s.domain === s.title) s.domain = host;
        const [type, typeLabel] = classifySource(host, s.title);
        s.type = type;
        s.typeLabel = typeLabel;
      }
    } catch { /* оставляем адрес переадресации */ } finally {
      clearTimeout(timer);
    }
  }));
  sources.forEach((s) => { delete s.originalUrl; });
  return sources;
}

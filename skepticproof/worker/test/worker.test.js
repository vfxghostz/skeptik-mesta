import { test } from 'node:test';
import assert from 'node:assert/strict';
import worker, { validateInput } from '../src/index.js';
import { buildResult, extractJson, classifySource, buildPrompt, rankModels, resetModelCache } from '../src/verify.js';

const ORIGIN = 'https://aldik1910.github.io';
const env = {
  GEMINI_API_KEY: 'test-key-123',
  GEMINI_MODEL: 'gemini-3.8-flash',
  ALLOWED_ORIGINS: `${ORIGIN},http://localhost:8080`,
  RATE_LIMIT_PER_MINUTE: '100',
  RATE_LIMIT_PER_DAY: '1000',
};

const placeBody = {
  mode: 'place',
  city: { id: 'almaty', name: 'Алматы' },
  place: { name: 'MEGA Alma-Ata', category: 'Торговый центр', address: 'улица Розыбакиева, 247а', lat: 43.2025, lon: 76.8921 },
};

const modelJson = {
  summary: 'Крупный торговый центр в Бостандыкском районе Алматы.',
  claims: [
    { id: 'c1', text: 'ТРЦ существует в Алматы', status: 'confirmed', explanation: 'ТРЦ работает с 2006 года по адресу Розыбакиева, 247а.' },
    { id: 'c2', text: 'Находится по указанному адресу', status: 'partial', explanation: 'Адрес совпадает частично, см. https://fake.example.com/page' },
    { id: 'c3', text: 'Работает сейчас', status: 'unconfirmed', explanation: 'Нет свежих данных.' },
  ],
  contradictions: [],
  gaps: ['Нет официального реестра арендаторов'],
  overall: { status: 'partial', explanation: 'Основные сведения подтверждаются.' },
};
const rawText = JSON.stringify(modelJson, null, 2);

function geminiResponse({ withGrounding = true, text = rawText } = {}) {
  const seg1 = 'ТРЦ работает с 2006 года по адресу Розыбакиева, 247а.';
  return {
    candidates: [{
      content: { parts: [{ text: 'размышления', thought: true }, { text }] },
      groundingMetadata: withGrounding ? {
        webSearchQueries: ['MEGA Alma-Ata адрес'],
        groundingChunks: [
          { web: { uri: 'https://vertexaisearch.cloud.google.com/grounding-api-redirect/AAA', title: 'mega.kz' } },
          { web: { uri: 'https://vertexaisearch.cloud.google.com/grounding-api-redirect/BBB', title: 'almaty.gov.kz' } },
        ],
        groundingSupports: [
          { segment: { text: seg1, startIndex: 0, endIndex: 10 }, groundingChunkIndices: [0, 1] },
        ],
      } : undefined,
    }],
  };
}

function mockFetch({ gemini = geminiResponse(), status = 200, calls = [] } = {}) {
  return async (url, init = {}) => {
    calls.push({ url: String(url), init });
    if (String(url).includes('generativelanguage.googleapis.com')) {
      return new Response(JSON.stringify(gemini), { status, headers: { 'Content-Type': 'application/json' } });
    }
    if (String(url).includes('grounding-api-redirect/AAA')) {
      return new Response(null, { status: 302, headers: { Location: 'https://mega.kz/almaty/' } });
    }
    if (String(url).includes('grounding-api-redirect/BBB')) {
      return new Response(null, { status: 302, headers: { Location: 'https://www.gov.kz/memleket/entities/almaty' } });
    }
    return new Response('nope', { status: 404 });
  };
}

function req(body, { origin = ORIGIN, method = 'POST', path = '/v1/verify', ip = '1.1.1.1' } = {}) {
  return new Request(`https://api.example.dev${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', Origin: origin, 'CF-Connecting-IP': ip },
    body: method === 'POST' ? JSON.stringify(body) : undefined,
  });
}

test('успешная проверка: источники только из grounding, URL модели вырезан', async () => {
  const calls = [];
  const res = await worker.fetch(req(placeBody), env, {}, { fetch: mockFetch({ calls }) });
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('Access-Control-Allow-Origin'), ORIGIN);
  const data = await res.json();
  assert.equal(data.grounded, true);
  assert.equal(data.sources.length, 2);
  assert.equal(data.sources[0].url, 'https://mega.kz/almaty/');
  assert.equal(data.sources[1].type, 'government');
  assert.equal(data.sources[0].resolved, true);
  assert.ok(!('originalUrl' in data.sources[0]));
  // утверждение c1 привязано к обоим источникам через groundingSupports
  assert.deepEqual(data.claims[0].sourceIds, [1, 2]);
  assert.deepEqual(data.claims[1].sourceIds, []);
  // ссылка, написанная моделью, не попала в ответ
  assert.ok(!JSON.stringify(data.claims).includes('fake.example.com'));
  assert.deepEqual(data.searchQueries, ['MEGA Alma-Ata адрес']);
  // ключ передан в заголовке, а не в URL, и не возвращается клиенту
  const g = calls.find((c) => c.url.includes('generativelanguage'));
  assert.ok(!g.url.includes('test-key-123'));
  assert.equal(g.init.headers['x-goog-api-key'], 'test-key-123');
  const body = JSON.parse(g.init.body);
  assert.deepEqual(body.tools, [{ google_search: {} }]);
  assert.ok(!JSON.stringify(data).includes('test-key-123'));
});

test('без результатов поиска «подтверждено» понижается до «не подтверждено»', () => {
  const r = buildResult({ geminiResponse: geminiResponse({ withGrounding: false }), mode: 'place', model: 'm' });
  assert.equal(r.grounded, false);
  assert.equal(r.sources.length, 0);
  assert.ok(r.claims.every((c) => c.status !== 'confirmed' && c.status !== 'partial'));
  assert.equal(r.overall.status, 'unconfirmed');
  assert.equal(r.notes.length, 1);
});

test('неизвестные статусы заменяются на «недостаточно данных»', () => {
  const text = JSON.stringify({ ...modelJson, claims: [{ id: 'c1', text: 'X', status: 'TRUE 95%', explanation: '' }], overall: { status: 'yes' } });
  const r = buildResult({ geminiResponse: geminiResponse({ text }), mode: 'place', model: 'm' });
  assert.equal(r.claims[0].status, 'insufficient');
  assert.equal(r.overall.status, 'insufficient');
});

test('JSON в markdown-обёртке разбирается', () => {
  assert.deepEqual(extractJson('```json\n{"a":1}\n```'), { a: 1 });
  assert.equal(extractJson('нет json'), null);
});

test('неразборчивый ответ модели → понятная ошибка 502', async () => {
  const res = await worker.fetch(req(placeBody), env, {}, { fetch: mockFetch({ gemini: geminiResponse({ text: 'просто текст' }) }) });
  assert.equal(res.status, 502);
  assert.equal((await res.json()).error.code, 'bad_model_output');
});

test('чужой Origin отклоняется без обращения к Gemini', async () => {
  const calls = [];
  const res = await worker.fetch(req(placeBody, { origin: 'https://evil.example' }), env, {}, { fetch: mockFetch({ calls }) });
  assert.equal(res.status, 403);
  assert.equal(res.headers.get('Access-Control-Allow-Origin'), null);
  assert.equal(calls.length, 0);
});

test('preflight OPTIONS для разрешённого сайта', async () => {
  const res = await worker.fetch(req(null, { method: 'OPTIONS' }), env, {});
  assert.equal(res.status, 204);
  assert.equal(res.headers.get('Access-Control-Allow-Methods'), 'POST, GET, OPTIONS');
});

test('нет ключа → 503 not_configured', async () => {
  const res = await worker.fetch(req(placeBody), { ...env, GEMINI_API_KEY: '' }, {});
  assert.equal(res.status, 503);
  assert.equal((await res.json()).error.code, 'not_configured');
});

test('лимит запросов по IP', async () => {
  const e = { ...env, RATE_LIMIT_PER_MINUTE: '2' };
  const f = mockFetch();
  const ip = '9.9.9.9';
  assert.equal((await worker.fetch(req(placeBody, { ip }), e, {}, { fetch: f })).status, 200);
  assert.equal((await worker.fetch(req(placeBody, { ip }), e, {}, { fetch: f })).status, 200);
  const third = await worker.fetch(req(placeBody, { ip }), e, {}, { fetch: f });
  assert.equal(third.status, 429);
  assert.equal(third.headers.get('Retry-After'), '60');
});

test('Rate Limiting binding Cloudflare используется, если он есть', async () => {
  const e = { ...env, RATE_LIMITER: { limit: async () => ({ success: false }) } };
  const res = await worker.fetch(req(placeBody, { ip: '5.5.5.5' }), e, {}, { fetch: mockFetch() });
  assert.equal(res.status, 429);
});

test('ошибка 429 от Gemini передаётся как rate_limited', async () => {
  const res = await worker.fetch(req(placeBody, { ip: '7.7.7.7' }), env, {}, { fetch: mockFetch({ status: 429, gemini: { error: { message: 'quota' } } }) });
  assert.equal(res.status, 429);
  assert.equal((await res.json()).error.code, 'rate_limited');
});

test('валидация: координаты вне Казахстана, неизвестный город, большой радиус', () => {
  assert.ok(validateInput({ ...placeBody, place: { ...placeBody.place, lat: 55.75, lon: 37.6 } }).error);
  assert.ok(validateInput({ ...placeBody, city: { id: 'moscow' } }).error);
  assert.ok(validateInput({ mode: 'area', city: { id: 'aktobe' }, area: { lat: 50.28, lon: 57.2, radiusM: 50000 } }).error);
  assert.ok(validateInput({ mode: 'hack' }).error);
  const ok = validateInput({ mode: 'area', city: { id: 'aktobe', name: 'Актобе' }, area: { lat: 50.28, lon: 57.2, radiusM: 1000, osmConstruction: ['a', 'b'] } });
  assert.equal(ok.value.area.radiusM, 1000);
});

test('слишком большое тело запроса', async () => {
  const big = { ...placeBody, junk: 'x'.repeat(10000) };
  const res = await worker.fetch(req(big, { ip: '3.3.3.3' }), env, {}, { fetch: mockFetch() });
  assert.equal(res.status, 413);
});

test('/health не раскрывает ключ', async () => {
  const res = await worker.fetch(req(null, { method: 'GET', path: '/health' }), env, {});
  const data = await res.json();
  assert.equal(data.configured, true);
  assert.ok(!JSON.stringify(data).includes('test-key-123'));
});

test('классификация источников', () => {
  assert.equal(classifySource('almaty.gov.kz')[0], 'government');
  assert.equal(classifySource('tengrinews.kz')[0], 'media');
  assert.equal(classifySource('2gis.kz')[0], 'reference');
  assert.equal(classifySource('ru.wikipedia.org')[0], 'encyclopedia');
  assert.equal(classifySource('random-blog.net')[0], 'other');
});

test('промпт содержит город и требование не путать города', () => {
  const p = buildPrompt(validateInput(placeBody).value);
  assert.match(p, /Алматы/);
  assert.match(p, /не путай города/);
  const a = buildPrompt(validateInput({ mode: 'area', city: { id: 'aktobe', name: 'Актобе' }, area: { lat: 50.28, lon: 57.2, radiusM: 1000 } }).value);
  assert.match(a, /Актобе/);
  assert.match(a, /Не переноси факты из других городов/);
});

test('модель отклонена → сервер берёт рабочую модель из списка моделей ключа', async () => {
  resetModelCache();
  const calls = [];
  const fetchImpl = async (url, init = {}) => {
    const u = String(url);
    calls.push(u);
    if (u.includes('/v1beta/models?')) {
      return Response.json({ models: [
        { name: 'models/gemini-3.6-flash-image', supportedGenerationMethods: ['generateContent'] },
        { name: 'models/gemini-3.6-flash', supportedGenerationMethods: ['generateContent', 'countTokens'] },
        { name: 'models/text-embedding-004', supportedGenerationMethods: ['embedContent'] },
      ] });
    }
    if (u.includes('gemini-3.8-flash:generateContent')) {
      return Response.json({ error: { code: 404, message: 'models/gemini-3.8-flash is not found' } }, { status: 404 });
    }
    if (u.includes('gemini-3.6-flash:generateContent')) return Response.json(geminiResponse());
    return mockFetch()(url, init);
  };
  const res = await worker.fetch(req(placeBody, { ip: '9.9.9.1' }), env, {}, { fetch: fetchImpl });
  assert.equal(res.status, 200);
  assert.equal((await res.json()).model, 'gemini-3.6-flash');
  // рабочая модель запоминается: следующий запрос сразу идёт в неё
  calls.length = 0;
  await worker.fetch(req(placeBody, { ip: '9.9.9.2' }), env, {}, { fetch: fetchImpl });
  assert.ok(calls[0].includes('gemini-3.6-flash:generateContent'));
  resetModelCache();
});

test('ошибка Gemini показывает причину от Google', async () => {
  resetModelCache();
  const fetchImpl = async (url) => {
    if (String(url).includes('/v1beta/models?')) return Response.json({ models: [] });
    return Response.json({ error: { code: 400, message: 'User location is not supported for the API use.' } }, { status: 400 });
  };
  const res = await worker.fetch(req(placeBody, { ip: '9.9.9.3' }), env, {}, { fetch: fetchImpl });
  const data = await res.json();
  assert.equal(data.error.code, 'upstream_config');
  assert.match(data.error.message, /User location is not supported/);
  resetModelCache();
});

test('rankModels: обычные flash первыми, служебные модели отброшены', () => {
  const r = rankModels(['gemini-2.5-pro', 'gemini-3.6-flash', 'gemini-3.6-flash-tts', 'gemini-3.5-flash-lite', 'gemma-3-27b', 'gemini-3.7-flash-preview-05']);
  assert.equal(r[0], 'gemini-3.6-flash');
  assert.ok(!r.includes('gemini-3.6-flash-tts'));
  assert.ok(!r.includes('gemma-3-27b'));
});

test('лимит модели исчерпан (429) → пробуется другая модель', async () => {
  resetModelCache();
  const fetchImpl = async (url, init = {}) => {
    const u = String(url);
    if (u.includes('/v1beta/models?')) {
      return Response.json({ models: ['gemini-3.8-flash', 'gemini-3.7-flash', 'gemini-2.5-flash'].map((n) => ({ name: `models/${n}`, supportedGenerationMethods: ['generateContent'] })) });
    }
    if (u.includes('gemini-3.8-flash:') || u.includes('gemini-3.7-flash:')) {
      return Response.json({ error: { code: 429, message: 'Quota exceeded, limit: 0' } }, { status: 429 });
    }
    if (u.includes('gemini-2.5-flash:generateContent')) return Response.json(geminiResponse());
    return mockFetch()(url, init);
  };
  const res = await worker.fetch(req(placeBody, { ip: '9.9.9.4' }), env, {}, { fetch: fetchImpl });
  assert.equal(res.status, 200);
  assert.equal((await res.json()).model, 'gemini-2.5-flash');
  resetModelCache();
});

test('все модели без лимита → 429 с текстом от Google', async () => {
  resetModelCache();
  const fetchImpl = async (url) => {
    if (String(url).includes('/v1beta/models?')) return Response.json({ models: [] });
    return Response.json({ error: { code: 429, message: 'Quota exceeded, limit: 0' } }, { status: 429 });
  };
  const res = await worker.fetch(req(placeBody, { ip: '9.9.9.5' }), env, {}, { fetch: fetchImpl });
  assert.equal(res.status, 429);
  assert.match((await res.json()).error.message, /limit: 0/);
  resetModelCache();
});

test('при исчерпанном лимите первой пробуется бесплатная для поиска gemini-2.5-flash', async () => {
  resetModelCache();
  const order = [];
  const fetchImpl = async (url, init = {}) => {
    const u = String(url);
    if (u.includes('/v1beta/models?')) {
      return Response.json({ models: ['gemini-3.8-flash', 'gemini-3.7-flash', 'gemini-4-argon', 'gemini-2.5-flash'].map((n) => ({ name: `models/${n}`, supportedGenerationMethods: ['generateContent'] })) });
    }
    const m = u.match(/models\/([^:]+):generateContent/);
    if (m) {
      order.push(m[1]);
      if (m[1] === 'gemini-2.5-flash') return Response.json(geminiResponse());
      return Response.json({ error: { code: 429, message: 'quota' } }, { status: 429 });
    }
    return mockFetch()(url, init);
  };
  const res = await worker.fetch(req(placeBody, { ip: '9.9.9.6' }), env, {}, { fetch: fetchImpl });
  assert.equal(res.status, 200);
  assert.deepEqual(order, ['gemini-3.8-flash', 'gemini-2.5-flash']);
  resetModelCache();
});

test('describeGoogleError выделяет квоту и причину', async () => {
  const { describeGoogleError } = await import('../src/verify.js');
  const raw = JSON.stringify({ error: { code: 429, status: 'RESOURCE_EXHAUSTED', message: 'You exceeded your current quota. For more information see ...', details: [
    { '@type': 'type.googleapis.com/google.rpc.QuotaFailure', violations: [{ quotaMetric: 'm', quotaId: 'GenerateRequestsPerDayPerProjectPerModel-FreeTier', quotaValue: '0', quotaDimensions: { model: 'gemini-2.5-flash' } }] },
    { '@type': 'type.googleapis.com/google.rpc.RetryInfo', retryDelay: '30s' },
  ] } });
  const d = describeGoogleError(raw);
  assert.match(d, /RESOURCE_EXHAUSTED/);
  assert.match(d, /FreeTier, limit 0, gemini-2.5-flash/);
  assert.match(d, /retry 30s/);
});

// ── Режим Tavily + Gemini без встроенного поиска ────────────────────────────
const envT = { ...env, TAVILY_API_KEY: 'tvly-test', GEMINI_MODEL: 'gemini-3.5-flash-lite' };
const tavilyResults = {
  results: [
    { title: 'Хан Шатыр — официальный сайт', url: 'https://khanshatyr.kz/', content: 'ТРЦ Хан Шатыр, Астана, проспект Туран 37. Открыт ежедневно.', score: 0.9 },
    { title: 'Хан Шатыр — Википедия', url: 'https://ru.wikipedia.org/wiki/Хан_Шатыр', content: 'Торгово-развлекательный центр в Астане, открыт в 2010 году.', score: 0.8 },
  ],
};
function tavilyModel(claims) {
  return { candidates: [{ content: { parts: [{ text: JSON.stringify({
    summary: 'ТРЦ в Астане.',
    claims,
    contradictions: [],
    gaps: [],
    overall: { status: 'confirmed', explanation: 'Подтверждено [1].' },
  }) }] } }] };
}
function tavilyFetch({ gemini, calls = [], tavilyStatus = 200 }) {
  return async (url, init = {}) => {
    const u = String(url);
    calls.push({ url: u, init });
    if (u === 'https://api.tavily.com/search') {
      return tavilyStatus === 200 ? Response.json(tavilyResults) : new Response('{}', { status: tavilyStatus });
    }
    if (u.includes('generativelanguage.googleapis.com') && u.includes(':generateContent')) return Response.json(gemini);
    if (u.includes('/v1beta/models?')) return Response.json({ models: [] });
    return new Response('nope', { status: 404 });
  };
}

test('Tavily: источники только из поиска, номера проверяются, URL модели вырезаны', async () => {
  resetModelCache();
  const calls = [];
  const gemini = tavilyModel([
    { id: 'c1', text: 'ТРЦ находится в Астане', status: 'confirmed', explanation: 'См. [1] и https://fake.example.com', sources: [1, 2, 9] },
    { id: 'c2', text: 'Работает круглосуточно', status: 'confirmed', explanation: 'Нет данных', sources: [] },
  ]);
  const res = await worker.fetch(req(placeBody, { ip: '8.8.1.1' }), envT, {}, { fetch: tavilyFetch({ gemini, calls }) });
  assert.equal(res.status, 200);
  const data = await res.json();
  assert.equal(data.searchProvider, 'tavily');
  assert.equal(data.model, 'gemini-3.5-flash-lite');
  assert.deepEqual(data.sources.map((s) => s.url), ['https://khanshatyr.kz/', 'https://ru.wikipedia.org/wiki/Хан_Шатыр']);
  assert.equal(data.sources[1].type, 'encyclopedia');
  assert.deepEqual(data.claims[0].sourceIds, [1, 2], 'несуществующий источник [9] отброшен');
  assert.ok(!JSON.stringify(data).includes('fake.example.com'));
  assert.equal(data.claims[1].status, 'unconfirmed', '«подтверждено» без источника понижено');
  assert.equal(data.grounded, true);
  // Gemini вызвана без встроенного поиска, ключ Tavily не попал никуда, кроме заголовка
  const g = calls.find((c) => c.url.includes(':generateContent'));
  const body = JSON.parse(g.init.body);
  assert.equal(body.tools, undefined);
  assert.equal(body.generationConfig.responseMimeType, 'application/json');
  assert.match(body.contents[0].parts[0].text, /\[1\] Хан Шатыр — официальный сайт/);
  const t = calls.find((c) => c.url.includes('tavily'));
  assert.equal(t.init.headers.Authorization, 'Bearer tvly-test');
  assert.ok(!JSON.stringify(data).includes('tvly-test'));
  resetModelCache();
});

test('Tavily: без источников ничего не «подтверждено»', async () => {
  resetModelCache();
  const gemini = tavilyModel([{ id: 'c1', text: 'X', status: 'confirmed', explanation: '', sources: [] }]);
  const res = await worker.fetch(req(placeBody, { ip: '8.8.1.2' }), envT, {}, { fetch: tavilyFetch({ gemini }) });
  const data = await res.json();
  assert.equal(data.grounded, false);
  assert.equal(data.overall.status, 'unconfirmed');
  assert.equal(data.claims[0].status, 'unconfirmed');
  resetModelCache();
});

test('Tavily: неверный ключ → понятная ошибка', async () => {
  resetModelCache();
  const res = await worker.fetch(req(placeBody, { ip: '8.8.1.3' }), envT, {}, { fetch: tavilyFetch({ gemini: {}, tavilyStatus: 401 }) });
  assert.equal(res.status, 502);
  assert.match((await res.json()).error.message, /TAVILY_API_KEY/);
  resetModelCache();
});

test('Tavily: запросы для проверки района содержат город и район', async () => {
  const { buildQueries } = await import('../src/websearch.js');
  const q = buildQueries({ mode: 'area', city: { name: 'Актобе' }, area: { district: 'район Астана', address: 'улица Отегена Сеитова' } });
  assert.equal(q.length, 2);
  assert.ok(q.every((s) => s.includes('Актобе')));
});

test('Tavily: показываются только источники, на которые ссылаются утверждения, номера перенумерованы', async () => {
  resetModelCache();
  const many = { results: [1, 2, 3].map((i) => ({ title: `T${i}`, url: `https://s${i}.kz/`, content: `c${i}` })) };
  const gemini = tavilyModel([{ id: 'c1', text: 'A', status: 'confirmed', explanation: 'См. [3]', sources: [3] }]);
  const fetchImpl = async (url) => {
    const u = String(url);
    if (u === 'https://api.tavily.com/search') return Response.json(many);
    if (u.includes(':generateContent')) return Response.json(gemini);
    return Response.json({ models: [] });
  };
  const data = await (await worker.fetch(req(placeBody, { ip: '8.8.1.4' }), envT, {}, { fetch: fetchImpl })).json();
  assert.deepEqual(data.sources.map((s) => [s.id, s.url]), [[1, 'https://s3.kz/']]);
  assert.deepEqual(data.claims[0].sourceIds, [1]);
  assert.match(data.claims[0].explanation, /\[1\]/);
  assert.equal(data.sourcesFound, 3);
  resetModelCache();
});

test('Tavily: номера источников в разных форматах', async () => {
  const { sourceNumbers } = await import('../src/websearch.js');
  assert.deepEqual(sourceNumbers({ sources: [1, 2] }), [1, 2]);
  assert.deepEqual(sourceNumbers({ sources: ['1', '[3]'] }), [1, 3]);
  assert.deepEqual(sourceNumbers({ sources: '2, 4' }), [2, 4]);
  assert.deepEqual(sourceNumbers({ source_ids: [5] }), [5]);
  assert.deepEqual(sourceNumbers({ explanation: 'указано в справочнике [2] и [7]' }), [2, 7]);
});

// ── Проверка обещаний ───────────────────────────────────────────────────────
const promiseBody = {
  mode: 'promise',
  city: { id: 'aktobe', name: 'Актобе' },
  promise: { text: 'Рядом скоро откроют станцию LRT', lat: 50.28907, lon: 57.18519, address: 'улица Отегена Сеитова, 10', district: 'район Астана', businessCategory: 'Кафе' },
};

test('обещание: проверка входных данных', () => {
  assert.ok(validateInput(promiseBody).value);
  assert.match(validateInput({ ...promiseBody, promise: { ...promiseBody.promise, text: 'LRT' } }).error, /подробнее/);
  assert.match(validateInput({ ...promiseBody, promise: { ...promiseBody.promise, lat: 10 } }).error, /Казахстане/);
  assert.equal(validateInput({ ...promiseBody, promise: { ...promiseBody.promise, text: 'x'.repeat(900) } }).value.promise.text.length, 500);
});

test('обещание: запрос модели содержит текст обещания и правила про проходимость', () => {
  const prompt = buildPrompt(validateInput(promiseBody).value);
  assert.match(prompt, /«Рядом скоро откроют станцию LRT»/);
  assert.match(prompt, /Актобе/);
  assert.match(prompt, /проходимость/);
  assert.match(prompt, /улица Отегена Сеитова/);
});

test('обещание: поиск Tavily и ответ с источниками', async () => {
  resetModelCache();
  const calls = [];
  const gemini = tavilyModel([{ id: 'c1', text: 'Рядом с ул. Сеитова откроют станцию LRT', status: 'unconfirmed', explanation: 'Планов LRT в Актобе не найдено [1]', sources: [1] }]);
  const res = await worker.fetch(req(promiseBody, { ip: '8.8.2.1' }), envT, {}, { fetch: tavilyFetch({ gemini, calls }) });
  assert.equal(res.status, 200);
  const data = await res.json();
  assert.equal(data.mode, 'promise');
  assert.equal(data.claims[0].status, 'unconfirmed');
  const queries = calls.filter((c) => c.url.includes('tavily')).map((c) => JSON.parse(c.init.body).query);
  assert.equal(queries.length, 2);
  assert.ok(queries.every((q) => q.startsWith('Актобе') && q.includes('LRT')));
  resetModelCache();
});

test('обещание: без района и адреса — один поисковый запрос', async () => {
  const { buildQueries } = await import('../src/websearch.js');
  const q = buildQueries({ mode: 'promise', city: { name: 'Актобе' }, promise: { text: 'Тут огромная проходимость', address: '', district: '' } });
  assert.equal(q.length, 1);
});

test('проверка проходимости передаёт модели ближайшие объекты и оставляет оценку при исчерпании квоты', async () => {
  const { localReview } = await import('../src/local-review.js');
  const body = { ...promiseBody, promise: {
    ...promiseBody.promise, text: 'Здесь высокая проходимость', radiusM: 500,
    businessDescription: 'Кофейня навынос',
    mapContext: { source: 'tiles', groups: [
      { group: 'transport', count: 2, nearest: { name: 'Школа №81', type: 'Остановка', distanceM: 170 } },
      { group: 'anchors', count: 1, nearest: { name: 'Парк за пределами зоны', distanceM: 900 } },
    ] },
  } };
  const { value } = validateInput(body);
  let sent = '';
  const review = await localReview(value, 'testing', 'gemini-3.5-flash-lite', async (_url, init) => {
    sent = JSON.parse(init.body).contents[0].parts[0].text;
    return new Response('{}', { status: 429 });
  });
  assert.match(sent, /Кофейня навынос/);
  assert.match(sent, /Остановка, 170 м по прямой/);
  assert.doesNotMatch(sent, /Парк за пределами зоны/);
  assert.match(review.summary, /170 м по прямой/);
  assert.equal(review.overall.status, 'insufficient');
  assert.equal(review.model, null);
  assert.ok(review.sources.some(evidence => evidence.domain === 'www.openstreetmap.org'));
});

test('Carbon is rejected both as the configured model and as a fallback', async () => {
  resetModelCache();
  const attempted = [];
  const fetchImpl = async (url) => {
    const path = new URL(url).pathname;
    if (path === '/v1beta/models') {
      return Response.json({ models: [{ name: 'models/gemini-4-carbon', supportedGenerationMethods: ['generateContent'] }] });
    }
    attempted.push(path);
    return Response.json({ error: { code: 429, message: 'Quota exceeded' } }, { status: 429 });
  };
  const response = await worker.fetch(req(placeBody, { ip: '9.9.9.14' }),
    { ...env, GEMINI_MODEL: 'gemini-4-carbon' }, {}, { fetch: fetchImpl });
  assert.equal(response.status, 429);
  assert.deepEqual(attempted, ['/v1beta/models/gemini-3.5-flash-lite:generateContent']);
});

test('Vercel falls back to text Gemini, then to scoped facts without inventing a verdict', async () => {
  resetModelCache();
  const config = { ...env, CATALOG_FALLBACK: true };
  const area = { mode:'area', city:{id:'aktobe',name:'Актобе'}, area:{lat:50.270851,lon:57.138458,radiusM:1000} };
  let searches = 0;
  let offline = false;
  const fetchImpl = async (url, init) => {
    if (new URL(url).pathname === '/v1beta/models') return Response.json({models:[]});
    const body = JSON.parse(init.body);
    if (body.tools) searches++;
    if (body.tools || offline) return Response.json({error:{message:'quota'}},{status:429});
    return Response.json(geminiResponse({text:JSON.stringify({...modelJson, summary:'План [2]', overall:{status:'confirmed'}, claims:[{text:'Факт из публикации',status:'confirmed',sources:[2]}]})}));
  };
  const run = async body => (await worker.fetch(req(body),config,{}, {fetch:fetchImpl})).json();
  const review = await run(area);
  assert.equal(review.searchProvider,'catalog');
  assert.ok(review.model && review.sources.length);
  assert.equal(review.overall.status,'partial');
  assert.equal(review.claims[0].status,'partial');
  assert.equal(review.summary,'План');
  offline = true;
  const facts = await run(area);
  assert.equal(facts.model,null);
  assert.equal(facts.overall.status,'insufficient');
  assert.match(JSON.stringify(facts),/Saya Park/);
  area.area.radiusM = 300;
  assert.doesNotMatch(JSON.stringify(await run(area)),/Saya Park/);
  assert.equal(searches,1);
});

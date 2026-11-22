import assert from 'node:assert/strict';
import { test } from 'node:test';
import { plannerBusinessTypes, plannerZones } from '@skeptik/core';
import handler from '../../../api/index.js';
import { buildApp } from './app.js';

const zone = plannerZones[0];
const business = plannerBusinessTypes[0];
const input = {
  zoneId: zone.id,
  point: zone.center,
  description: 'Небольшой бизнес с выбранной точкой',
  scaleKm: 1,
};
const route = '/api/planner/analyze';

function geminiOutput(value: unknown): Response {
  return Response.json({ candidates: [{ content: { parts: [{ text: JSON.stringify(value) }] } }] });
}

test('invalid inputs fail before the Gemini request', async t => {
  const app = buildApp({
    geminiKey: 'test-gemini-key',
    geminiFetch: async () => { throw new Error('unexpected Gemini request'); },
  });
  t.after(() => app.close());
  for (const payload of [
    { ...input, description: '  ' },
    { ...input, scaleKm: 2 },
    { ...input, businessTypeId: 'unknown' },
    { ...input, zoneId: 'unknown' },
    { ...input, point: [0, 0] },
  ]) {
    const result = await app.inject({ method: 'POST', url: route, payload });
    assert.equal(result.statusCode, 400);
  }
});

test('a manual category is explicit and works without Gemini', async t => {
  const app = buildApp();
  t.after(() => app.close());
  const needsChoice = await app.inject({ method: 'POST', url: route, payload: input });
  assert.equal(needsChoice.statusCode, 422);
  assert.equal(needsChoice.json().code, 'choose-business-type');
  const result = await app.inject({ method: 'POST', url: route, payload: { ...input, businessTypeId: business.id } });
  assert.equal(result.statusCode, 200);
  assert.equal(result.json().businessTypeId, business.id);
  assert.deepEqual(result.json().point, input.point);
  assert.equal(result.json().assistant, undefined);
});

test('Gemini receives the exact description, square image and all factor IDs for both input modes', async t => {
  const frames: string[] = [];
  const reports: { focusFactorId: string; weights: number[]; layerIds: string[]; forecastId: string }[] = [];
  const descriptions: string[] = [];
  const app = buildApp({
    geminiKey: 'test-gemini-key',
    geminiFetch: async (_url, init) => {
      const body = JSON.parse(String(init?.body));
      const [text, image] = body.contents[0].parts;
      const opts = JSON.parse(text.text);
      if (opts.catalog) return geminiOutput({ businessTypeId: business.id });
      assert.equal(image.inlineData.mimeType, 'image/png');
      assert.equal(Buffer.from(image.inlineData.data, 'base64').readUInt32BE(0), 0x89504e47);
      frames.push(image.inlineData.data);
      assert.equal(opts.factors.length, 32);
      assert.equal(new Set(opts.factors.map((item: {id: string}) => item.id)).size, 32);
      assert.ok(opts.legend.layers.length && opts.forecasts[0].points.length);
      const id = opts.description.includes('коляск') ? 'C05' : 'C02';
      const reply = { focusFactorId: id, weights: opts.factors.map((item: {id: string}) => item.id === id ? 3 : 1),
        layerIds: [opts.forecasts[0].layerId], forecastId: opts.forecasts[0].id };
      reports.push(reply);
      descriptions.push(opts.description);
      return geminiOutput({ ...reply, weights: Object.fromEntries(opts.factors.map((f: {id: string}, i: number) => [f.id, reply.weights[i]])), quote: opts.description, mechanism: 'access' });
    },
  });
  t.after(() => app.close());
  for (const [index, description] of ['Кафе для семей с колясками', 'Кафе для водителей'].entries()) {
    const payload = { ...input, scaleKm: index === 0 ? 1 : 3, description,
      ...(index ? { businessTypeId: business.id } : {}) };
    const response = await app.inject({ method: 'POST', url: route, payload });
    assert.equal(response.statusCode, 200);
    const { assistant } = response.json();
    assert.ok(assistant?.summary.includes(description));
    assert.equal(descriptions[index], description);
    assert.deepEqual(assistant.weights, reports[index].weights);
    assert.equal(assistant.focusFactorId, index ? 'C02' : 'C05');
    assert.equal(assistant.forecastId, reports[index].forecastId);
  }
  assert.notEqual(frames[0], frames[1]);
});

test('unrecognised layer IDs or incomplete weights fall back to the computed map', async t => {
  const app = buildApp({ geminiKey: 'test-gemini-key', geminiFetch: async () =>
    geminiOutput({ focusFactorId: 'C01', weights: [3], layerIds: ['invented'], reason: 'Доход вырастет' }) });
  t.after(() => app.close());
  const response = await app.inject({method: 'POST', url: route, payload: {...input, businessTypeId: business.id}});
  assert.equal(response.statusCode, 200);
  assert.equal(response.json().assistant, undefined);
  assert.ok(response.json().forecasts.length);
});

test('a point near Saya Park and a point outside its reference radius have different 2028 scenarios', async t => {
  const app = buildApp();
  t.after(() => app.close());
  for (const [point, expected] of [[[57.1406, 50.2738], 60000], [[57.119, 50.260], 0]] as const) {
    const r = await app.inject({method: 'POST', url: route, payload: {...input, zoneId: 'batys', point, businessTypeId: 'grocery'}});
    assert.equal(r.statusCode, 200);
    const forecast = r.json().forecasts.find((f: {id:string}) => f.id === 'retail-m2');
    assert.equal(forecast.points.find((p: {year:number}) => p.year === 2026).value, 0);
    assert.equal(forecast.points.find((p: {year:number}) => p.year === 2028).value, expected);
  }
});

test('Gemini can request clarification or prompt a manual choice on failure', async t => {
  let reply = geminiOutput({ businessTypeId: null });
  const app = buildApp({ geminiKey: 'test-gemini-key', geminiFetch: async () => reply });
  t.after(() => app.close());
  const post = () => app.inject({ method: 'POST', url: route, payload: input });
  let result = await post();
  assert.equal(result.statusCode, 422);
  assert.equal(result.json().code, 'clarify-business');
  assert.ok(result.json().question);
  reply = new Response(null, { status: 503 });
  result = await post();
  assert.equal(result.statusCode, 422);
  assert.equal(result.json().code, 'choose-business-type');
});

test('the Vercel rewrite reaches the same input validation', async () => {
  const result = await handler.fetch(new Request('https://example.test/api?route=planner%2Fanalyze', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...input, scaleKm: 2 }),
  }));
  assert.equal(result.status, 400);
  assert.match((await result.json()).error, /масштаб/);
});

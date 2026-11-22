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

test('Gemini selects a catalogue type and focuses the explanation on an existing risk', async t => {
  const requests: unknown[] = [];
  const app = buildApp({
    geminiKey: 'test-gemini-key',
    geminiFetch: async (url, init) => {
      assert.match(String(url), /^https:\/\/generativelanguage\.googleapis\.com\//);
      assert.equal(new Headers(init?.headers).get('x-goog-api-key'), 'test-gemini-key');
      const body = JSON.parse(String(init?.body)) as {
        contents: { parts: { text: string }[] }[];
        generationConfig: { responseMimeType: string };
      };
      assert.equal(body.generationConfig.responseMimeType, 'application/json');
      const options = JSON.parse(body.contents[0].parts[0].text) as {
        catalog?: { id: string }[];
        factors?: { id: string; detail: string }[];
      };
      requests.push(options);
      if (options.catalog) {
        assert.equal(options.catalog.length, 9);
        return geminiOutput({ businessTypeId: business.id });
      }
      assert.ok(options.factors?.length);
      return geminiOutput({ factorId: options.factors[0].id });
    },
  });
  t.after(() => app.close());
  const result = await app.inject({ method: 'POST', url: route, payload: input });
  assert.equal(result.statusCode, 200);
  const report = result.json();
  assert.equal(requests.length, 2);
  assert.equal(report.assistant.provider, 'gemini');
  assert.ok(report.factors.some((factor: { detail: string }) => report.assistant.summary.endsWith(factor.detail)));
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

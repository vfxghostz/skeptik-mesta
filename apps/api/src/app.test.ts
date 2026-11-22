import assert from 'node:assert/strict';
import { test } from 'node:test';
import { assessScenario, scenarioCase } from '@skeptik/core';
import { buildApp } from './app';

test('the health, local case and deterministic assessment work without a key', async t => {
  const app = buildApp();
  t.after(() => app.close());

  const health = await app.inject({ method: 'GET', url: '/api/health' });
  assert.deepEqual(health.json(), { ok: true, assistant: 'demo' });
  const fixture = await app.inject({ method: 'GET', url: '/api/cases/alatau' });
  assert.equal(fixture.statusCode, 200);
  assert.equal(fixture.json().source.url, scenarioCase.source.url);
  assert.ok(fixture.json().roads.features.length > 100);

  const payload = { caseId: 'alatau', scenario: 'works' as const };
  const assessment = await app.inject({ method: 'POST', url: '/api/assess', payload });
  assert.equal(assessment.statusCode, 200);
  assert.deepEqual(assessment.json(), assessScenario(payload));
});

test('bad data is rejected and assistant shows an honest local fallback', async t => {
  const app = buildApp();
  t.after(() => app.close());

  const badThreshold = await app.inject({
    method: 'POST',
    url: '/api/assess',
    payload: { scenario: 'works', maxExtraMeters: -1 },
  });
  assert.equal(badThreshold.statusCode, 400);

  const response = await app.inject({
    method: 'POST',
    url: '/api/assistant',
    payload: { kind: 'review', scenario: 'works', businessDescription: 'Магазин по дороге домой' },
  });
  assert.equal(response.statusCode, 200);
  const result = response.json();
  assert.equal(result.status, 'demo');
  assert.equal(result.model, null);
  assert.ok(result.evidenceIds.includes(scenarioCase.source.id));
  assert.match(result.reason, /Ключ Gemini/);
});

test('the explicit reviewer action accepts a mocked live provider', async t => {
  const app = buildApp({
    assistant: async input => {
      assert.equal(input.kind, 'review');
      assert.equal(input.businessDescription, 'Магазин');
      return {
        status: 'live',
        model: 'gpt-6.2-astra',
        criteria: ['Подъезд на машине'],
        explanation: 'Объезд по схеме акимата.',
        evidenceIds: [scenarioCase.source.id],
        reason: null,
      };
    },
  });
  t.after(() => app.close());
  const response = await app.inject({
    method: 'POST',
    url: '/api/assistant',
    payload: { kind: 'review', scenario: 'works', businessDescription: ' Магазин ' },
  });
  assert.equal(response.statusCode, 200);
  assert.equal(response.json().model, 'gpt-6.2-astra');
});

test('the source check distinguishes a matching publication, changed text, and an outage', async t => {
  let html: string | null = '<p>С 13 ноября на участке проспекта Алатау от проспекта Абая до улицы Улугбека движение по объездной дороге.</p>';
  const app = buildApp({
    sourceFetch: async url => {
      assert.equal(url, scenarioCase.source.url);
      return new Response(html, {
        status: html === null ? 503 : 200,
        headers: { 'Content-Type': 'text/html; charset=utf-8' },
      });
    },
  });
  t.after(() => app.close());
  const verify = () => app.inject({ method: 'GET', url: '/api/cases/alatau/source-check' });
  assert.equal((await verify()).json().status, 'verified');
  html = '<p>Публикация обновлена.</p>';
  assert.equal((await verify()).json().status, 'changed');
  html = null;
  assert.equal((await verify()).json().status, 'unavailable');
});

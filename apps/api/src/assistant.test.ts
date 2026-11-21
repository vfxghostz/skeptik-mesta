import assert from 'node:assert/strict';
import { test } from 'node:test';
import { scenarioCase } from '@skeptik/core';
import { createAssistant, createLocalAssistant } from './assistant';

interface CapturedRequest {
  model: string;
  input: { content: { image_url?: string }[] }[];
  text: { format: { type: string } };
  store: boolean;
}

test('Sol and Astra requests validate structured data and Astra receives the source image', async () => {
  const sent: CapturedRequest[] = [];
  const mockFetch: typeof fetch = async (url, init) => {
    assert.equal(String(url), 'https://api.openai.com/v1/responses');
    const input = JSON.parse(String(init?.body)) as CapturedRequest;
    sent.push(input);
    return Response.json({
      id: 'resp_test',
      object: 'response',
      status: 'completed',
      output: [{
        id: 'msg_test',
        type: 'message',
        role: 'assistant',
        status: 'completed',
        content: [{
          type: 'output_text',
          annotations: [],
          text: JSON.stringify({
            orderedCriteria: ['entrance-access'],
            focus: 'entrance-access',
            diagramFinding: input.model === 'gpt-6.2-astra' ? 'east-two-way' : 'not-reviewed',
            evidenceIds: [scenarioCase.source.id],
          }),
        }],
      }],
    });
  };
  const assistant = createAssistant('test-model-key', mockFetch);
  const request = { scenario: 'works' as const, businessDescription: 'Небольшой магазин' };
  const criteria = await assistant({ ...request, kind: 'criteria' });
  const review = await assistant({ ...request, kind: 'review' });

  assert.equal(criteria.status, 'live');
  assert.equal(criteria.model, 'gpt-6.2-sol');
  assert.equal(criteria.criteria[0], 'Доступ к входу');
  assert.equal(review.status, 'live');
  assert.equal(review.model, 'gpt-6.2-astra');
  assert.equal(sent[0].input[0].content.length, 1);
  assert.equal(sent[1].input[0].content[1].image_url, scenarioCase.source.diagramUrl);
  assert.equal(sent[0].text.format.type, 'json_schema');
  assert.equal(sent[0].store, false);
});

test('provider errors keep the identified evidence and deterministic demo result', async () => {
  const assistant = createAssistant('test-model-key', async () => Response.json({
    error: { message: 'Service unavailable' },
  }, { status: 503 }));
  const result = await assistant({ kind: 'criteria', scenario: 'works', businessDescription: 'Магазин' });
  assert.equal(result.status, 'demo');
  assert.equal(result.model, null);
  assert.ok(result.evidenceIds.includes(scenarioCase.source.id));
  assert.match(result.reason ?? '', /OpenAI сейчас недоступен/);
});

test('local Qwen processes criteria and the source image using only the loopback endpoint', async () => {
  const requests: { messages: { content: string | { type: string; image_url?: { url: string } }[] }[] }[] = [];
  const model = createLocalAssistant({
    readDiagram: async () => 'data:image/jpeg;base64,TEST',
    readToken: async () => 'test-runtime-token',
    fetcher: async (url, init) => {
      assert.equal(new Headers(init?.headers).get('authorization'), 'Bearer test-runtime-token');
      if (String(url) === 'http://127.0.0.1:8788/health') return Response.json({ status: 'ok' });
      assert.equal(String(url), 'http://127.0.0.1:8788/v1/chat/completions');
      const payload = JSON.parse(String(init?.body));
      assert.equal(payload.response_format.type, 'json_schema');
      requests.push(payload);
      return Response.json({ choices: [{ message: { content: JSON.stringify({
        orderedCriteria: ['entrance-access'],
        focus: 'entrance-access',
        diagramFinding: requests.length === 1 ? 'not-reviewed' : 'east-two-way',
        evidenceIds: [scenarioCase.source.id],
      }) } }] });
    },
  });
  const input = { scenario: 'works' as const, businessDescription: 'Пеший доступ к магазину' };
  assert.equal(await model.ready(), true);
  const criteria = await model.run({ ...input, kind: 'criteria' });
  const review = await model.run({ ...input, kind: 'review' });
  assert.equal(criteria.model, 'qwen3-vl-2b');
  assert.equal(criteria.criteria[0], 'Доступ к входу');
  assert.equal(review.model, 'qwen3-vl-2b');
  const visionInput = requests[1].messages[1].content;
  assert.ok(Array.isArray(visionInput));
  assert.equal(visionInput[1].image_url?.url, 'data:image/jpeg;base64,TEST');
});

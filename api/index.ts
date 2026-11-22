import { assessScenario, scenarioCase } from '../packages/core/src/index.js';
import { createScenarioAssistant } from '../apps/api/src/assistant.js';
import { createPlannerAnalysis } from '../apps/api/src/planner.js';
import { assessmentInput, assistantInput, checkOfficialSource, inputErrors } from '../apps/api/src/scenario.js';

const geminiKey = process.env.GEMINI_API_KEY?.trim() || undefined;
const assistant = createScenarioAssistant(geminiKey);
const analyzePlanner = createPlannerAnalysis({ geminiKey });

function json(body: unknown, status = 200): Response {
  return Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } });
}

const routes = new Map<string, 'GET' | 'POST'>([
  ['/api/health', 'GET'],
  ['/api/cases/alatau', 'GET'],
  ['/api/cases/alatau/source-check', 'GET'],
  ['/api/assess', 'POST'],
  ['/api/assistant', 'POST'],
  ['/api/planner/analyze', 'POST'],
]);

export default {
  async fetch(request: Request): Promise<Response> {
    const path = new URL(request.url);
    const rewrite = path.searchParams.get('route') ?? '';
    const route = path.pathname === '/api' || path.pathname === '/api/'
      ? `/api/${rewrite.replace(/^\/+/, '')}`
      : path.pathname;
    const method = routes.get(route);
    if (!method) return json({ error: 'Маршрут недоступен.' }, 404);
    if (method !== request.method) return new Response(null, { status: 405, headers: { Allow: method } });
    if (method === 'GET') {
      if (route === '/api/health') {
        return json(geminiKey ? { ok: true, assistant: 'live', provider: 'gemini' } : { ok: true, assistant: 'demo' });
      }
      if (route === '/api/cases/alatau') return json(scenarioCase);
      return json(await checkOfficialSource());
    }
    if (request.headers.get('content-type')?.split(';')[0]?.trim() !== 'application/json') {
      return json({ error: 'Ожидается JSON.' }, 415);
    }
    if (Number(request.headers.get('content-length')) > 8_192) {
      return json({ error: 'Запрос слишком большой.' }, 413);
    }
    const raw = await request.text();
    if (Buffer.byteLength(raw) > 8_192) return json({ error: 'Запрос слишком большой.' }, 413);
    let body: unknown;
    try {
      body = JSON.parse(raw);
    } catch {
      return json({ error: 'Некорректный JSON.' }, 400);
    }
    if (route === '/api/assess') {
      const input = assessmentInput.safeParse(body);
      return input.success ? json(assessScenario(input.data)) : json({ error: inputErrors.assessment }, 400);
    }
    if (route === '/api/planner/analyze') {
      const result = await analyzePlanner(body);
      return json(result.body, result.status);
    }
    const input = assistantInput.safeParse(body);
    return input.success ? json(await assistant(input.data)) : json({ error: inputErrors.assistant }, 400);
  },
};

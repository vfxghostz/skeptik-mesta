import Fastify from 'fastify';
import { assessScenario, scenarioCase } from '../../../packages/core/src/index.js';
import { createScenarioAssistant, type Assistant } from './assistant.js';
import { createPlannerAnalysis } from './planner.js';
import { assessmentInput, assistantInput, checkOfficialSource, inputErrors } from './scenario.js';
export type { SourceCheck } from './scenario.js';

export function buildApp(options: {
  geminiKey?: string;
  assistant?: Assistant;
  logger?: boolean;
  sourceFetch?: typeof fetch;
  geminiFetch?: typeof fetch;
} = {}) {
  const app = Fastify({ logger: options.logger ?? false, bodyLimit: 8_192 });
  const assistant = options.assistant ?? createScenarioAssistant(options.geminiKey, options.geminiFetch);
  const analyzePlanner = createPlannerAnalysis({ geminiKey: options.geminiKey, fetcher: options.geminiFetch });

  app.get('/api/health', async () => {
    if (options.geminiKey) return { ok: true, assistant: 'live', provider: 'gemini' };
    return { ok: true, assistant: options.assistant ? 'live' : 'demo' };
  });
  app.get('/api/cases/alatau', async () => scenarioCase);
  app.get('/api/cases/alatau/source-check', async (_request, reply) => {
    reply.header('Cache-Control', 'no-store');
    return checkOfficialSource(options.sourceFetch ?? fetch);
  });

  app.post('/api/assess', async (request, reply) => {
    const input = assessmentInput.safeParse(request.body);
    if (!input.success) return reply.code(400).send({ error: inputErrors.assessment });
    return assessScenario(input.data);
  });

  app.post('/api/assistant', async (request, reply) => {
    const input = assistantInput.safeParse(request.body);
    if (!input.success) return reply.code(400).send({ error: inputErrors.assistant });
    return assistant(input.data);
  });

  app.post('/api/planner/analyze', async (request, reply) => {
    const result = await analyzePlanner(request.body);
    return reply.header('Cache-Control', 'no-store').code(result.status).send(result.body);
  });

  return app;
}

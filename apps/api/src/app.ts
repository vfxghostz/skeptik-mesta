import Fastify from 'fastify';
import { assessScenario, scenarioCase } from '../../../packages/core/src/index.js';
import { createAssistant, type Assistant, type createLocalAssistant } from './assistant.js';
import { assessmentInput, assistantInput, checkOfficialSource, inputErrors } from './scenario.js';
export type { SourceCheck } from './scenario.js';

export function buildApp(options: {
  apiKey?: string;
  assistant?: Assistant;
  localModel?: ReturnType<typeof createLocalAssistant>;
  logger?: boolean;
  sourceFetch?: typeof fetch;
} = {}) {
  const app = Fastify({ logger: options.logger ?? false, bodyLimit: 8_192 });
  const assistant = options.assistant ?? options.localModel?.run ?? createAssistant(options.apiKey);

  app.get('/api/health', async () => {
    if (options.localModel) {
      return { ok: true, assistant: await options.localModel.ready() ? 'live' : 'demo', provider: 'local' };
    }
    return { ok: true, assistant: options.apiKey || options.assistant ? 'live' : 'demo' };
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

  return app;
}

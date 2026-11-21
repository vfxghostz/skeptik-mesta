import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { buildApp } from './app';
import { createLocalAssistant } from './assistant';

const rootEnvironment = fileURLToPath(new URL('../../../.env', import.meta.url));
if (existsSync(rootEnvironment)) process.loadEnvFile(rootEnvironment);

const diagram = new URL('../../../.local-ai/source/alatau.jpeg', import.meta.url);
const tokenFile = new URL('../../../.local-ai/runtime-token.txt', import.meta.url);
const localModel = process.env.SKEPTIK_LOCAL_AI === '1'
  ? createLocalAssistant({
    readDiagram: async () => `data:image/jpeg;base64,${(await readFile(diagram)).toString('base64')}`,
    readToken: async () => (await readFile(tokenFile, 'utf8')).trim(),
  })
  : undefined;
const app = buildApp({ apiKey: process.env.OPENAI_API_KEY?.trim(), localModel, logger: true });

try {
  await app.listen({ host: '127.0.0.1', port: Number(process.env.API_PORT ?? '8787') });
} catch (error) {
  app.log.error(error);
  process.exitCode = 1;
}

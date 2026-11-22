import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { buildApp } from './app';

const rootEnvironment = fileURLToPath(new URL('../../../.env', import.meta.url));
if (existsSync(rootEnvironment)) process.loadEnvFile(rootEnvironment);

const app = buildApp({ geminiKey: process.env.GEMINI_API_KEY?.trim() || undefined, logger: true });

try {
  await app.listen({ host: '127.0.0.1', port: Number(process.env.API_PORT ?? '8787') });
} catch (error) {
  app.log.error(error);
  process.exitCode = 1;
}

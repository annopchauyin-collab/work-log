import { env, validateEnv } from './config/env.js';
import { buildApp } from './app.js';

async function start() {
  validateEnv();
  const app = await buildApp();
  await app.listen({ port: env.port, host: '0.0.0.0' });
  console.log(`Worklog Hub listening on http://0.0.0.0:${env.port} (${env.nodeEnv})`);
}

start().catch((err) => {
  console.error('Failed to start Worklog Hub:', err);
  process.exit(1);
});

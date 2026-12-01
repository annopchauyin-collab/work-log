import { query } from '../db/index.js';

export async function healthRoutes(fastify) {
  fastify.get('/api/health', { logLevel: 'silent' }, async () => {
    await query('SELECT 1');
    return { status: 'ok', database: 'postgresql', timestamp: new Date().toISOString() };
  });
}

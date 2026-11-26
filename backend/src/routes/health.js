import { getDb } from '../db/index.js';

export async function healthRoutes(fastify) {
  fastify.get('/api/health', { logLevel: 'silent' }, async () => {
    const db = getDb();
    db.prepare('SELECT 1').get();
    return { status: 'ok', timestamp: new Date().toISOString() };
  });
}

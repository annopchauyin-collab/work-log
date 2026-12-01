import { z } from 'zod';
import {
  authenticateGatewayKey,
  createGatewayKey,
  deleteGatewayKey,
  extractGatewayKeyFromRequest,
  forwardGeminiProxyRequest,
  listGatewayKeys,
  updateGatewayKey,
} from '../services/aiGatewayService.js';

const createKeySchema = z.object({
  name: z.string().min(1).max(100),
  description: z.string().max(500).nullable().optional(),
  monthly_budget_usd: z.union([z.coerce.number().positive(), z.null()]).optional(),
});

const updateKeySchema = z.object({
  name: z.string().min(1).max(100).optional(),
  description: z.string().max(500).nullable().optional(),
  is_active: z.boolean().optional(),
  monthly_budget_usd: z.union([z.coerce.number().positive(), z.null()]).optional(),
});

export async function aiGatewayRoutes(fastify, opts = {}) {
  fastify.get('/api/ai-gateway/keys', async (request) => {
    return { items: await listGatewayKeys(request.user.userId) };
  });

  fastify.post('/api/ai-gateway/keys', async (request, reply) => {
    const parsed = createKeySchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'Invalid gateway key payload', details: parsed.error.flatten() });
    }
    const created = await createGatewayKey(request.user.userId, parsed.data);
    return reply.code(201).send(created);
  });

  fastify.patch('/api/ai-gateway/keys/:id', async (request, reply) => {
    const parsed = updateKeySchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'Invalid gateway key update payload', details: parsed.error.flatten() });
    }
    const updated = await updateGatewayKey(request.user.userId, request.params.id, parsed.data);
    if (!updated) return reply.code(404).send({ error: 'Gateway key not found.' });
    return updated;
  });

  fastify.delete('/api/ai-gateway/keys/:id', async (request, reply) => {
    const deleted = await deleteGatewayKey(request.user.userId, request.params.id);
    if (!deleted) return reply.code(404).send({ error: 'Gateway key not found.' });
    return { deleted: true };
  });

  fastify.post(
    '/api/ai-proxy/:version/models/:modelAction',
    { bodyLimit: 50 * 1024 * 1024 },
    async (request, reply) => {
      const rawKey = extractGatewayKeyFromRequest(request);
      const auth = await authenticateGatewayKey(rawKey);
      if (!auth) {
        return reply.code(401).send({
          error: {
            code: 401,
            message: 'Invalid or inactive AI Gateway API key.',
            status: 'UNAUTHENTICATED',
          },
        });
      }

      if (auth.budgetExceeded) {
        return reply.code(429).send({
          error: {
            code: 429,
            message: `Monthly budget limit ($${auth.budget}) exceeded for key "${auth.keyRow.name}".`,
            status: 'RESOURCE_EXHAUSTED',
          },
        });
      }

      const abortController = new AbortController();
      request.raw.on('close', () => {
        if (!request.raw.complete) {
          abortController.abort();
        }
      });

      const result = await forwardGeminiProxyRequest({
        version: request.params.version,
        modelAction: request.params.modelAction,
        query: request.query,
        body: request.body,
        keyRow: auth.keyRow,
        abortSignal: abortController.signal,
        fetchImpl: opts.proxyFetch,
      });

      return reply.code(result.statusCode).send(result.payload);
    }
  );
}

import { z } from 'zod';
import {
  authenticateWebhookRequest,
  handleGrafanaWebhook,
  handleRelayNotification,
} from '../services/webhookService.js';

const relaySchema = z
  .object({
    title: z.string().max(150).optional(),
    message: z.string().max(20000).optional(),
    text: z.string().max(20000).optional(),
    body: z.string().max(20000).optional(),
    source: z.string().max(80).optional().default('external'),
    type: z.string().max(80).optional().default('external_notify'),
  })
  .refine((d) => Boolean((d.message || d.text || d.body || '').trim()), {
    message: 'message (or text/body) is required.',
  });

export async function webhookRoutes(fastify, opts = {}) {
  // Per-user webhook key authentication: routes notifications exclusively to the owning user
  fastify.addHook('preHandler', async (request, reply) => {
    const auth = await authenticateWebhookRequest(request);
    if (!auth) {
      return reply.code(401).send({ error: 'Invalid or inactive user webhook key.' });
    }
    request.webhookAuth = auth;
  });

  fastify.post('/api/webhooks/notify', async (request, reply) => {
    const parsed = relaySchema.safeParse(request.body || {});
    if (!parsed.success) {
      return reply.code(400).send({ error: 'Invalid notify payload', details: parsed.error.flatten() });
    }
    const rawMsg = parsed.data.message || parsed.data.text || parsed.data.body || '';
    return handleRelayNotification(request.webhookAuth.userId, {
      title: parsed.data.title,
      message: rawMsg,
      source: parsed.data.source,
      type: parsed.data.type,
    });
  });

  fastify.post('/api/webhooks/grafana', async (request) => {
    return handleGrafanaWebhook(request.webhookAuth.userId, request.body || {}, {
      aiClient: opts.aiClient,
    });
  });
}

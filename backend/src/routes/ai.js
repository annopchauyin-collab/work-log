import { z } from 'zod';
import { handleAiChat, summarizeWorkItems } from '../services/aiService.js';

const summarizeSchema = z.object({
  start_date: z.string().optional(),
  end_date: z.string().optional(),
  project_id: z.union([z.coerce.number().int().positive(), z.literal(''), z.null()]).optional(),
  source_type: z.enum(['git', 'manual']).optional(),
  category_id: z.union([z.coerce.number().int().positive(), z.literal(''), z.null()]).optional(),
  category: z.string().optional(),
  status: z.enum(['done', 'in_progress', 'blocker']).optional(),
  is_pinned: z.boolean().optional(),
  q: z.string().optional(),
  tone: z.enum(['executive', 'technical', 'line']).optional().default('executive'),
});

const chatSchema = z.object({
  message: z.string().min(1).max(4000),
});

export async function aiRoutes(fastify, opts = {}) {
  fastify.post('/api/ai/summarize', async (request, reply) => {
    const parsed = summarizeSchema.safeParse(request.body || {});
    if (!parsed.success) {
      return reply.code(400).send({ error: 'Invalid summarize payload', details: parsed.error.flatten() });
    }
    return summarizeWorkItems(parsed.data, { aiClient: opts.aiClient });
  });

  fastify.post('/api/ai/chat', async (request, reply) => {
    const parsed = chatSchema.safeParse(request.body || {});
    if (!parsed.success) {
      return reply.code(400).send({ error: 'Message is required.' });
    }
    return handleAiChat(parsed.data.message, { aiClient: opts.aiClient });
  });
}

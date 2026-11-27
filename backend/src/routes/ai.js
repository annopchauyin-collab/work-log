import { z } from 'zod';
import {
  clearChatMessages,
  handleAiChat,
  listChatMessages,
  saveChatMessage,
  summarizeWorkItems,
} from '../services/aiService.js';
import { clearAiUsageLogs, getAiUsageSummary } from '../services/aiUsageService.js';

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
  fastify.get('/api/ai/usage', async (request) => {
    const q = request.query || {};
    return getAiUsageSummary({
      days: q.days !== undefined ? Number(q.days) : 30,
      start_date: q.start_date || null,
      end_date: q.end_date || null,
      feature: q.feature || null,
      model: q.model || null,
      limit: q.limit ? Number(q.limit) : 100,
    });
  });

  fastify.delete('/api/ai/usage', async () => {
    clearAiUsageLogs();
    return { cleared: true };
  });

  fastify.post('/api/ai/summarize', async (request, reply) => {
    const parsed = summarizeSchema.safeParse(request.body || {});
    if (!parsed.success) {
      return reply.code(400).send({ error: 'Invalid summarize payload', details: parsed.error.flatten() });
    }
    return summarizeWorkItems(parsed.data, { aiClient: opts.aiClient });
  });

  fastify.get('/api/ai/chat/history', async (request) => {
    const limit = request.query?.limit ? Number(request.query.limit) : 100;
    return { items: listChatMessages(limit) };
  });

  fastify.delete('/api/ai/chat/history', async () => {
    clearChatMessages();
    return { cleared: true };
  });

  fastify.post('/api/ai/chat', async (request, reply) => {
    const parsed = chatSchema.safeParse(request.body || {});
    if (!parsed.success) {
      return reply.code(400).send({ error: 'Message is required.' });
    }
    saveChatMessage({ role: 'user', message: parsed.data.message });
    try {
      const result = await handleAiChat(parsed.data.message, { aiClient: opts.aiClient });
      saveChatMessage({
        role: 'assistant',
        message: result.answer_markdown,
        data: result,
      });
      return result;
    } catch (err) {
      saveChatMessage({
        role: 'assistant',
        message: err instanceof Error ? err.message : 'เกิดข้อผิดพลาดในการเชื่อมต่อ AI',
        is_error: true,
      });
      throw err;
    }
  });
}

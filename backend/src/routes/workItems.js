import { z } from 'zod';
import {
  createWorkItem,
  deleteWorkItem,
  listWorkItems,
  updateWorkItem,
} from '../services/workItemService.js';
import {
  analyzeCommitRisk,
  getCommitRiskReview,
  sendCommitRiskToTelegram,
  updateCommitRiskChecklist,
} from '../services/commitRiskService.js';

const dateRegex = /^\d{4}-\d{2}-\d{2}$/;
const timeRegex = /^\d{2}:\d{2}(:\d{2})?$/;

const createWorkItemSchema = z
  .object({
    project_id: z.coerce.number().int().positive().nullable().optional(),
    work_date: z.string().regex(dateRegex, 'work_date must be YYYY-MM-DD'),
    started_date: z.union([z.string().regex(dateRegex, 'started_date must be YYYY-MM-DD'), z.literal(''), z.null()]).optional(),
    work_time: z.string().regex(timeRegex, 'work_time must be HH:MM or HH:MM:SS').nullable().optional(),
    category_id: z.coerce.number().int().positive().nullable().optional(),
    category_name: z.string().min(1).max(100).optional(),
    category: z.string().min(1).max(100).optional(),
    title: z.string().min(1).max(255),
    summary: z.string().max(5000).nullable().optional(),
    technical_detail: z.string().max(10000).nullable().optional(),
    status: z.enum(['done', 'in_progress', 'blocker']).optional().default('done'),
    is_pinned: z.boolean().optional().default(false),
  })
  .refine((d) => Boolean(d.category_id || d.category_name || d.category), {
    message: 'category_id or category_name is required.',
  });

const updateWorkItemSchema = z.object({
  project_id: z.coerce.number().int().positive().nullable().optional(),
  work_date: z.string().regex(dateRegex).optional(),
  started_date: z.union([z.string().regex(dateRegex, 'started_date must be YYYY-MM-DD'), z.literal(''), z.null()]).optional(),
  work_time: z.string().regex(timeRegex, 'work_time must be HH:MM or HH:MM:SS').nullable().optional(),
  category_id: z.coerce.number().int().positive().optional(),
  category_name: z.string().min(1).max(100).optional(),
  category: z.string().min(1).max(100).optional(),
  title: z.string().min(1).max(255).optional(),
  summary: z.string().max(5000).nullable().optional(),
  technical_detail: z.string().max(10000).nullable().optional(),
  status: z.enum(['done', 'in_progress', 'blocker']).optional(),
  is_pinned: z.boolean().optional(),
});

export async function workItemRoutes(fastify) {
  fastify.get('/api/work-items', async (request) => {
    const q = request.query || {};
    const items = await listWorkItems(request.user.userId, {
      start_date: q.start_date,
      end_date: q.end_date,
      project_id: q.project_id,
      source_type: q.source_type,
      category_id: q.category_id,
      category: q.category,
      status: q.status,
      is_pinned: q.is_pinned,
      q: q.q,
    });
    return { items, count: items.length };
  });

  fastify.post('/api/work-items', async (request, reply) => {
    const parsed = createWorkItemSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'Invalid work item payload', details: parsed.error.flatten() });
    }
    const result = await createWorkItem(request.user.userId, { ...parsed.data, source_type: 'manual' });
    return reply.code(201).send(result);
  });

  fastify.patch('/api/work-items/:id', async (request, reply) => {
    const parsed = updateWorkItemSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'Invalid work item update payload', details: parsed.error.flatten() });
    }
    const updated = await updateWorkItem(request.user.userId, request.params.id, parsed.data);
    if (!updated) return reply.code(404).send({ error: 'Work item not found.' });
    return updated;
  });

  fastify.delete('/api/work-items/:id', async (request, reply) => {
    const deleted = await deleteWorkItem(request.user.userId, request.params.id);
    if (!deleted) return reply.code(404).send({ error: 'Work item not found.' });
    return { deleted: true };
  });

  fastify.get('/api/work-items/:id/risk-review', async (request, reply) => {
    const review = await getCommitRiskReview(request.user.userId, request.params.id);
    if (!review) return reply.code(404).send({ error: 'Risk review not found.' });
    return review;
  });

  fastify.post('/api/work-items/:id/analyze-risk', async (request) => {
    const force = Boolean(request.body?.force);
    return analyzeCommitRisk(request.user.userId, request.params.id, { force });
  });

  fastify.patch('/api/work-items/:id/risk-review/checklist', async (request, reply) => {
    const schema = z.object({ checked_checklist: z.array(z.number().int().min(0)) });
    const parsed = schema.safeParse(request.body || {});
    if (!parsed.success) {
      return reply.code(400).send({ error: 'Invalid checklist payload' });
    }
    return updateCommitRiskChecklist(request.user.userId, request.params.id, parsed.data.checked_checklist);
  });

  fastify.post('/api/work-items/:id/risk-review/telegram', async (request) => {
    return sendCommitRiskToTelegram(request.user.userId, request.params.id);
  });
}

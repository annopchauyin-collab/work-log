import { z } from 'zod';
import {
  createCategory,
  deleteCategory,
  listCategories,
  mergeCategories,
  renameCategory,
} from '../services/categoryService.js';

const nameSchema = z.object({
  name: z.string().min(1).max(100),
});

const mergeSchema = z.object({
  source_id: z.coerce.number().int().positive(),
  target_id: z.coerce.number().int().positive(),
});

export async function categoryRoutes(fastify) {
  fastify.get('/api/categories', async () => {
    return { items: listCategories() };
  });

  fastify.post('/api/categories', async (request, reply) => {
    const parsed = nameSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'Category name is required.' });
    }
    const { category, created } = createCategory(parsed.data.name);
    return reply.code(created ? 201 : 200).send({ ...category, created });
  });

  fastify.patch('/api/categories/:id', async (request, reply) => {
    const parsed = nameSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'Valid category name is required.' });
    }
    const updated = renameCategory(request.params.id, parsed.data.name);
    if (!updated) return reply.code(404).send({ error: 'Category not found.' });
    return updated;
  });

  fastify.post('/api/categories/merge', async (request, reply) => {
    const parsed = mergeSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'source_id and target_id are required.' });
    }
    return mergeCategories(parsed.data.source_id, parsed.data.target_id);
  });

  fastify.delete('/api/categories/:id', async (request, reply) => {
    const result = deleteCategory(request.params.id);
    if (!result.deleted) return reply.code(404).send({ error: 'Category not found.' });
    return result;
  });
}

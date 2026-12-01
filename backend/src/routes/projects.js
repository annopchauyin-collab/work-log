import { z } from 'zod';
import {
  createProject,
  deleteProject,
  listProjects,
  updateProject,
} from '../services/projectService.js';

const createProjectSchema = z.object({
  name: z.string().min(1).max(100),
  slug: z.string().min(1).max(100),
  description: z.string().max(1000).nullable().optional(),
  color: z.string().regex(/^#[0-9A-Fa-f]{6}$/).optional().default('#3B82F6'),
});

const updateProjectSchema = z.object({
  name: z.string().min(1).max(100).optional(),
  slug: z.string().min(1).max(100).optional(),
  description: z.string().max(1000).nullable().optional(),
  color: z.string().regex(/^#[0-9A-Fa-f]{6}$/).optional(),
  is_active: z.boolean().optional(),
});

export async function projectRoutes(fastify) {
  fastify.get('/api/projects', async (request) => {
    const includeInactive = request.query?.active_only !== 'true';
    return { items: await listProjects(request.user.userId, { includeInactive }) };
  });

  fastify.post('/api/projects', async (request, reply) => {
    const parsed = createProjectSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'Invalid project payload', details: parsed.error.flatten() });
    }
    try {
      const project = await createProject(request.user.userId, parsed.data);
      return reply.code(201).send(project);
    } catch (err) {
      if (String(err.code) === '23505') {
        return reply.code(409).send({ error: `Project slug "${parsed.data.slug}" already exists.` });
      }
      throw err;
    }
  });

  fastify.patch('/api/projects/:id', async (request, reply) => {
    const parsed = updateProjectSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'Invalid project update payload', details: parsed.error.flatten() });
    }
    try {
      const updated = await updateProject(request.user.userId, request.params.id, parsed.data);
      if (!updated) return reply.code(404).send({ error: 'Project not found.' });
      return updated;
    } catch (err) {
      if (String(err.code) === '23505') {
        return reply.code(409).send({ error: 'Project slug already exists.' });
      }
      throw err;
    }
  });

  fastify.delete('/api/projects/:id', async (request, reply) => {
    const result = await deleteProject(request.user.userId, request.params.id);
    if (!result.deleted) return reply.code(404).send({ error: 'Project not found.' });
    return result;
  });
}

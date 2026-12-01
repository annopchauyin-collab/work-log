import { z } from 'zod';
import {
  createRepository,
  deleteRepository,
  listRepositories,
  listSyncLogs,
  updateRepository,
} from '../services/repoService.js';
import {
  syncAllRepositories,
  syncRepository,
  testRepositoryConnection,
} from '../services/gitSyncService.js';
import { encryptSecret } from '../utils/crypto.js';

const createRepoSchema = z.object({
  project_id: z.coerce.number().int().positive(),
  name: z.string().min(1).max(100),
  repo_url: z.string().min(1).max(1000),
  branch: z.string().min(1).max(100).optional().default('main'),
  auth_type: z.enum(['none', 'token', 'ssh']).optional().default('none'),
  token: z.string().max(1000).nullable().optional(),
  author_emails: z.string().min(1).max(1000),
  is_active: z.boolean().optional().default(true),
});

const updateRepoSchema = z.object({
  project_id: z.coerce.number().int().positive().optional(),
  name: z.string().min(1).max(100).optional(),
  repo_url: z.string().min(1).max(1000).optional(),
  branch: z.string().min(1).max(100).optional(),
  auth_type: z.enum(['none', 'token', 'ssh']).optional(),
  token: z.string().max(1000).nullable().optional(),
  author_emails: z.string().min(1).max(1000).optional(),
  is_active: z.boolean().optional(),
});

const testPreviewSchema = z.object({
  repo_url: z.string().min(1).max(1000),
  branch: z.string().min(1).max(100).optional().default('main'),
  auth_type: z.enum(['none', 'token', 'ssh']).optional().default('none'),
  token: z.string().max(1000).nullable().optional(),
});

const syncBodySchema = z.object({
  since_days: z.coerce.number().int().positive().max(3650).optional(),
});

const syncAllBodySchema = z.object({
  since_days: z.coerce.number().int().positive().max(3650).optional(),
  stale_only: z.boolean().optional().default(false),
  max_age_hours: z.coerce.number().positive().max(8760).optional().default(24),
});

export async function repositoryRoutes(fastify) {
  fastify.get('/api/repositories', async (request) => {
    const [items, sync_logs] = await Promise.all([
      listRepositories(request.user.userId),
      listSyncLogs(request.user.userId, { limit: 30 }),
    ]);
    return { items, sync_logs };
  });

  fastify.get('/api/repositories/:id/logs', async (request) => {
    return {
      items: await listSyncLogs(request.user.userId, {
        repositoryId: request.params.id,
        limit: 30,
      }),
    };
  });

  fastify.post('/api/repositories', async (request, reply) => {
    const parsed = createRepoSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'Invalid repository payload', details: parsed.error.flatten() });
    }
    const repo = await createRepository(request.user.userId, parsed.data);
    return reply.code(201).send(repo);
  });

  fastify.patch('/api/repositories/:id', async (request, reply) => {
    const parsed = updateRepoSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'Invalid repository update payload', details: parsed.error.flatten() });
    }
    const updated = await updateRepository(request.user.userId, request.params.id, parsed.data);
    if (!updated) return reply.code(404).send({ error: 'Repository not found.' });
    return updated;
  });

  fastify.delete('/api/repositories/:id', async (request, reply) => {
    const deleted = await deleteRepository(request.user.userId, request.params.id);
    if (!deleted) return reply.code(404).send({ error: 'Repository not found.' });
    return { deleted: true };
  });

  fastify.post('/api/repositories/test-connection', async (request, reply) => {
    const parsed = testPreviewSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'Invalid connection test payload' });
    }
    const tempRepo = {
      repo_url: parsed.data.repo_url,
      branch: parsed.data.branch,
      auth_type: parsed.data.auth_type,
      encrypted_token:
        parsed.data.auth_type === 'token' && parsed.data.token
          ? encryptSecret(parsed.data.token)
          : null,
    };
    return testRepositoryConnection(request.user.userId, tempRepo);
  });

  fastify.post('/api/repositories/:id/test-connection', async (request) => {
    return testRepositoryConnection(request.user.userId, request.params.id);
  });

  fastify.post('/api/repositories/sync-all', async (request, reply) => {
    const parsed = syncAllBodySchema.safeParse(request.body || {});
    if (!parsed.success) {
      return reply.code(400).send({ error: 'Invalid sync-all options' });
    }
    return syncAllRepositories(request.user.userId, {
      sinceDays: parsed.data.since_days,
      staleOnly: parsed.data.stale_only,
      maxAgeHours: parsed.data.max_age_hours,
    });
  });

  fastify.post('/api/repositories/:id/sync', async (request, reply) => {
    const parsed = syncBodySchema.safeParse(request.body || {});
    if (!parsed.success) {
      return reply.code(400).send({ error: 'Invalid sync options' });
    }
    return syncRepository(request.user.userId, request.params.id, {
      sinceDays: parsed.data.since_days,
    });
  });
}

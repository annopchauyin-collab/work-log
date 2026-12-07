import { z } from 'zod';
import {
  createRepository,
  deleteRepository,
  getRepositoryById,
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
  auth_username: z.string().max(200).nullable().optional(),
  token: z.string().max(1000).nullable().optional(),
  copy_token_from_repo_id: z.coerce.number().int().positive().nullable().optional(),
  author_emails: z.string().min(1).max(1000),
  is_active: z.boolean().optional().default(true),
});

const updateRepoSchema = z.object({
  project_id: z.coerce.number().int().positive().optional(),
  name: z.string().min(1).max(100).optional(),
  repo_url: z.string().min(1).max(1000).optional(),
  branch: z.string().min(1).max(100).optional(),
  auth_type: z.enum(['none', 'token', 'ssh']).optional(),
  auth_username: z.string().max(200).nullable().optional(),
  token: z.string().max(1000).nullable().optional(),
  clear_token: z.boolean().optional(),
  copy_token_from_repo_id: z.coerce.number().int().positive().nullable().optional(),
  author_emails: z.string().min(1).max(1000).optional(),
  is_active: z.boolean().optional(),
});

const testPreviewSchema = z.object({
  repository_id: z.coerce.number().int().positive().nullable().optional(),
  repo_url: z.string().min(1).max(1000),
  branch: z.string().min(1).max(100).optional().default('main'),
  auth_type: z.enum(['none', 'token', 'ssh']).optional().default('none'),
  auth_username: z.string().max(200).nullable().optional(),
  token: z.string().max(1000).nullable().optional(),
  clear_token: z.boolean().optional(),
  copy_token_from_repo_id: z.coerce.number().int().positive().nullable().optional(),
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
  fastify.get('/api/repositories', async () => {
    return {
      items: listRepositories(),
      sync_logs: listSyncLogs({ limit: 30 }),
    };
  });

  fastify.get('/api/repositories/:id/logs', async (request) => {
    return { items: listSyncLogs({ repositoryId: request.params.id, limit: 30 }) };
  });

  fastify.post('/api/repositories', async (request, reply) => {
    const parsed = createRepoSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'Invalid repository payload', details: parsed.error.flatten() });
    }
    const repo = createRepository(parsed.data);
    return reply.code(201).send(repo);
  });

  fastify.patch('/api/repositories/:id', async (request, reply) => {
    const parsed = updateRepoSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'Invalid repository update payload', details: parsed.error.flatten() });
    }
    const updated = updateRepository(request.params.id, parsed.data);
    if (!updated) return reply.code(404).send({ error: 'Repository not found.' });
    return updated;
  });

  fastify.delete('/api/repositories/:id', async (request, reply) => {
    const deleted = deleteRepository(request.params.id);
    if (!deleted) return reply.code(404).send({ error: 'Repository not found.' });
    return { deleted: true };
  });

  // Allow testing unsaved repo credentials directly from the Add Repo form
  fastify.post('/api/repositories/test-connection', async (request, reply) => {
    const parsed = testPreviewSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'Invalid connection test payload' });
    }
    let encryptedToken = null;
    let authUsername = parsed.data.auth_username ? parsed.data.auth_username.trim() : null;
    if (parsed.data.auth_type === 'token' || parsed.data.auth_type === 'ssh') {
      if (parsed.data.clear_token) {
        encryptedToken = null;
      } else if (parsed.data.token) {
        encryptedToken = encryptSecret(parsed.data.token);
      } else if (parsed.data.copy_token_from_repo_id) {
        const src = getRepositoryById(parsed.data.copy_token_from_repo_id, { includeSecret: true });
        if (!src || !src.encrypted_token) {
          return reply.code(400).send({ error: 'Repository ต้นทางยังไม่ได้บันทึก Token/Password ไว้' });
        }
        encryptedToken = src.encrypted_token;
        if (!authUsername && src.auth_username) {
          authUsername = src.auth_username;
        }
      } else if (parsed.data.repository_id) {
        const existing = getRepositoryById(parsed.data.repository_id, { includeSecret: true });
        if (existing) {
          encryptedToken = existing.encrypted_token || null;
          if (!authUsername && existing.auth_username) {
            authUsername = existing.auth_username;
          }
        }
      }
    }
    const tempRepo = {
      repo_url: parsed.data.repo_url,
      branch: parsed.data.branch,
      auth_type: parsed.data.auth_type,
      auth_username: authUsername,
      encrypted_token: encryptedToken,
    };
    return testRepositoryConnection(tempRepo);
  });

  fastify.post('/api/repositories/:id/test-connection', async (request) => {
    return testRepositoryConnection(request.params.id);
  });

  fastify.post('/api/repositories/sync-all', async (request, reply) => {
    const parsed = syncAllBodySchema.safeParse(request.body || {});
    if (!parsed.success) {
      return reply.code(400).send({ error: 'Invalid sync-all options' });
    }
    return syncAllRepositories({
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
    return syncRepository(request.params.id, { sinceDays: parsed.data.since_days });
  });
}

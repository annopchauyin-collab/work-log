import fs from 'node:fs';
import Fastify from 'fastify';
import cors from '@fastify/cors';
import cookie from '@fastify/cookie';
import fastifyStatic from '@fastify/static';
import { env } from './config/env.js';
import { initDatabase } from './db/index.js';
import { extractTokenFromRequest, verifySessionToken } from './services/authService.js';
import { getUserById } from './services/userService.js';
import { authRoutes } from './routes/auth.js';
import { userRoutes } from './routes/users.js';
import { healthRoutes } from './routes/health.js';
import { projectRoutes } from './routes/projects.js';
import { categoryRoutes } from './routes/categories.js';
import { repositoryRoutes } from './routes/repositories.js';
import { workItemRoutes } from './routes/workItems.js';
import { aiRoutes } from './routes/ai.js';
import { aiGatewayRoutes } from './routes/aiGateway.js';
import { analyticsRoutes } from './routes/analytics.js';
import { notificationRoutes } from './routes/notifications.js';
import { webhookRoutes } from './routes/webhooks.js';

const PUBLIC_API_PATHS = new Set([
  '/api/health',
  '/api/auth/login',
  '/api/auth/logout',
  '/api/webhooks/notify',
  '/api/webhooks/grafana',
]);

export async function buildApp(options = {}) {
  await initDatabase(options.databaseUrl || env.databaseUrl, {
    pool: options.pool,
    forceNew: Boolean(options.pool),
  });

  const fastify = Fastify({
    logger: options.logger ?? {
      level: env.isProd ? 'info' : 'warn',
    },
  });

  await fastify.register(cors, {
    origin: env.corsOrigin.split(',').map((o) => o.trim()),
    credentials: true,
  });

  await fastify.register(cookie);

  // Mandatory multi-user authentication guard verifying active user in PostgreSQL
  fastify.addHook('onRequest', async (request, reply) => {
    const urlPath = request.url.split('?')[0];
    if (!urlPath.startsWith('/api/')) return;
    if (PUBLIC_API_PATHS.has(urlPath)) return;
    if (urlPath.startsWith('/api/ai-proxy/')) return;

    const token = extractTokenFromRequest(request);
    const session = verifySessionToken(token);
    if (!session) {
      return reply.code(401).send({ error: 'Authentication required.' });
    }
    const user = await getUserById(session.userId);
    if (!user || !user.is_active) {
      return reply.code(401).send({ error: 'User account is disabled or not found.' });
    }
    request.user = {
      userId: user.id,
      username: user.username,
      role: user.role,
    };
  });

  fastify.setErrorHandler((error, _request, reply) => {
    const statusCode = error.statusCode || 500;
    reply.code(statusCode).send({
      error: error.message || 'Internal Server Error',
    });
  });

  await fastify.register(healthRoutes);
  await fastify.register(authRoutes);
  await fastify.register(userRoutes);
  await fastify.register(projectRoutes);
  await fastify.register(categoryRoutes);
  await fastify.register(repositoryRoutes);
  await fastify.register(workItemRoutes);
  await fastify.register(aiRoutes, { aiClient: options.aiClient });
  await fastify.register(aiGatewayRoutes, { proxyFetch: options.proxyFetch });
  await fastify.register(analyticsRoutes);
  await fastify.register(notificationRoutes);
  await fastify.register(webhookRoutes, { aiClient: options.aiClient });

  const staticDir = options.staticDir || env.staticDir;
  if (fs.existsSync(staticDir)) {
    await fastify.register(fastifyStatic, {
      root: staticDir,
      prefix: '/',
    });

    fastify.setNotFoundHandler((request, reply) => {
      if (request.url.startsWith('/api/')) {
        return reply.code(404).send({ error: 'Not Found' });
      }
      return reply.sendFile('index.html');
    });
  }

  return fastify;
}

import { z } from 'zod';
import {
  SESSION_COOKIE_NAME,
  createSessionToken,
  extractTokenFromRequest,
  verifyCredentials,
  verifySessionToken,
} from '../services/authService.js';
import { env } from '../config/env.js';

const loginSchema = z.object({
  username: z.string().min(1),
  password: z.string().min(1),
});

export async function authRoutes(fastify) {
  fastify.post('/api/auth/login', async (request, reply) => {
    const parsed = loginSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'Username and password are required.' });
    }
    const { username, password } = parsed.data;
    if (!verifyCredentials(username, password)) {
      return reply.code(401).send({ error: 'ชื่อผู้ใช้หรือรหัสผ่านไม่ถูกต้อง' });
    }

    const token = createSessionToken(username);
    reply.setCookie(SESSION_COOKIE_NAME, token, {
      httpOnly: true,
      sameSite: 'lax',
      secure: env.isProd && process.env.COOKIE_SECURE !== 'false',
      path: '/',
      maxAge: Math.max(1, env.sessionTtlHours) * 3600,
    });

    return { authenticated: true, username, token };
  });

  fastify.post('/api/auth/logout', async (_request, reply) => {
    reply.clearCookie(SESSION_COOKIE_NAME, { path: '/' });
    return { authenticated: false };
  });

  fastify.get('/api/auth/me', async (request, reply) => {
    const token = extractTokenFromRequest(request);
    const session = verifySessionToken(token);
    if (!session) {
      return reply.code(401).send({ authenticated: false });
    }
    return { authenticated: true, username: session.username };
  });
}

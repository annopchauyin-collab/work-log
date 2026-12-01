import { z } from 'zod';
import {
  adminUpdateUser,
  changeUserPassword,
  createUser,
  createUserWebhookKey,
  deleteUser,
  deleteUserWebhookKey,
  getUserById,
  listAllUsers,
  listUserWebhookKeys,
  updateUserProfile,
  updateUserWebhookKey,
} from '../services/userService.js';

const updateProfileSchema = z.object({
  display_name: z.string().min(1).max(120).optional(),
  telegram_chat_id: z.string().max(64).nullable().optional(),
  gemini_api_key: z.string().max(500).optional(),
  clear_gemini_api_key: z.boolean().optional(),
});

const changePasswordSchema = z.object({
  current_password: z.string().min(1),
  new_password: z.string().min(6).max(128),
});

const createWebhookKeySchema = z.object({
  name: z.string().min(1).max(100),
});

const updateWebhookKeySchema = z.object({
  name: z.string().min(1).max(100).optional(),
  is_active: z.boolean().optional(),
});

const adminCreateUserSchema = z.object({
  username: z
    .string()
    .min(2)
    .max(64)
    .regex(/^[a-zA-Z0-9._-]+$/, 'username must contain only letters, numbers, ., _, or -'),
  display_name: z.string().min(1).max(120),
  password: z.string().min(6).max(128),
  role: z.enum(['admin', 'user']).optional().default('user'),
});

const adminUpdateUserSchema = z.object({
  display_name: z.string().min(1).max(120).optional(),
  role: z.enum(['admin', 'user']).optional(),
  is_active: z.boolean().optional(),
  password: z.string().min(6).max(128).optional(),
});

export async function userRoutes(fastify) {
  // === Current User Profile & BYOK Gemini Key ===
  fastify.get('/api/profile', async (request) => {
    const user = await getUserById(request.user.userId);
    return { user };
  });

  fastify.patch('/api/profile', async (request, reply) => {
    const parsed = updateProfileSchema.safeParse(request.body || {});
    if (!parsed.success) {
      return reply.code(400).send({ error: 'Invalid profile payload', details: parsed.error.flatten() });
    }
    const updated = await updateUserProfile(request.user.userId, parsed.data);
    return { user: updated };
  });

  fastify.post('/api/profile/change-password', async (request, reply) => {
    const parsed = changePasswordSchema.safeParse(request.body || {});
    if (!parsed.success) {
      return reply.code(400).send({ error: 'รหัสผ่านใหม่ต้องมีอย่างน้อย 6 ตัวอักษร' });
    }
    return changeUserPassword(
      request.user.userId,
      parsed.data.current_password,
      parsed.data.new_password
    );
  });

  // === Per-user Webhook Keys ===
  fastify.get('/api/profile/webhook-keys', async (request) => {
    return { items: await listUserWebhookKeys(request.user.userId) };
  });

  fastify.post('/api/profile/webhook-keys', async (request, reply) => {
    const parsed = createWebhookKeySchema.safeParse(request.body || {});
    if (!parsed.success) {
      return reply.code(400).send({ error: 'กรุณาระบุชื่อ Webhook Key' });
    }
    const created = await createUserWebhookKey(request.user.userId, parsed.data);
    return reply.code(201).send(created);
  });

  fastify.patch('/api/profile/webhook-keys/:id', async (request, reply) => {
    const parsed = updateWebhookKeySchema.safeParse(request.body || {});
    if (!parsed.success) {
      return reply.code(400).send({ error: 'Invalid webhook key update payload' });
    }
    const updated = await updateUserWebhookKey(request.user.userId, request.params.id, parsed.data);
    if (!updated) return reply.code(404).send({ error: 'Webhook key not found.' });
    return updated;
  });

  fastify.delete('/api/profile/webhook-keys/:id', async (request, reply) => {
    const ok = await deleteUserWebhookKey(request.user.userId, request.params.id);
    if (!ok) return reply.code(404).send({ error: 'Webhook key not found.' });
    return { deleted: true };
  });

  // === Admin User Management (Metadata only; zero access to private user worklogs) ===
  const requireAdmin = async (request, reply) => {
    if (request.user?.role !== 'admin') {
      return reply.code(403).send({ error: 'Admin permission required.' });
    }
  };

  fastify.get('/api/admin/users', { preHandler: requireAdmin }, async () => {
    return { items: await listAllUsers() };
  });

  fastify.post('/api/admin/users', { preHandler: requireAdmin }, async (request, reply) => {
    const parsed = adminCreateUserSchema.safeParse(request.body || {});
    if (!parsed.success) {
      return reply.code(400).send({ error: 'ข้อมูลผู้ใช้ไม่ถูกต้อง', details: parsed.error.flatten() });
    }
    try {
      const created = await createUser(parsed.data);
      return reply.code(201).send(created);
    } catch (err) {
      if (String(err.code) === '23505') {
        return reply.code(409).send({ error: `ชื่อผู้ใช้ "${parsed.data.username}" ถูกใช้งานแล้ว` });
      }
      throw err;
    }
  });

  fastify.patch('/api/admin/users/:id', { preHandler: requireAdmin }, async (request, reply) => {
    const parsed = adminUpdateUserSchema.safeParse(request.body || {});
    if (!parsed.success) {
      return reply.code(400).send({ error: 'ข้อมูลอัปเดตผู้ใช้ไม่ถูกต้อง' });
    }
    const updated = await adminUpdateUser(request.params.id, parsed.data);
    if (!updated) return reply.code(404).send({ error: 'User not found.' });
    return updated;
  });

  fastify.delete('/api/admin/users/:id', { preHandler: requireAdmin }, async (request, reply) => {
    const deleted = await deleteUser(request.params.id, request.user.userId);
    if (!deleted) return reply.code(404).send({ error: 'User not found.' });
    return { deleted: true };
  });
}

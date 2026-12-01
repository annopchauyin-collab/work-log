import { z } from 'zod';
import {
  clearAllNotifications,
  createAppNotification,
  deleteNotification,
  deleteNotifications,
  isChannelEnabled,
  listNotifications,
  markAllNotificationsRead,
  markNotificationRead,
  registerFcmToken,
  sendFcmPush,
  unregisterFcmToken,
} from '../services/notificationService.js';

const tokenSchema = z.object({
  token: z.string().min(10).max(4096),
  device_label: z.string().max(120).nullable().optional(),
});

const batchDeleteSchema = z.object({
  ids: z.array(z.coerce.number().int().positive()).min(1).max(200),
});

export async function notificationRoutes(fastify) {
  fastify.get('/api/notifications', async (request) => {
    const limit = request.query?.limit ? Number(request.query.limit) : 30;
    const data = await listNotifications(request.user.userId, { limit });
    return {
      ...data,
      fcm_enabled: isChannelEnabled('fcm'),
      telegram_enabled: isChannelEnabled('telegram'),
    };
  });

  fastify.post('/api/notifications/:id/read', async (request, reply) => {
    const ok = await markNotificationRead(request.user.userId, request.params.id);
    if (!ok) return reply.code(404).send({ error: 'Notification not found.' });
    return { ok: true };
  });

  fastify.post('/api/notifications/read-all', async (request) => {
    const updated = await markAllNotificationsRead(request.user.userId);
    return { ok: true, updated };
  });

  fastify.delete('/api/notifications/:id', async (request, reply) => {
    const ok = await deleteNotification(request.user.userId, request.params.id);
    if (!ok) return reply.code(404).send({ error: 'Notification not found.' });
    return { ok: true };
  });

  fastify.post('/api/notifications/delete-batch', async (request, reply) => {
    const parsed = batchDeleteSchema.safeParse(request.body || {});
    if (!parsed.success) {
      return reply.code(400).send({ error: 'Invalid notification ids payload' });
    }
    const deleted = await deleteNotifications(request.user.userId, parsed.data.ids);
    return { ok: true, deleted };
  });

  fastify.delete('/api/notifications', async (request) => {
    const deleted = await clearAllNotifications(request.user.userId);
    return { ok: true, deleted };
  });

  fastify.post('/api/notifications/fcm-token', async (request, reply) => {
    const parsed = tokenSchema.safeParse(request.body || {});
    if (!parsed.success) {
      return reply.code(400).send({ error: 'Invalid FCM token payload' });
    }
    const saved = await registerFcmToken(request.user.userId, {
      token: parsed.data.token,
      device_label: parsed.data.device_label || null,
      user_agent: request.headers['user-agent'] || null,
    });
    return { ok: true, device: saved };
  });

  fastify.delete('/api/notifications/fcm-token', async (request, reply) => {
    const parsed = tokenSchema.safeParse(request.body || {});
    if (!parsed.success) {
      return reply.code(400).send({ error: 'Invalid FCM token payload' });
    }
    const deleted = await unregisterFcmToken(request.user.userId, parsed.data.token);
    return { ok: true, deleted };
  });

  fastify.post('/api/notifications/test', async (request) => {
    const uid = request.user.userId;
    const nowText = new Date().toLocaleString('th-TH');
    const notif = await createAppNotification(uid, {
      type: 'test',
      title: '🔔 ทดสอบการแจ้งเตือน Worklog Hub',
      full_content: `ทดสอบส่งการแจ้งเตือนสำเร็จเมื่อ ${nowText}\n\nระบบพร้อมรับแจ้งเตือนสำหรับบัญชีของคุณบนอุปกรณ์นี้แล้วครับ`,
    });

    const pushResult = isChannelEnabled('fcm')
      ? await sendFcmPush(uid, {
          title: notif.title,
          body: notif.body_preview,
          data: {
            type: 'test',
            notification_id: String(notif.id),
            url: `./?notification=${notif.id}`,
          },
        })
      : { skipped: true, sent_count: 0, failed_count: 0 };

    return { notification: notif, push: pushResult };
  });
}

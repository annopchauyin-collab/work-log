import { z } from 'zod';
import {
  createAppNotification,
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

export async function notificationRoutes(fastify) {
  fastify.get('/api/notifications', async (request) => {
    const limit = request.query?.limit ? Number(request.query.limit) : 30;
    return {
      ...listNotifications({ limit }),
      fcm_enabled: isChannelEnabled('fcm'),
      telegram_enabled: isChannelEnabled('telegram'),
    };
  });

  fastify.post('/api/notifications/:id/read', async (request, reply) => {
    const ok = markNotificationRead(request.params.id);
    if (!ok) return reply.code(404).send({ error: 'Notification not found.' });
    return { ok: true };
  });

  fastify.post('/api/notifications/read-all', async () => {
    const updated = markAllNotificationsRead();
    return { ok: true, updated };
  });

  fastify.post('/api/notifications/fcm-token', async (request, reply) => {
    const parsed = tokenSchema.safeParse(request.body || {});
    if (!parsed.success) {
      return reply.code(400).send({ error: 'Invalid FCM token payload' });
    }
    const saved = registerFcmToken({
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
    const deleted = unregisterFcmToken(parsed.data.token);
    return { ok: true, deleted };
  });

  fastify.post('/api/notifications/test', async () => {
    const nowText = new Date().toLocaleString('th-TH');
    const notif = createAppNotification({
      type: 'test',
      title: '🔔 ทดสอบการแจ้งเตือน Worklog Hub',
      full_content: `ทดสอบส่งการแจ้งเตือนสำเร็จเมื่อ ${nowText}\n\nระบบพร้อมรับแจ้งเตือนสรุปงานประจำสัปดาห์ (Weekly Digest) และแจ้งเตือนอื่นๆ บนอุปกรณ์นี้แล้วครับ`,
    });

    const pushResult = isChannelEnabled('fcm')
      ? await sendFcmPush({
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

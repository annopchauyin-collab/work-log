import { initializeApp, getApps, getApp, cert } from 'firebase-admin/app';
import { getMessaging as getAdminMessaging } from 'firebase-admin/messaging';
import { env } from '../config/env.js';
import { query, queryOne } from '../db/index.js';

let messagingInstance = null;

function getMessaging() {
  if (messagingInstance) return messagingInstance;
  const rawJson = env.firebaseServiceAccountJson;
  if (!rawJson) return null;

  try {
    const serviceAccount = JSON.parse(rawJson);
    const app = getApps().length
      ? getApp()
      : initializeApp({
          credential: cert(serviceAccount),
        });
    messagingInstance = getAdminMessaging(app);
    return messagingInstance;
  } catch (err) {
    console.warn(`[FCM] ไม่สามารถเริ่มต้น Firebase Admin ได้: ${err.message}`);
    return null;
  }
}

export function isChannelEnabled(channel) {
  const list = env.notifyChannels || [];
  if (list.includes('none') || list.includes('off')) return false;
  return list.includes(String(channel).toLowerCase());
}

export function buildPreviewText(fullText, maxLen = 140) {
  const cleaned = String(fullText || '')
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .join(' • ');
  if (cleaned.length <= maxLen) return cleaned;
  return `${cleaned.slice(0, maxLen - 1).trimEnd()}…`;
}

export async function registerFcmToken(userId, { token, device_label = null, user_agent = null }) {
  const uid = Number(userId);
  // If this device token was previously registered under another user on the same browser, remove it so pushes never leak across users
  await query('DELETE FROM fcm_tokens WHERE token = $1 AND user_id != $2', [token, uid]);

  return queryOne(
    `INSERT INTO fcm_tokens (user_id, token, device_label, user_agent, last_seen_at)
     VALUES ($1, $2, $3, $4, NOW())
     ON CONFLICT (user_id, token) DO UPDATE SET
       device_label = COALESCE(EXCLUDED.device_label, fcm_tokens.device_label),
       user_agent = COALESCE(EXCLUDED.user_agent, fcm_tokens.user_agent),
       last_seen_at = NOW()
     RETURNING id, device_label, created_at, last_seen_at`,
    [uid, token, device_label, user_agent]
  );
}

export async function unregisterFcmToken(userId, token) {
  const res = await query('DELETE FROM fcm_tokens WHERE user_id = $1 AND token = $2', [
    Number(userId),
    token,
  ]);
  return res.rowCount > 0;
}

export async function countFcmTokens(userId) {
  const row = await queryOne('SELECT COUNT(*)::int AS count FROM fcm_tokens WHERE user_id = $1', [
    Number(userId),
  ]);
  return row ? row.count : 0;
}

export async function createAppNotification(
  userId,
  { type = 'weekly_digest', title, full_content, body_preview = null, ref_type = null, ref_id = null }
) {
  const preview = body_preview || buildPreviewText(full_content, 160);
  const created = await queryOne(
    `INSERT INTO app_notifications
       (user_id, type, title, body_preview, full_content, ref_type, ref_id, is_read)
     VALUES ($1, $2, $3, $4, $5, $6, $7, FALSE)
     RETURNING *`,
    [Number(userId), type, title, preview, full_content, ref_type, ref_id]
  );
  return { ...created, is_read: Boolean(created.is_read) };
}

export async function listNotifications(userId, { limit = 30 } = {}) {
  const uid = Number(userId);
  const safeLimit = Math.min(Math.max(1, Number(limit) || 30), 100);
  const { rows } = await query(
    'SELECT * FROM app_notifications WHERE user_id = $1 ORDER BY id DESC LIMIT $2',
    [uid, safeLimit]
  );

  const unreadRow = await queryOne(
    'SELECT COUNT(*)::int AS count FROM app_notifications WHERE user_id = $1 AND is_read = FALSE',
    [uid]
  );

  return {
    items: rows.map((r) => ({ ...r, is_read: Boolean(r.is_read) })),
    unread_count: unreadRow ? unreadRow.count : 0,
    registered_devices: await countFcmTokens(uid),
  };
}

export async function markNotificationRead(userId, id) {
  const res = await query(
    `UPDATE app_notifications
     SET is_read = TRUE, read_at = COALESCE(read_at, NOW())
     WHERE id = $1 AND user_id = $2`,
    [Number(id), Number(userId)]
  );
  return res.rowCount > 0;
}

export async function markAllNotificationsRead(userId) {
  const res = await query(
    `UPDATE app_notifications
     SET is_read = TRUE, read_at = COALESCE(read_at, NOW())
     WHERE user_id = $1 AND is_read = FALSE`,
    [Number(userId)]
  );
  return res.rowCount;
}

export async function deleteNotification(userId, id) {
  const res = await query('DELETE FROM app_notifications WHERE id = $1 AND user_id = $2', [
    Number(id),
    Number(userId),
  ]);
  return res.rowCount > 0;
}

export async function deleteNotifications(userId, ids = []) {
  const cleanIds = Array.from(
    new Set(
      (Array.isArray(ids) ? ids : [])
        .map((n) => Number(n))
        .filter((n) => Number.isInteger(n) && n > 0)
    )
  );
  if (cleanIds.length === 0) return 0;

  const res = await query(
    'DELETE FROM app_notifications WHERE user_id = $1 AND id = ANY($2::int[])',
    [Number(userId), cleanIds]
  );
  return res.rowCount;
}

export async function clearAllNotifications(userId) {
  const res = await query('DELETE FROM app_notifications WHERE user_id = $1', [Number(userId)]);
  return res.rowCount;
}

export async function sendFcmPush(userId, { title, body, data = {} }) {
  const messaging = getMessaging();
  if (!messaging) {
    return {
      sent_count: 0,
      failed_count: 0,
      skipped: true,
      error: 'FIREBASE_SERVICE_ACCOUNT_JSON is not configured.',
    };
  }

  const uid = Number(userId);
  const { rows } = await query('SELECT token FROM fcm_tokens WHERE user_id = $1', [uid]);
  if (rows.length === 0) {
    return { sent_count: 0, failed_count: 0, skipped: true, error: 'No registered FCM devices.' };
  }

  const tokens = rows.map((r) => r.token);
  const stringData = Object.fromEntries(
    Object.entries(data).map(([k, v]) => [k, String(v ?? '')])
  );

  try {
    const res = await messaging.sendEachForMulticast({
      tokens,
      notification: {
        title: String(title || 'Worklog Hub').slice(0, 100),
        body: buildPreviewText(body, 140),
      },
      data: stringData,
      webpush: {
        headers: { Urgency: 'high' },
        fcmOptions: { link: stringData.url || './' },
      },
    });

    const invalidTokens = [];
    res.responses.forEach((resp, idx) => {
      if (!resp.success) {
        const code = resp.error?.code || '';
        if (
          code === 'messaging/registration-token-not-registered' ||
          code === 'messaging/invalid-registration-token'
        ) {
          invalidTokens.push(tokens[idx]);
        }
      }
    });

    if (invalidTokens.length > 0) {
      await query('DELETE FROM fcm_tokens WHERE user_id = $1 AND token = ANY($2::text[])', [
        uid,
        invalidTokens,
      ]);
    }

    return {
      sent_count: res.successCount,
      failed_count: res.failureCount,
      skipped: false,
      error: null,
    };
  } catch (err) {
    return {
      sent_count: 0,
      failed_count: tokens.length,
      skipped: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

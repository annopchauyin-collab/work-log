import { initializeApp, getApps, getApp, cert } from 'firebase-admin/app';
import { getMessaging as getAdminMessaging } from 'firebase-admin/messaging';
import { env } from '../config/env.js';
import { getDb } from '../db/index.js';

let messagingInstance = null;

function getMessaging() {
  if (messagingInstance) return messagingInstance;

  const rawJson = env.firebaseServiceAccountJson;
  if (!rawJson) {
    return null;
  }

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

export function registerFcmToken({ token, device_label = null, user_agent = null }) {
  const db = getDb();
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO fcm_tokens (token, device_label, user_agent, created_at, last_seen_at)
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(token) DO UPDATE SET
       device_label = COALESCE(excluded.device_label, fcm_tokens.device_label),
       user_agent = COALESCE(excluded.user_agent, fcm_tokens.user_agent),
       last_seen_at = excluded.last_seen_at`
  ).run(token, device_label, user_agent, now, now);

  return db.prepare('SELECT id, device_label, created_at, last_seen_at FROM fcm_tokens WHERE token = ?').get(token);
}

export function unregisterFcmToken(token) {
  const db = getDb();
  const res = db.prepare('DELETE FROM fcm_tokens WHERE token = ?').run(token);
  return res.changes > 0;
}

export function countFcmTokens() {
  const db = getDb();
  const row = db.prepare('SELECT COUNT(*) AS count FROM fcm_tokens').get();
  return row ? row.count : 0;
}

export function createAppNotification({
  type = 'weekly_digest',
  title,
  full_content,
  body_preview = null,
  ref_type = null,
  ref_id = null,
}) {
  const db = getDb();
  const now = new Date().toISOString();
  const preview = body_preview || buildPreviewText(full_content, 160);

  const info = db
    .prepare(
      `INSERT INTO app_notifications
         (type, title, body_preview, full_content, ref_type, ref_id, is_read, created_at)
       VALUES (?, ?, ?, ?, ?, ?, 0, ?)`
    )
    .run(type, title, preview, full_content, ref_type, ref_id, now);

  const created = db
    .prepare('SELECT * FROM app_notifications WHERE id = ?')
    .get(Number(info.lastInsertRowid));
  return { ...created, is_read: Boolean(created.is_read) };
}

export function listNotifications({ limit = 30 } = {}) {
  const db = getDb();
  const safeLimit = Math.min(Math.max(1, Number(limit) || 30), 100);
  const rows = db
    .prepare('SELECT * FROM app_notifications ORDER BY id DESC LIMIT ?')
    .all(safeLimit)
    .map((r) => ({ ...r, is_read: Boolean(r.is_read) }));

  const unreadRow = db
    .prepare('SELECT COUNT(*) AS count FROM app_notifications WHERE is_read = 0')
    .get();

  return {
    items: rows,
    unread_count: unreadRow ? unreadRow.count : 0,
    registered_devices: countFcmTokens(),
  };
}

export function markNotificationRead(id) {
  const db = getDb();
  const now = new Date().toISOString();
  const res = db
    .prepare('UPDATE app_notifications SET is_read = 1, read_at = COALESCE(read_at, ?) WHERE id = ?')
    .run(now, Number(id));
  return res.changes > 0;
}

export function markAllNotificationsRead() {
  const db = getDb();
  const now = new Date().toISOString();
  const res = db
    .prepare('UPDATE app_notifications SET is_read = 1, read_at = COALESCE(read_at, ?) WHERE is_read = 0')
    .run(now);
  return res.changes;
}

export function deleteNotification(id) {
  const db = getDb();
  const res = db.prepare('DELETE FROM app_notifications WHERE id = ?').run(Number(id));
  return res.changes > 0;
}

export function deleteNotifications(ids = []) {
  const cleanIds = Array.from(
    new Set(
      (Array.isArray(ids) ? ids : [])
        .map((n) => Number(n))
        .filter((n) => Number.isInteger(n) && n > 0)
    )
  );
  if (cleanIds.length === 0) return 0;

  const db = getDb();
  const placeholders = cleanIds.map(() => '?').join(', ');
  const res = db
    .prepare(`DELETE FROM app_notifications WHERE id IN (${placeholders})`)
    .run(...cleanIds);
  return res.changes;
}

export function clearAllNotifications() {
  const db = getDb();
  const res = db.prepare('DELETE FROM app_notifications').run();
  return res.changes;
}

export async function sendFcmPush({ title, body, data = {} }) {
  const messaging = getMessaging();
  if (!messaging) {
    return {
      sent_count: 0,
      failed_count: 0,
      skipped: true,
      error: 'FIREBASE_SERVICE_ACCOUNT_JSON is not configured.',
    };
  }

  const db = getDb();
  const rows = db.prepare('SELECT token FROM fcm_tokens').all();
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
        headers: {
          Urgency: 'high',
        },
        fcmOptions: {
          link: stringData.url || './',
        },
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
      const delStmt = db.prepare('DELETE FROM fcm_tokens WHERE token = ?');
      db.transaction((list) => {
        for (const t of list) delStmt.run(t);
      })(invalidTokens);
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

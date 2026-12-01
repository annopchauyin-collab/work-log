import { sanitizeText } from '../utils/sanitize.js';
import { LOW_PRIORITY_MODELS, generateWithModels } from './aiService.js';
import { authenticateUserWebhookKey, getUserGeminiApiKey } from './userService.js';
import { GoogleGenAI } from '@google/genai';
import {
  createAppNotification,
  isChannelEnabled,
  sendFcmPush,
} from './notificationService.js';

export function extractWebhookKeyFromRequest(request) {
  const headerWebhookKey = request.headers['x-webhook-key'];
  const headerApiKey = request.headers['x-api-key'];

  let authKey = '';
  const authHeader = String(request.headers.authorization || '').trim();
  if (authHeader) {
    if (/^Bearer\s+/i.test(authHeader)) {
      authKey = authHeader.replace(/^Bearer\s+/i, '').trim();
    } else if (/^Token\s+/i.test(authHeader)) {
      authKey = authHeader.replace(/^Token\s+/i, '').trim();
    } else if (/^Basic\s+/i.test(authHeader)) {
      try {
        const decoded = Buffer.from(authHeader.replace(/^Basic\s+/i, '').trim(), 'base64').toString('utf8');
        const [u, ...pParts] = decoded.split(':');
        const p = pParts.join(':');
        authKey = (p || u || '').trim();
      } catch {}
    } else {
      authKey = authHeader;
    }
  }

  const q = request.query || {};
  const queryKey = q.key || q.token || q.api_key || q.apiKey || q.webhook_key;

  return String(headerWebhookKey || headerApiKey || authKey || queryKey || '')
    .replace(/^["']|["']$/g, '')
    .trim();
}

export async function authenticateWebhookRequest(request) {
  const provided = extractWebhookKeyFromRequest(request);
  if (!provided) return null;
  return authenticateUserWebhookKey(provided);
}

export async function handleRelayNotification(
  userId,
  { title, message, source = 'external', type = 'external_notify' }
) {
  const cleanTitle = String(title || `แจ้งเตือนจาก ${source}`).trim().slice(0, 150);
  const cleanMessage = String(message || '').trim();

  const notif = await createAppNotification(userId, {
    type,
    title: cleanTitle,
    full_content: cleanMessage,
    ref_type: source,
  });

  const push = isChannelEnabled('fcm')
    ? await sendFcmPush(userId, {
        title: notif.title,
        body: notif.body_preview,
        data: {
          type,
          source,
          notification_id: String(notif.id),
          url: `./?notification=${notif.id}`,
        },
      })
    : { skipped: true, sent_count: 0, failed_count: 0 };

  return { ok: true, notification: notif, push };
}

function formatGrafanaPayload(payload = {}) {
  const status = String(payload.status || 'firing').toUpperCase();
  const alerts = Array.isArray(payload.alerts) ? payload.alerts : [];

  const title =
    payload.title ||
    payload.commonLabels?.alertname ||
    alerts[0]?.labels?.alertname ||
    'Grafana Alert';

  const mainLog =
    payload.commonAnnotations?.description ||
    alerts[0]?.annotations?.description ||
    payload.commonAnnotations?.summary ||
    alerts[0]?.annotations?.summary ||
    '';

  const parts = [];
  if (mainLog) {
    parts.push(`[Log / รายละเอียด Error]\n${mainLog.trim()}`);
  } else if (payload.message) {
    parts.push(`[ข้อความ Alert]\n${payload.message.trim()}`);
  }

  const labels = payload.commonLabels || alerts[0]?.labels || {};
  const labelEntries = Object.entries(labels).filter(([k]) => k !== 'alertname');
  if (labelEntries.length > 0) {
    parts.push(`[Labels]\n${labelEntries.map(([k, v]) => `• ${k}: ${v}`).join('\n')}`);
  }

  if (alerts.length > 1) {
    const extraAlerts = [];
    alerts.slice(1, 4).forEach((a, idx) => {
      const aText = a.annotations?.summary || a.annotations?.description || '';
      if (aText && aText !== mainLog) {
        extraAlerts.push(`• Alert #${idx + 2}: ${aText}`);
      }
    });
    if (extraAlerts.length > 0) {
      parts.push(`[Alert อื่นๆ ในชุดเดียวกัน (${alerts.length} รายการ)]\n${extraAlerts.join('\n')}`);
    }
  }

  if (parts.length === 0) {
    if (payload.error || payload.error_log) {
      parts.push(String(payload.error || payload.error_log));
    } else {
      parts.push(JSON.stringify(payload, null, 2));
    }
  }

  const rawText = sanitizeText(parts.join('\n\n')).slice(0, 6000);
  return { status, title: String(title).trim(), rawText };
}

export async function handleGrafanaWebhook(userId, payload, { aiClient = null } = {}) {
  const { status, title, rawText } = formatGrafanaPayload(payload);
  const isResolved = status === 'RESOLVED';

  let aiAnalysis = '';
  try {
    let client = aiClient;
    if (!client) {
      const userKey = await getUserGeminiApiKey(userId);
      if (userKey) client = new GoogleGenAI({ apiKey: userKey });
    }

    if (client) {
      const prompt = [
        `สถานะ Alert: ${status}`,
        `หัวข้อ: ${title}`,
        `รายละเอียดจาก Grafana / Error Log:`,
        rawText,
      ].join('\n\n');

      const { response: res } = await generateWithModels(
        client,
        LOW_PRIORITY_MODELS,
        {
          contents: prompt,
          config: {
            systemInstruction: `
คุณคือวิศวกร SRE / DevOps ผู้เชี่ยวชาญ ช่วยวิเคราะห์การแจ้งเตือน Error จาก Grafana เพื่อส่งให้ผู้ดูแลระบบอ่านบนมือถืออย่างรวดเร็ว
ให้ตอบเป็นภาษาไทยที่กระชับ ชัดเจน ตามโครงสร้างนี้เท่านั้น:
- ระดับความเสี่ยง: [สูง / ปานกลาง / ต่ำ] (อธิบายสั้นๆ 1 ประโยค)
- สาเหตุที่เป็นไปได้:
  • [ข้อ 1]
  • [ข้อ 2]
- คำแนะนำการตรวจสอบ/แก้ไข:
  • [ขั้นตอนที่ 1]
  • [ขั้นตอนที่ 2]
`.trim(),
          },
        },
        { userId, feature: 'grafana_webhook', step: status.toLowerCase() }
      );
      aiAnalysis = (res.text || '').trim();
    }
  } catch (err) {
    console.warn(`[Grafana AI] วิเคราะห์ไม่สำเร็จ (fallback ใช้ข้อความดิบ): ${err.message}`);
  }

  const prefix = isResolved ? '✅ [RESOLVED]' : '🚨 [ALERT]';
  const notifTitle = `${prefix} ${title}`.slice(0, 150);
  const fullContent = aiAnalysis
    ? `${aiAnalysis}\n\n---\nรายละเอียดต้นฉบับจาก Grafana:\n${rawText}`
    : `รายละเอียดจาก Grafana:\n${rawText}`;

  const notif = await createAppNotification(userId, {
    type: 'grafana_alert',
    title: notifTitle,
    full_content: fullContent,
    body_preview: aiAnalysis || rawText,
    ref_type: 'grafana',
  });

  const push = isChannelEnabled('fcm')
    ? await sendFcmPush(userId, {
        title: notif.title,
        body: notif.body_preview,
        data: {
          type: 'grafana_alert',
          status,
          notification_id: String(notif.id),
          url: `./?notification=${notif.id}`,
        },
      })
    : { skipped: true, sent_count: 0, failed_count: 0 };

  return { ok: true, analyzed_by_ai: Boolean(aiAnalysis), notification: notif, push };
}

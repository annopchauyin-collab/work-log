import crypto from 'node:crypto';
import { GoogleGenAI } from '@google/genai';
import { env } from '../config/env.js';
import { sanitizeText } from '../utils/sanitize.js';
import { LOW_PRIORITY_MODELS, generateWithModels } from './aiService.js';
import {
  createAppNotification,
  isChannelEnabled,
  sendFcmPush,
} from './notificationService.js';

export function verifyWebhookKey(request) {
  const configured = String(env.webhookApiKey || '')
    .replace(/^["']|["']$/g, '')
    .trim();

  if (!configured) {
    const err = new Error('WEBHOOK_API_KEY is not configured.');
    err.statusCode = 503;
    throw err;
  }

  // 1. Headers: x-webhook-key, x-api-key
  const headerWebhookKey = request.headers['x-webhook-key'];
  const headerApiKey = request.headers['x-api-key'];

  // 2. Authorization header: Bearer <key>, Token <key>, Basic <base64>, or raw key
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
        if (p && p.trim() === configured) return true;
        if (u && u.trim() === configured) return true;
      } catch {}
    } else {
      authKey = authHeader;
    }
  }

  // 3. Query params: key, token, api_key, apiKey, webhook_key
  const q = request.query || {};
  const queryKey = q.key || q.token || q.api_key || q.apiKey || q.webhook_key;

  const provided = String(
    headerWebhookKey || headerApiKey || authKey || queryKey || ''
  )
    .replace(/^["']|["']$/g, '')
    .trim();

  if (!provided) {
    console.warn(
      `[Webhook Auth] Missing key from ${request.ip || request.headers['x-forwarded-for'] || 'client'}. Available auth headers: ${Object.keys(request.headers).filter((h) => h.includes('auth') || h.includes('key')).join(', ') || 'none'}, Query keys: ${Object.keys(q).join(', ') || 'none'}`
    );
    return false;
  }

  const a = Buffer.from(provided);
  const b = Buffer.from(configured);
  if (a.length !== b.length) {
    console.warn(
      `[Webhook Auth] Invalid key length from ${request.ip || 'client'}: got ${a.length}, expected ${b.length}`
    );
    return false;
  }
  const match = crypto.timingSafeEqual(a, b);
  if (!match) {
    console.warn(`[Webhook Auth] Key mismatch from ${request.ip || 'client'}`);
  }
  return match;
}

export async function handleRelayNotification({
  title,
  message,
  source = 'external',
  type = 'external_notify',
}) {
  const cleanTitle = String(title || `แจ้งเตือนจาก ${source}`).trim().slice(0, 150);
  const cleanMessage = String(message || '').trim();

  const notif = createAppNotification({
    type,
    title: cleanTitle,
    full_content: cleanMessage,
    ref_type: source,
  });

  const push = isChannelEnabled('fcm')
    ? await sendFcmPush({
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

  // ดึงรายละเอียด Error Log หลักจาก Annotations (เช่น description หรือ summary)
  const mainLog =
    payload.commonAnnotations?.description ||
    alerts[0]?.annotations?.description ||
    payload.commonAnnotations?.summary ||
    alerts[0]?.annotations?.summary ||
    '';

  const parts = [];

  // 1. ถ้ามี Log / Error หลัก ให้แสดงเป็นหัวข้อแรกเพียงครั้งเดียว (ไม่ซ้ำซ้อน)
  if (mainLog) {
    parts.push(`[Log / รายละเอียด Error]\n${mainLog.trim()}`);
  } else if (payload.message) {
    parts.push(`[ข้อความ Alert]\n${payload.message.trim()}`);
  }

  // 2. ดึง Labels สำคัญ (เช่น instance, job, severity, trace_id ฯลฯ)
  const labels = payload.commonLabels || alerts[0]?.labels || {};
  const labelEntries = Object.entries(labels).filter(([k]) => k !== 'alertname');
  if (labelEntries.length > 0) {
    parts.push(`[Labels]\n${labelEntries.map(([k, v]) => `• ${k}: ${v}`).join('\n')}`);
  }

  // 3. กรณีมีหลาย Alert ในกลุ่มเดียวกัน (เช่น Alert #2, #3)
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

  // Fallback กรณีไม่มี annotations หรือ message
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

export async function handleGrafanaWebhook(payload, { aiClient = null } = {}) {
  const { status, title, rawText } = formatGrafanaPayload(payload);
  const isResolved = status === 'RESOLVED';

  let aiAnalysis = '';
  try {
    const client =
      aiClient ||
      (env.geminiApiKey && env.geminiApiKey !== 'your-gemini-api-key'
        ? new GoogleGenAI({ apiKey: env.geminiApiKey })
        : null);

    if (client) {
      const prompt = [
        `สถานะ Alert: ${status}`,
        `หัวข้อ: ${title}`,
        `รายละเอียดจาก Grafana / Error Log:`,
        rawText,
      ].join('\n\n');

      const { response: res } = await generateWithModels(client, LOW_PRIORITY_MODELS, {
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
      }, { feature: 'grafana_webhook', step: status.toLowerCase() });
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

  const notif = createAppNotification({
    type: 'grafana_alert',
    title: notifTitle,
    full_content: fullContent,
    body_preview: aiAnalysis || rawText,
    ref_type: 'grafana',
  });

  const push = isChannelEnabled('fcm')
    ? await sendFcmPush({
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

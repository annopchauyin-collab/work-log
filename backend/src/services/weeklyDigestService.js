import { GoogleGenAI } from '@google/genai';
import { env } from '../config/env.js';
import { getDb } from '../db/index.js';
import { sanitizeText } from '../utils/sanitize.js';
import { listWorkItems } from './workItemService.js';
import { syncAllRepositories } from './gitSyncService.js';
import { recordAiUsage } from './aiUsageService.js';
import {
  buildSummarySystemInstruction,
  extractSystemNames,
  formatThaiShortDate,
} from './aiPrompts.js';
import {
  createAppNotification,
  isChannelEnabled,
  sendFcmPush,
} from './notificationService.js';

const FALLBACK_MODELS = Array.from(
  new Set([
    'gemini-3.8-flash',
    'gemini-3.6-flash',
    'gemini-3.5-flash-lite',
  ].filter(Boolean))
);

function formatIsoDate(d) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

async function generateContentWithFallback(ai, params, timeoutMs = env.geminiTimeoutMs) {
  let lastError = null;

  for (let i = 0; i < FALLBACK_MODELS.length; i++) {
    const model = FALLBACK_MODELS[i];
    console.log(`[AI] กำลังส่งข้อมูลไปยังโมเดล: ${model} (ลำดับที่ ${i + 1}/${FALLBACK_MODELS.length})...`);

    const started = Date.now();
    try {
      let timer;
      const timeoutPromise = new Promise((_, reject) => {
        timer = setTimeout(() => {
          const timeoutErr = new Error(`Request timed out after ${timeoutMs / 1000}s on model ${model}`);
          timeoutErr.name = 'TimeoutError';
          reject(timeoutErr);
        }, timeoutMs);
      });

      const response = await Promise.race([
        ai.models.generateContent({
          ...params,
          model,
        }),
        timeoutPromise,
      ]).finally(() => {
        clearTimeout(timer);
      });

      const modelUsed = response?.modelVersion || model;
      recordAiUsage({
        feature: 'weekly_digest',
        step: 'digest',
        model: modelUsed,
        status: 'success',
        duration_ms: Date.now() - started,
        response,
      });
      console.log(`[AI] โมเดล ${modelUsed} ประมวลผลสำเร็จ`);
      return { response, modelUsed };
    } catch (err) {
      lastError = err;
      recordAiUsage({
        feature: 'weekly_digest',
        step: 'digest',
        model,
        status: err?.name === 'TimeoutError' ? 'timeout' : 'error',
        duration_ms: Date.now() - started,
        error_message: err?.message || 'Weekly digest AI call failed',
      });
      console.warn(`[AI เตือน] โมเดล ${model} เกิดข้อผิดพลาด (${err.name || 'Error'}: ${err.message})`);
      if (i < FALLBACK_MODELS.length - 1) {
        console.warn(`[AI] กำลังสลับไปยังโมเดลสำรองถัดไป: ${FALLBACK_MODELS[i + 1]}...`);
      }
    }
  }

  throw new Error(
    `ทุกโมเดลใน fallback list ไม่สามารถประมวลผลได้ ล่าสุดพบข้อผิดพลาด: ${lastError?.message}`
  );
}

export function splitTelegramMessage(message, maxLength = 4000) {
  let remaining = String(message || '');
  if (!remaining) return [];
  if (remaining.length <= maxLength) return [remaining];

  const chunks = [];
  while (remaining.length > maxLength) {
    const slice = remaining.slice(0, maxLength);
    let cutPos = slice.lastIndexOf('\n');
    if (cutPos === -1 || cutPos < Math.floor(maxLength * 0.25)) {
      cutPos = maxLength;
    }
    chunks.push(remaining.slice(0, cutPos));
    remaining = remaining.slice(cutPos).replace(/^\s+/, '');
  }
  if (remaining.length > 0) {
    chunks.push(remaining);
  }
  return chunks;
}

export async function sendToTelegram(message, { fetchImpl = fetch, chunkDelayMs = 200 } = {}) {
  const botToken = env.telegramBotToken;
  const chatId = env.telegramChatAdminId;

  if (!botToken || !chatId) {
    console.log(
      '[Telegram] ไม่ได้ระบุ TELEGRAM_BOT_TOKEN หรือ TELEGRAM_CHAT_ADMIN_ID (ข้ามการส่งเข้า Telegram)'
    );
    return { sent: false, error: null, chunks: 0 };
  }

  const chunks = splitTelegramMessage(message, 4000);
  if (chunks.length === 0) {
    return { sent: false, error: null, chunks: 0 };
  }

  try {
    console.log(
      `[Telegram] กำลังส่งข้อความสรุปเข้า Telegram (${chunks.length} ข้อความ)...`
    );
    for (let i = 0; i < chunks.length; i++) {
      const res = await fetchImpl(`https://api.telegram.org/bot${botToken}/sendMessage`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          chat_id: chatId,
          text: chunks[i],
        }),
      });

      if (!res.ok) {
        const errBody = await res.text();
        const errMsg = `Telegram API ${res.status}: ${errBody}`;
        console.error(`[Telegram] เกิดข้อผิดพลาด (chunk ${i + 1}/${chunks.length}): ${errMsg}`);
        return { sent: false, error: errMsg, chunks: i };
      }

      if (i < chunks.length - 1 && chunkDelayMs > 0) {
        await new Promise((resolve) => setTimeout(resolve, chunkDelayMs));
      }
    }

    console.log('[Telegram] ส่งข้อความสรุปเข้า Telegram สำเร็จเรียบร้อยแล้ว');
    return { sent: true, error: null, chunks: chunks.length };
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : String(err);
    console.error(`[Telegram] ส่งไม่สำเร็จ: ${errMsg}`);
    return { sent: false, error: errMsg, chunks: 0 };
  }
}

function buildSystemGroupedPrompt(items) {
  const grouped = new Map();
  for (const item of items) {
    const systemName = item.project_name || 'งานทั่วไป';
    if (!grouped.has(systemName)) grouped.set(systemName, []);
    const timePart = item.work_time ? ` ${item.work_time}` : '';
    const pinnedTag = item.is_pinned ? '[งานสำคัญ] ' : '';
    const line = [
      `- ${pinnedTag}[${item.work_date}${timePart}] (${item.source_type}/${item.category_name}) ${sanitizeText(item.title)}`,
      item.summary ? `  รายละเอียด: ${sanitizeText(item.summary)}` : null,
    ]
      .filter(Boolean)
      .join('\n');
    grouped.get(systemName).push(line);
  }

  return Array.from(grouped.entries())
    .map(([systemName, lines]) => `=== ${systemName} ===\n${lines.join('\n')}`)
    .join('\n\n');
}

export function saveWeeklyDigest({
  digest_date,
  start_date,
  end_date,
  summary_text,
  item_count,
  model_used,
  telegram_sent,
  telegram_error = null,
}) {
  const db = getDb();
  const createdAt = new Date().toISOString();
  const info = db
    .prepare(
      `INSERT INTO weekly_digests
         (digest_date, start_date, end_date, summary_text, item_count, model_used, telegram_sent, telegram_error, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      digest_date,
      start_date,
      end_date,
      summary_text,
      item_count,
      model_used || null,
      telegram_sent ? 1 : 0,
      telegram_error,
      createdAt
    );

  return db
    .prepare('SELECT * FROM weekly_digests WHERE id = ?')
    .get(Number(info.lastInsertRowid));
}

export function listWeeklyDigests(limit = 20) {
  const db = getDb();
  const safeLimit = Math.min(Math.max(1, Number(limit) || 20), 100);
  return db
    .prepare('SELECT * FROM weekly_digests ORDER BY id DESC LIMIT ?')
    .all(safeLimit)
    .map((row) => ({
      ...row,
      telegram_sent: Boolean(row.telegram_sent),
    }));
}

export async function runWeeklyDigest({
  sinceDays = 7,
  syncFirst = true,
  sendTelegram = true,
  sendFcm = true,
  aiClient = null,
} = {}) {
  if (syncFirst) {
    try {
      await syncAllRepositories({ sinceDays });
    } catch (err) {
      console.warn(`[Sync] เตือน: syncAllRepositories มีข้อผิดพลาด: ${err.message}`);
    }
  }

  const now = new Date();
  const start = new Date(now);
  start.setDate(now.getDate() - Math.max(1, Number(sinceDays) || 7));
  const startDate = formatIsoDate(start);
  const endDate = formatIsoDate(now);
  const shortDate = formatThaiShortDate(now);

  const items = listWorkItems({
    start_date: startDate,
    end_date: endDate,
    limit: 500,
  });

  if (items.length === 0) {
    console.log(`ในช่วง ${startDate} ถึง ${endDate} ยังไม่มีรายการงานในระบบ`);
    return { skipped: true, item_count: 0, digest: null };
  }

  const ai = aiClient || new GoogleGenAI({ apiKey: env.geminiApiKey });
  const prompt = buildSystemGroupedPrompt(items);
  const systemNames = extractSystemNames(items);
  const systemInstruction = buildSummarySystemInstruction({
    headerLine: `📊 สรุปความคืบหน้าประจำสัปดาห์ (${shortDate})`,
    systemNames,
    tone: 'line',
  });

  console.log(`\nกำลังประมวลผลสรุปงานประจำสัปดาห์ (${items.length} รายการ) ด้วย AI...\n`);

  const { response, modelUsed } = await generateContentWithFallback(ai, {
    contents: `วันที่สรุป: ${shortDate}\n\nข้อมูลรายการงานรอบ ${sinceDays} วัน (${startDate} ถึง ${endDate}) จัดกลุ่มตามชื่อระบบแล้ว:\n${prompt}`,
    config: {
      systemInstruction,
    },
  });

  const summaryText = (response.text || '').trim();
  console.log('==================== สรุปความคืบหน้าประจำสัปดาห์ ====================');
  console.log(summaryText);
  console.log('===================================================================');

  //const allowTelegram = sendTelegram && isChannelEnabled('telegram');
  const allowFcm = sendFcm && isChannelEnabled('fcm');

  const tg = { sent: false, error: null, chunks: 0, skipped: true };
  //const tg = allowTelegram
  //  ? await sendToTelegram(summaryText)
  //  : { sent: false, error: null };

  const saved = saveWeeklyDigest({
    digest_date: endDate,
    start_date: startDate,
    end_date: endDate,
    summary_text: summaryText,
    item_count: items.length,
    model_used: modelUsed,
    telegram_sent: tg.sent,
    telegram_error: tg.error,
  });

  const notif = createAppNotification({
    type: 'weekly_digest',
    title: `📊 สรุปความคืบหน้าประจำสัปดาห์ (${shortDate})`,
    full_content: summaryText,
    ref_type: 'weekly_digest',
    ref_id: saved.id,
  });

  let fcmResult = { sent_count: 0, failed_count: 0, skipped: true };
  if (allowFcm) {
    fcmResult = await sendFcmPush({
      title: notif.title,
      body: notif.body_preview,
      data: {
        type: 'weekly_digest',
        notification_id: String(notif.id),
        url: `./?notification=${notif.id}`,
      },
    });
    console.log(
      `[FCM] แจ้งเตือนสรุปรายสัปดาห์: สำเร็จ ${fcmResult.sent_count}, ล้มเหลว ${fcmResult.failed_count}${fcmResult.error ? ` (${fcmResult.error})` : ''
      }`
    );
  }

  console.log(`\nบันทึกสรุปประจำสัปดาห์ลงฐานข้อมูล (weekly_digests.id = ${saved.id}, notification_id = ${notif.id}) เรียบร้อยแล้ว`);
  return { skipped: false, item_count: items.length, digest: saved, notification: notif, fcm: fcmResult };
}

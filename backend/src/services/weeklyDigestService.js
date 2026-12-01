import { env } from '../config/env.js';
import { query, queryOne } from '../db/index.js';
import { sanitizeText } from '../utils/sanitize.js';
import { listWorkItems } from './workItemService.js';
import { syncAllRepositories } from './gitSyncService.js';
import { recordAiUsage } from './aiUsageService.js';
import { getUserGeminiClient, listActiveUsersWithGeminiKey } from './userService.js';
import {
  createAppNotification,
  isChannelEnabled,
  sendFcmPush,
} from './notificationService.js';
import {
  buildSummarySystemInstruction,
  extractSystemNames,
  formatThaiShortDate,
} from './aiPrompts.js';

const FALLBACK_MODELS = Array.from(
  new Set([env.geminiModel, 'gemini-3.6-flash', 'gemini-3.5-flash-lite'].filter(Boolean))
);

function formatIsoDate(d) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

async function generateContentWithFallback(userId, ai, params, timeoutMs = env.geminiTimeoutMs) {
  let lastError = null;
  for (let i = 0; i < FALLBACK_MODELS.length; i++) {
    const model = FALLBACK_MODELS[i];
    const started = Date.now();
    const controller = new AbortController();
    const timer = setTimeout(() => {
      controller.abort(new Error(`Request timed out after ${timeoutMs / 1000}s on model ${model}`));
    }, timeoutMs);

    try {
      const response = await ai.models.generateContent({
        ...params,
        model,
        config: {
          ...(params.config || {}),
          abortSignal: controller.signal,
        },
      });

      const modelUsed = response?.modelVersion || model;
      await recordAiUsage({
        userId,
        feature: 'weekly_digest',
        step: 'digest',
        model: modelUsed,
        status: 'success',
        duration_ms: Date.now() - started,
        response,
      });
      return { response, modelUsed };
    } catch (err) {
      lastError = err;
      const isTimeout = err?.name === 'AbortError' || String(err?.message || '').includes('timed out');
      await recordAiUsage({
        userId,
        feature: 'weekly_digest',
        step: 'digest',
        model,
        status: isTimeout ? 'timeout' : 'error',
        duration_ms: Date.now() - started,
        error_message: err?.message || 'Weekly digest AI call failed',
      });
    } finally {
      clearTimeout(timer);
    }
  }
  throw new Error(
    `ทุกโมเดลใน fallback list ไม่สามารถประมวลผลได้ ล่าสุดพบข้อผิดพลาด: ${lastError?.message}`
  );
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

export async function saveWeeklyDigest(
  userId,
  { digest_date, start_date, end_date, summary_text, item_count, model_used, telegram_sent = false, telegram_error = null }
) {
  return queryOne(
    `INSERT INTO weekly_digests
       (user_id, digest_date, start_date, end_date, summary_text, item_count, model_used, telegram_sent, telegram_error)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
     RETURNING *`,
    [
      Number(userId),
      digest_date,
      start_date,
      end_date,
      summary_text,
      item_count,
      model_used || null,
      Boolean(telegram_sent),
      telegram_error,
    ]
  );
}

export async function listWeeklyDigests(userId, limit = 20) {
  const safeLimit = Math.min(Math.max(1, Number(limit) || 20), 100);
  const { rows } = await query(
    'SELECT * FROM weekly_digests WHERE user_id = $1 ORDER BY id DESC LIMIT $2',
    [Number(userId), safeLimit]
  );
  return rows.map((row) => ({ ...row, telegram_sent: Boolean(row.telegram_sent) }));
}

export async function runWeeklyDigestForUser(
  userId,
  { sinceDays = 7, syncFirst = true, sendFcm = true, aiClient = null } = {}
) {
  const uid = Number(userId);
  if (syncFirst) {
    try {
      await syncAllRepositories(uid, { sinceDays });
    } catch (err) {
      console.warn(`[Sync u=${uid}] เตือน: syncAllRepositories มีข้อผิดพลาด: ${err.message}`);
    }
  }

  const now = new Date();
  const start = new Date(now);
  start.setDate(now.getDate() - Math.max(1, Number(sinceDays) || 7));
  const startDate = formatIsoDate(start);
  const endDate = formatIsoDate(now);
  const shortDate = formatThaiShortDate(now);

  const items = await listWorkItems(uid, {
    start_date: startDate,
    end_date: endDate,
    limit: 500,
  });

  if (items.length === 0) {
    console.log(`[Digest u=${uid}] ช่วง ${startDate} ถึง ${endDate} ยังไม่มีรายการงาน`);
    return { user_id: uid, skipped: true, item_count: 0, digest: null };
  }

  const ai = await getUserGeminiClient(uid, aiClient);
  const prompt = buildSystemGroupedPrompt(items);
  const systemNames = extractSystemNames(items);
  const systemInstruction = buildSummarySystemInstruction({
    headerLine: `📊 สรุปความคืบหน้าประจำสัปดาห์ (${shortDate})`,
    systemNames,
    tone: 'line',
  });

  const { response, modelUsed } = await generateContentWithFallback(uid, ai, {
    contents: `วันที่สรุป: ${shortDate}\n\nข้อมูลรายการงานรอบ ${sinceDays} วัน (${startDate} ถึง ${endDate}) จัดกลุ่มตามชื่อระบบแล้ว:\n${prompt}`,
    config: { systemInstruction },
  });

  const summaryText = (response.text || '').trim();
  const saved = await saveWeeklyDigest(uid, {
    digest_date: endDate,
    start_date: startDate,
    end_date: endDate,
    summary_text: summaryText,
    item_count: items.length,
    model_used: modelUsed,
  });

  const notif = await createAppNotification(uid, {
    type: 'weekly_digest',
    title: `📊 สรุปความคืบหน้าประจำสัปดาห์ (${shortDate})`,
    full_content: summaryText,
    ref_type: 'weekly_digest',
    ref_id: saved.id,
  });

  let fcm = { sent_count: 0, failed_count: 0, skipped: true };
  if (sendFcm && isChannelEnabled('fcm')) {
    fcm = await sendFcmPush(uid, {
      title: notif.title,
      body: notif.body_preview,
      data: {
        type: 'weekly_digest',
        notification_id: String(notif.id),
        url: `./?notification=${notif.id}`,
      },
    });
  }

  return { user_id: uid, skipped: false, item_count: items.length, digest: saved, notification: notif, fcm };
}

export async function runWeeklyDigestAllUsers(options = {}) {
  const users = await listActiveUsersWithGeminiKey();
  const results = [];
  for (const user of users) {
    try {
      console.log(`[Weekly Digest] กำลังประมวลผลให้ผู้ใช้ @${user.username} (id=${user.id})...`);
      const res = await runWeeklyDigestForUser(user.id, options);
      results.push({ username: user.username, ok: true, ...res });
    } catch (err) {
      console.error(`[Weekly Digest] ล้มเหลวสำหรับ @${user.username}: ${err.message}`);
      results.push({ username: user.username, ok: false, error: err.message });
    }
  }
  return results;
}

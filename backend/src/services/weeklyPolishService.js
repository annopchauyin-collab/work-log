import crypto from 'node:crypto';
import { GoogleGenAI } from '@google/genai';
import { env } from '../config/env.js';
import { getDb } from '../db/index.js';
import { sanitizeText } from '../utils/sanitize.js';
import { recordAiUsage } from './aiUsageService.js';
import { extractSystemNames, TONE_INSTRUCTIONS } from './aiPrompts.js';
import { getMondayIso, getWeeklyOverview } from './analyticsService.js';

const FALLBACK_MODELS = Array.from(
  new Set(
    [
      env.geminiModel,
      'gemini-3.8-flash',
      'gemini-3.6-flash',
      'gemini-3.5-flash-lite',
    ].filter(Boolean)
  )
);

function getAiClient(customClient) {
  if (customClient) return customClient;
  if (!env.geminiApiKey) {
    const err = new Error('GEMINI_API_KEY is not configured.');
    err.statusCode = 400;
    throw err;
  }
  return new GoogleGenAI({ apiKey: env.geminiApiKey });
}

export function computeSelectionHash(items) {
  const sig = items
    .map((it) => `${it.id}:${it.work_date}:${it.updated_at || ''}`)
    .sort()
    .join('|');
  return crypto.createHash('sha256').update(sig).digest('hex').slice(0, 24);
}

function hydrateRow(row) {
  if (!row) return null;
  let days = [];
  let selected_ids = [];
  try {
    days = JSON.parse(row.days_json || '[]');
  } catch {
    days = [];
  }
  try {
    selected_ids = JSON.parse(row.selected_ids_json || '[]');
  } catch {
    selected_ids = [];
  }
  return {
    id: row.id,
    week_start: row.week_start,
    week_end: row.week_end,
    project_id: row.project_id === 0 ? null : row.project_id,
    include_sunday: Boolean(row.include_sunday),
    source_hash: row.source_hash,
    selected_ids,
    headline: row.headline || '',
    days,
    overall_note: row.overall_note || '',
    model_used: row.model_used || null,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

export function getSavedPolishedReport({
  week_start,
  project_id = null,
  include_sunday = false,
}) {
  const db = getDb();
  const pid = project_id ? Number(project_id) : 0;
  const incSun = include_sunday ? 1 : 0;
  try {
    const row = db
      .prepare(
        `SELECT * FROM weekly_polished_reports
         WHERE week_start = ? AND project_id = ? AND include_sunday = ?`
      )
      .get(week_start, pid, incSun);
    return hydrateRow(row);
  } catch {
    return null;
  }
}

function stripMarkdownFences(text) {
  const s = String(text || '').trim();
  const match = s.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  return match ? match[1].trim() : s;
}

async function generateWithFallback(ai, params, timeoutMs = env.geminiTimeoutMs) {
  let lastError = null;
  for (let i = 0; i < FALLBACK_MODELS.length; i += 1) {
    const model = FALLBACK_MODELS[i];
    const started = Date.now();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const response = await ai.models.generateContent({
        ...params,
        model,
        config: {
          ...(params.config || {}),
          abortSignal: controller.signal,
        },
      });
      clearTimeout(timer);

      const modelUsed = response?.modelVersion || model;
      recordAiUsage({
        feature: 'weekly_polish',
        step: 'polish',
        model: modelUsed,
        status: 'success',
        duration_ms: Date.now() - started,
        response,
      });
      return { response, modelUsed };
    } catch (err) {
      clearTimeout(timer);
      lastError = err;
      const isTimeout = err?.name === 'AbortError' || err?.name === 'TimeoutError';
      recordAiUsage({
        feature: 'weekly_polish',
        step: 'polish',
        model,
        status: isTimeout ? 'timeout' : 'error',
        duration_ms: Date.now() - started,
        error_message: err?.message || 'Weekly polish AI call failed',
      });
      const msg = String(err?.message || '').toLowerCase();
      const shouldRetry =
        isTimeout ||
        msg.includes('429') ||
        msg.includes('503') ||
        msg.includes('500') ||
        msg.includes('404') ||
        msg.includes('quota') ||
        msg.includes('overloaded') ||
        msg.includes('not found');
      if (!shouldRetry || i === FALLBACK_MODELS.length - 1) {
        throw err;
      }
    }
  }
  throw lastError || new Error('AI polish failed.');
}

export async function polishWeeklyReport({
  week_start = null,
  include_sunday = false,
  project_id = null,
  hidden_ids = [],
  force = false,
  aiClient = null,
} = {}) {
  const weekly = getWeeklyOverview({
    week_start,
    include_sunday,
    project_id,
    auto_span: true,
  });

  const hiddenSet = new Set((hidden_ids || []).map((id) => Number(id)));
  const selectedItems = weekly.items.filter((it) => !hiddenSet.has(it.id));

  if (selectedItems.length === 0) {
    const err = new Error('ไม่มีรายการงานที่เลือกไว้สำหรับให้ AI เกลาข้อความ');
    err.statusCode = 400;
    throw err;
  }

  const sourceHash = computeSelectionHash(selectedItems);
  const selectedIds = selectedItems.map((it) => it.id).sort((a, b) => a - b);

  if (!force) {
    const existing = getSavedPolishedReport({
      week_start: weekly.week_start,
      project_id,
      include_sunday: weekly.include_sunday,
    });
    if (existing && existing.source_hash === sourceHash) {
      return { report: existing, cached: true };
    }
  }

  // Build project color lookup
  const projectColorMap = new Map();
  for (const it of selectedItems) {
    const pName = it.project_name || 'งานทั่วไป';
    if (!projectColorMap.has(pName)) {
      projectColorMap.set(pName, it.project_color || '#475569');
    }
  }

  const systemNames = extractSystemNames(selectedItems);

  // Group selected items by day
  const itemsByDate = new Map();
  for (const d of weekly.days) {
    itemsByDate.set(d.date, []);
  }
  for (const it of selectedItems) {
    if (!itemsByDate.has(it.work_date)) continue;
    itemsByDate.get(it.work_date).push(it);
  }

  const inputLines = [];
  for (const d of weekly.days) {
    const dayItems = itemsByDate.get(d.date) || [];
    if (dayItems.length === 0) continue;
    inputLines.push(`### วันที่ ${d.date}`);
    for (const it of dayItems) {
      const pName = it.project_name || 'งานทั่วไป';
      const pinTag = it.is_pinned ? ' [งานสำคัญ]' : '';
      const statusTag = it.status === 'blocker' ? ' [ติดปัญหา]' : '';
      const spanTag =
        it.working_days_count && it.working_days_count > 1 && it.effective_start
          ? ` [ทำต่อเนื่อง ${it.working_days_count} วัน: ${it.effective_start} ถึง ${it.effective_end}]`
          : '';
      const title = sanitizeText(it.title || '').slice(0, 220);
      const summary = sanitizeText(it.summary || '').slice(0, 260);
      const line = summary && summary !== title
        ? `- [${pName}] (${it.category_name || 'ทั่วไป'})${pinTag}${statusTag}${spanTag} ${title} :: ${summary}`
        : `- [${pName}] (${it.category_name || 'ทั่วไป'})${pinTag}${statusTag}${spanTag} ${title}`;
      inputLines.push(line);
    }
  }

  const systemInstruction = `
คุณคือผู้ช่วยสรุปรายงานการทำงานประจำสัปดาห์จากระบบ Worklog Hub เพื่อนำไปแสดงในภาพรายงานประจำสัปดาห์แบบรายวัน

แนวทางและโทนภาษา (สไตล์เดียวกับ Weekly Digest):
- ${TONE_INSTRUCTIONS.executive}
- ห้ามใส่ commit hash, ชื่อไฟล์โค้ด, หรือศัพท์เทคนิคที่ผู้บริหารไม่เข้าใจ
- ห้ามตั้งชื่อระบบย่อยขึ้นมาเอง ให้ใช้เฉพาะชื่อระบบที่มีในข้อมูลจริงเท่านั้น ได้แก่: ${systemNames.join(', ')}
- ห้ามมีคำอธิบายในวงเล็บต่อท้ายชื่อระบบ
- ในแต่ละวัน ให้รวบงานย่อยที่เกี่ยวข้องกันในระบบเดียวกันให้กระชับ เหลือวันละ 1-4 ข้อสำคัญ (ไม่ต้องลอกทุก commit ทีละบรรทัด)
- แต่ละข้อเขียนสั้น กระชับ ชัดเจนใน 1 บรรทัด (ไม่เกิน 110 ตัวอักษร) ขึ้นต้นด้วยคำกริยาที่สื่อถึงผลลัพธ์ เช่น ปรับปรุง, พัฒนา, แก้ไข, เพิ่มฟีเจอร์, ตรวจสอบ
- รายการที่มี [งานสำคัญ] ให้จัดไว้ข้อแรกๆ ของวันนั้น

รูปแบบผลลัพธ์ (ต้องตอบเป็น JSON เท่านั้น ไม่มีข้อความอื่นปน):
{
  "headline": "สรุปหัวใจสำคัญของสัปดาห์นี้สั้นๆ 1 บรรทัด (ไม่เกิน 90 ตัวอักษร)",
  "days": [
    {
      "date": "YYYY-MM-DD",
      "bullets": [
        { "project_name": "ชื่อระบบตามข้อมูลจริง", "text": "ข้อความสรุปสั้นกระชับ 1 บรรทัด" }
      ]
    }
  ],
  "overall_note": "ภาพรวม: สรุปภาพรวมความคืบหน้าทั้งสัปดาห์ 1-2 บรรทัด"
}
`.trim();

  const userPrompt = `ช่วงสัปดาห์: ${weekly.week_start} ถึง ${weekly.week_end}\nจำนวนรายการที่คัดเลือก: ${selectedItems.length} รายการ\n\nรายการงานแยกตามวัน:\n${inputLines.join('\n')}`;

  const ai = getAiClient(aiClient);
  const { response, modelUsed } = await generateWithFallback(ai, {
    contents: userPrompt,
    config: {
      systemInstruction,
      temperature: 0.25,
      responseMimeType: 'application/json',
    },
  });

  const rawText = stripMarkdownFences(response?.text || '');
  let parsed;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    const err = new Error('AI ตอบกลับในรูปแบบที่ไม่สามารถอ่านเป็น JSON ได้ กรุณาลองใหม่อีกครั้ง');
    err.statusCode = 502;
    throw err;
  }

  const aiDaysMap = new Map();
  if (Array.isArray(parsed?.days)) {
    for (const d of parsed.days) {
      if (d?.date && Array.isArray(d.bullets)) {
        aiDaysMap.set(d.date, d.bullets);
      }
    }
  }

  // Normalize all days in week [mondayIso..weekEnd]
  const normalizedDays = weekly.days.map((d) => {
    const rawDayItems = itemsByDate.get(d.date) || [];
    if (rawDayItems.length === 0) {
      return { date: d.date, bullets: [] };
    }
    const aiBullets = aiDaysMap.get(d.date) || [];
    const cleanBullets = aiBullets
      .filter((b) => b && String(b.text || '').trim())
      .map((b) => {
        const pName = String(b.project_name || '').trim() || rawDayItems[0]?.project_name || 'งานทั่วไป';
        const color =
          projectColorMap.get(pName) ||
          rawDayItems.find((it) => (it.project_name || 'งานทั่วไป') === pName)?.project_color ||
          '#475569';
        return {
          project_name: pName,
          project_color: color,
          text: String(b.text).trim(),
        };
      });

    // Fallback if AI omitted a day that actually has selected items
    if (cleanBullets.length === 0) {
      for (const it of rawDayItems.slice(0, 4)) {
        cleanBullets.push({
          project_name: it.project_name || 'งานทั่วไป',
          project_color: it.project_color || '#475569',
          text: it.title,
        });
      }
    }

    return { date: d.date, bullets: cleanBullets };
  });

  const headline = String(parsed?.headline || '').trim();
  const overallNote = String(parsed?.overall_note || '').trim();

  const db = getDb();
  const now = new Date().toISOString();
  const pid = project_id ? Number(project_id) : 0;
  const incSun = weekly.include_sunday ? 1 : 0;

  db.prepare(
    `INSERT INTO weekly_polished_reports (
       week_start, week_end, project_id, include_sunday,
       source_hash, selected_ids_json, headline, days_json, overall_note,
       model_used, created_at, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(week_start, project_id, include_sunday)
     DO UPDATE SET
       week_end = excluded.week_end,
       source_hash = excluded.source_hash,
       selected_ids_json = excluded.selected_ids_json,
       headline = excluded.headline,
       days_json = excluded.days_json,
       overall_note = excluded.overall_note,
       model_used = excluded.model_used,
       updated_at = excluded.updated_at`
  ).run(
    weekly.week_start,
    weekly.week_end,
    pid,
    incSun,
    sourceHash,
    JSON.stringify(selectedIds),
    headline,
    JSON.stringify(normalizedDays),
    overallNote,
    modelUsed,
    now,
    now
  );

  const saved = getSavedPolishedReport({
    week_start: weekly.week_start,
    project_id,
    include_sunday: weekly.include_sunday,
  });

  return { report: saved, cached: false };
}

export function updateSavedPolishedReport({
  week_start,
  include_sunday = false,
  project_id = null,
  headline = '',
  days = [],
  overall_note = '',
}) {
  const db = getDb();
  const normalizedWeekStart = getMondayIso(week_start);
  const pid = project_id ? Number(project_id) : 0;
  const incSun = include_sunday ? 1 : 0;
  const existing = getSavedPolishedReport({
    week_start: normalizedWeekStart,
    project_id,
    include_sunday,
  });
  if (!existing) {
    const err = new Error('ไม่พบรายงานฉบับเกลาของสัปดาห์นี้');
    err.statusCode = 404;
    throw err;
  }

  const sanitizedDays = Array.isArray(days)
    ? days.map((d) => ({
        date: String(d.date || ''),
        bullets: Array.isArray(d.bullets)
          ? d.bullets
              .filter((b) => b && String(b.text || '').trim())
              .map((b) => ({
                project_name: String(b.project_name || 'งานทั่วไป').trim(),
                project_color: String(b.project_color || '#475569').trim(),
                text: String(b.text).trim(),
              }))
          : [],
      }))
    : existing.days;

  const now = new Date().toISOString();
  db.prepare(
    `UPDATE weekly_polished_reports
     SET headline = ?, days_json = ?, overall_note = ?, updated_at = ?
     WHERE week_start = ? AND project_id = ? AND include_sunday = ?`
  ).run(
    String(headline || '').trim(),
    JSON.stringify(sanitizedDays),
    String(overall_note || '').trim(),
    now,
    normalizedWeekStart,
    pid,
    incSun
  );

  return getSavedPolishedReport({
    week_start: normalizedWeekStart,
    project_id,
    include_sunday,
  });
}

export function deleteSavedPolishedReport({
  week_start,
  include_sunday = false,
  project_id = null,
}) {
  const db = getDb();
  const normalizedWeekStart = getMondayIso(week_start);
  const pid = project_id ? Number(project_id) : 0;
  const incSun = include_sunday ? 1 : 0;
  db.prepare(
    `DELETE FROM weekly_polished_reports
     WHERE week_start = ? AND project_id = ? AND include_sunday = ?`
  ).run(normalizedWeekStart, pid, incSun);
  return { deleted: true };
}

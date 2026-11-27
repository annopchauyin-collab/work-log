import crypto from 'node:crypto';
import { GoogleGenAI, Type } from '@google/genai';
import { env } from '../config/env.js';
import { getDb } from '../db/index.js';
import { sanitizeText } from '../utils/sanitize.js';
import { listProjects, getProjectBySlug } from './projectService.js';
import { listCategories } from './categoryService.js';
import { listWorkItems, createWorkItem } from './workItemService.js';
import {
  buildChatQuerySystemInstruction,
  buildSummarySystemInstruction,
  extractSystemNames,
  formatThaiShortDate,
} from './aiPrompts.js';
import { aggregateUsageSummaries, recordAiUsage } from './aiUsageService.js';

function getClient(injectedClient) {
  if (injectedClient) return injectedClient;
  if (!env.geminiApiKey || env.geminiApiKey === 'your-gemini-api-key') {
    const err = new Error('GEMINI_API_KEY is not configured in .env.');
    err.statusCode = 503;
    throw err;
  }
  return new GoogleGenAI({ apiKey: env.geminiApiKey });
}

export const HIGH_PRIORITY_MODELS = ['gemini-3.6-flash', 'gemini-3.5-flash-lite'];
export const LOW_PRIORITY_MODELS = ['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite'];

export async function generateWithModels(client, models, params, meta = {}) {
  let lastError = null;
  for (let i = 0; i < models.length; i++) {
    const model = models[i];
    const started = Date.now();
    try {
      const response = await client.models.generateContent({ ...params, model });
      const usage = recordAiUsage({
        feature: meta.feature || 'ai_general',
        step: meta.step || null,
        model: response?.modelVersion || model,
        status: 'success',
        duration_ms: Date.now() - started,
        response,
        ref_type: meta.ref_type || null,
        ref_id: meta.ref_id ?? null,
      });
      return { response, modelUsed: response?.modelVersion || model, usage };
    } catch (err) {
      lastError = err;
      recordAiUsage({
        feature: meta.feature || 'ai_general',
        step: meta.step || null,
        model,
        status: err?.name === 'TimeoutError' ? 'timeout' : 'error',
        duration_ms: Date.now() - started,
        ref_type: meta.ref_type || null,
        ref_id: meta.ref_id ?? null,
        error_message: err?.message || 'AI request failed',
      });
      if (i === models.length - 1) throw lastError;
    }
  }
  throw lastError;
}

function getTodayIso() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function formatItemsForPrompt(items, maxItems = 150) {
  return items.slice(0, maxItems).map((item) => ({
    work_date: item.work_date,
    project: item.project_name || 'General',
    category: item.category_name,
    title: sanitizeText(item.title),
    summary: item.summary ? sanitizeText(item.summary) : null,
    status: item.status,
    is_pinned: item.is_pinned,
  }));
}

export async function summarizeWorkItems(params, { aiClient = null } = {}) {
  const items = listWorkItems({
    start_date: params.start_date,
    end_date: params.end_date,
    project_id: params.project_id,
    source_type: params.source_type,
    category_id: params.category_id,
    category: params.category,
    status: params.status,
    is_pinned: params.is_pinned,
    q: params.q,
    prioritize_pinned: true,
    limit: 200,
  });

  const dateRange = {
    start_date: params.start_date || null,
    end_date: params.end_date || null,
  };

  if (items.length === 0) {
    return {
      summary_markdown: 'ไม่พบรายการงานในช่วงเวลาและตัวกรองที่เลือกครับ',
      item_count: 0,
      date_range: dateRange,
    };
  }

  const client = getClient(aiClient);
  const tone = params.tone || 'executive';
  const compactItems = formatItemsForPrompt(items);
  const systemNames = extractSystemNames(items);
  const shortToday = formatThaiShortDate(new Date());
  const rangeText =
    dateRange.start_date || dateRange.end_date
      ? `${dateRange.start_date || '...'} ถึง ${dateRange.end_date || '...'}`
      : shortToday;

  const systemInstruction = buildSummarySystemInstruction({
    headerLine: `📊 สรุปความคืบหน้าการทำงาน (${rangeText})`,
    systemNames,
    tone,
  });

  const prompt = [
    `ช่วงวันที่: ${dateRange.start_date || 'ทั้งหมด'} ถึง ${dateRange.end_date || 'ทั้งหมด'} (จำนวน ${items.length} รายการ)`,
    `หมายเหตุ: รายการที่ is_pinned = true คืองานสำคัญ ให้เน้นเป็นพิเศษ`,
    `ข้อมูลงาน (JSON):`,
    JSON.stringify(compactItems),
  ].join('\n\n');

  const { response, modelUsed, usage } = await generateWithModels(
    client,
    HIGH_PRIORITY_MODELS,
    {
      contents: prompt,
      config: {
        systemInstruction,
      },
    },
    { feature: 'summarize', step: tone }
  );

  return {
    summary_markdown: response.text || 'ไม่สามารถสร้างสรุปได้ในขณะนี้',
    item_count: items.length,
    date_range: dateRange,
    model_used: modelUsed,
    usage,
  };
}

const CHAT_STEP1_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    intent: {
      type: Type.STRING,
      enum: ['QUERY', 'LOG_WORK'],
      description: 'QUERY when user asks about past work or requests a summary; LOG_WORK when user describes one or more tasks to log/record.',
    },
    query_filters: {
      type: Type.OBJECT,
      nullable: true,
      properties: {
        start_date: { type: Type.STRING, nullable: true, description: 'YYYY-MM-DD' },
        end_date: { type: Type.STRING, nullable: true, description: 'YYYY-MM-DD' },
        project_slugs: {
          type: Type.ARRAY,
          items: { type: Type.STRING },
          nullable: true,
        },
        categories: {
          type: Type.ARRAY,
          items: { type: Type.STRING },
          nullable: true,
        },
        keywords: {
          type: Type.ARRAY,
          items: { type: Type.STRING },
          nullable: true,
        },
        output_style: {
          type: Type.STRING,
          enum: ['executive', 'technical', 'line', 'default'],
          nullable: true,
        },
      },
    },
    log_items: {
      type: Type.ARRAY,
      nullable: true,
      description: 'One or more work items extracted when intent is LOG_WORK. Split compound messages into separate items.',
      items: {
        type: Type.OBJECT,
        properties: {
          work_date: { type: Type.STRING, description: 'YYYY-MM-DD (completion or log date)' },
          started_date: { type: Type.STRING, nullable: true, description: 'YYYY-MM-DD if user mentions when a multi-day task started, else null' },
          project_slug: { type: Type.STRING, nullable: true },
          category_name: {
            type: Type.STRING,
            description: 'MUST match an existing category name verbatim if semantically similar; only create a concise new name if genuinely distinct.',
          },
          is_new_category: { type: Type.BOOLEAN },
          title: { type: Type.STRING, description: 'Concise work item title' },
          summary: { type: Type.STRING, description: 'Detailed description from user message' },
          status: { type: Type.STRING, enum: ['done', 'in_progress', 'blocker'] },
        },
        required: ['work_date', 'category_name', 'is_new_category', 'title', 'summary', 'status'],
      },
    },
  },
  required: ['intent'],
};

export async function handleAiChat(message, { aiClient = null, today = getTodayIso() } = {}) {
  const client = getClient(aiClient);
  const projects = listProjects({ includeInactive: false });
  const categories = listCategories();

  const projectListText = projects.map((p) => `- slug: "${p.slug}", name: "${p.name}"`).join('\n') || '(ยังไม่มีโปรเจกต์)';
  const categoryListText = categories.map((c) => `- "${c.name}"`).join('\n');

  const step1Prompt = `คุณคือระบบ Router และ Extractor สำหรับ Worklog Hub
วันที่ปัจจุบันคือ: ${today}

รายชื่อโปรเจกต์ที่มีในระบบ:
${projectListText}

รายชื่อหัวข้องาน (categories) ที่มีอยู่แล้วในระบบ:
${categoryListText}

กฎสำคัญมากสำหรับ intent = "LOG_WORK":
1. หากข้อความของผู้ใช้มีหลายงาน (เช่น เช้าทำอย่างหนึ่ง บ่ายทำอีกอย่างหนึ่ง) ให้แยกออกมาเป็นหลาย object ใน log_items
2. สำหรับ category_name: **ต้องเลือกใช้ชื่อหัวข้อที่มีอยู่แล้วด้านบนให้ตรงเป๊ะก่อนเสมอ** หากงานนั้นอยู่ในกลุ่มเดียวกันหรือความหมายเดียวกัน (เช่น แก้บั๊ก -> "bugfix", พัฒนาฟีเจอร์ -> "feature", งานเซิร์ฟเวอร์/Docker/K3s -> "infra", ประชุม -> "meeting", ช่วยเหลือผู้ใช้/แก้ปัญหาทั่วไป -> "support", วางแผน/ออกแบบ -> "planning", งานเอกสาร/ธุรการ -> "admin") ห้ามสร้างหัวข้อใหม่มั่วๆ
3. จะตั้งค่า is_new_category = true และสร้างชื่อหัวข้อใหม่ได้เฉพาะกรณีที่เป็นเรื่องใหม่จริงๆ ที่ไม่เข้ากับหัวข้อเดิมข้อใดเลยเท่านั้น
4. แปลงคำบอกเวลา เช่น "วันนี้", "เมื่อวาน", "วันจันทร์ที่แล้ว" ให้เป็นวันที่ YYYY-MM-DD โดยอ้างอิงจากวันที่ปัจจุบัน (${today}) และหากผู้ใช้ระบุว่าเริ่มทำตั้งแต่วันไหน (เช่น "ทำตั้งแต่วันจันทร์ เสร็จวันนี้") ให้ใส่ started_date เป็นวันเริ่มทำด้วย
5. จับคู่ project_slug จากรายชื่อโปรเจกต์ด้านบนเท่านั้น หากไม่ระบุให้เป็น null

กฎสำหรับ intent = "QUERY":
1. แปลงช่วงเวลาที่ถาม (เช่น "3 เดือนที่ผ่านมา", "สัปดาห์นี้", "เดือนที่แล้ว") เป็น start_date และ end_date (YYYY-MM-DD) โดยอ้างอิงจาก ${today}
2. ระบุ project_slugs / categories / keywords เฉพาะที่เกี่ยวข้องกับคำถาม

ข้อความจากผู้ใช้:
"""
${sanitizeText(message)}
"""`;

  const { response: step1Res, usage: step1Usage } = await generateWithModels(
    client,
    LOW_PRIORITY_MODELS,
    {
      contents: step1Prompt,
      config: {
        responseMimeType: 'application/json',
        responseSchema: CHAT_STEP1_SCHEMA,
        temperature: 0.1,
      },
    },
    { feature: 'ai_chat', step: 'route_extract' }
  );

  let parsed;
  try {
    parsed = JSON.parse(step1Res.text);
  } catch {
    const err = new Error('AI returned invalid structured output.');
    err.statusCode = 502;
    throw err;
  }

  if (parsed.intent === 'LOG_WORK') {
    const rawItems = Array.isArray(parsed.log_items) ? parsed.log_items : [];
    if (rawItems.length === 0) {
      return {
        intent: 'LOG_WORK',
        created_items: [],
        created_item: null,
        category_created: false,
        categories_created: [],
        answer_markdown: 'ยังไม่พบรายละเอียดงานที่ชัดเจนพอจะบันทึกได้ ลองระบุชื่องานหรือรายละเอียดเพิ่มอีกนิดนะครับ',
        usage: aggregateUsageSummaries([step1Usage]),
      };
    }

    const createdItems = [];
    const createdCategories = [];

    for (const entry of rawItems) {
      const matchedProject = entry.project_slug ? getProjectBySlug(entry.project_slug) : null;
      const workDate = /^\d{4}-\d{2}-\d{2}$/.test(entry.work_date || '') ? entry.work_date : today;
      const startedDate = /^\d{4}-\d{2}-\d{2}$/.test(entry.started_date || '') ? entry.started_date : null;
      const { item, category_created } = createWorkItem({
        project_id: matchedProject ? matchedProject.id : null,
        work_date: workDate,
        started_date: startedDate,
        source_type: 'manual',
        source_ref: `ai_chat:${crypto.randomUUID()}`,
        category_name: entry.category_name,
        title: entry.title,
        summary: entry.summary,
        status: ['done', 'in_progress', 'blocker'].includes(entry.status) ? entry.status : 'done',
      });
      createdItems.push({ ...item, category_created });
      if (category_created && !createdCategories.includes(item.category_name)) {
        createdCategories.push(item.category_name);
      }
    }

    const lines = createdItems.map(
      (it, idx) =>
        `${idx + 1}. **${it.title}** (${it.work_date}) — หมวดหมู่: \`${it.category_name}\`${
          it.category_created ? ' *(หัวข้อใหม่)*' : ''
        }${it.project_name ? ` • โปรเจกต์: ${it.project_name}` : ''}`
    );

    return {
      intent: 'LOG_WORK',
      created_items: createdItems,
      created_item: createdItems[0],
      category_created: createdCategories.length > 0,
      categories_created: createdCategories,
      answer_markdown: `บันทึกงานเรียบร้อยแล้ว ${createdItems.length} รายการ:\n${lines.join('\n')}`,
      usage: aggregateUsageSummaries([step1Usage]),
    };
  }

  // QUERY path (2-Step Query)
  const appliedFilters = {
    start_date: parsed.query_filters?.start_date || null,
    end_date: parsed.query_filters?.end_date || null,
    project_slugs: parsed.query_filters?.project_slugs?.filter(Boolean) || [],
    categories: parsed.query_filters?.categories?.filter(Boolean) || [],
    keywords: parsed.query_filters?.keywords?.filter(Boolean) || [],
    output_style: parsed.query_filters?.output_style || 'default',
  };

  const matched = listWorkItems({
    start_date: appliedFilters.start_date,
    end_date: appliedFilters.end_date,
    project_slugs: appliedFilters.project_slugs,
    categories: appliedFilters.categories,
    keywords: appliedFilters.keywords,
    prioritize_pinned: true,
    limit: 200,
  });

  if (matched.length === 0) {
    return {
      intent: 'QUERY',
      answer_markdown: 'ไม่พบรายการงานที่ตรงกับเงื่อนไขที่ค้นหาครับ ลองขยายช่วงเวลาหรือเปลี่ยนคำค้นหาดูได้นะครับ',
      applied_filters: appliedFilters,
      matched_count: 0,
      usage: aggregateUsageSummaries([step1Usage]),
    };
  }

  const compactItems = formatItemsForPrompt(matched, 150);
  const systemNames = extractSystemNames(matched);
  const systemInstruction = buildChatQuerySystemInstruction({
    systemNames,
    outputStyle: appliedFilters.output_style || 'default',
  });

  const step2Prompt = [
    `คำถามของผู้ใช้: ${sanitizeText(message)}`,
    `พบข้อมูลทั้งหมด ${matched.length} รายการ (รายการที่ is_pinned = true คืองานสำคัญ):`,
    JSON.stringify(compactItems),
  ].join('\n\n');

  const { response: step2Res, usage: step2Usage } = await generateWithModels(
    client,
    HIGH_PRIORITY_MODELS,
    {
      contents: step2Prompt,
      config: {
        systemInstruction,
      },
    },
    { feature: 'ai_chat', step: 'synthesize' }
  );

  return {
    intent: 'QUERY',
    answer_markdown: step2Res.text || 'ไม่สามารถสรุปคำตอบได้ในขณะนี้',
    applied_filters: appliedFilters,
    matched_count: matched.length,
    usage: aggregateUsageSummaries([step1Usage, step2Usage]),
  };
}

export function listChatMessages(limit = 100) {
  const db = getDb();
  const safeLimit = Math.min(Math.max(1, Number(limit) || 100), 500);
  const rows = db
    .prepare(
      `SELECT id, role, message, metadata_json, is_error, created_at
       FROM (
         SELECT id, role, message, metadata_json, is_error, created_at
         FROM ai_chat_messages
         ORDER BY id DESC
         LIMIT ?
       )
       ORDER BY id ASC`
    )
    .all(safeLimit);

  return rows.map((row) => {
    let data = null;
    if (row.metadata_json) {
      try {
        data = JSON.parse(row.metadata_json);
      } catch {
        data = null;
      }
    }
    return {
      id: row.id,
      role: row.role,
      text: row.message,
      data,
      error: Boolean(row.is_error),
      created_at: row.created_at,
    };
  });
}

export function saveChatMessage({ role, message, data = null, is_error = false }) {
  const db = getDb();
  const createdAt = new Date().toISOString();
  const metadataJson = data ? JSON.stringify(data) : null;
  const info = db
    .prepare(
      `INSERT INTO ai_chat_messages (role, message, metadata_json, is_error, created_at)
       VALUES (?, ?, ?, ?, ?)`
    )
    .run(role, String(message || ''), metadataJson, is_error ? 1 : 0, createdAt);

  return {
    id: Number(info.lastInsertRowid),
    role,
    text: String(message || ''),
    data,
    error: Boolean(is_error),
    created_at: createdAt,
  };
}

export function clearChatMessages() {
  const db = getDb();
  db.prepare('DELETE FROM ai_chat_messages').run();
}

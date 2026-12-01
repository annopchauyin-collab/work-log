import crypto from 'node:crypto';
import { query, queryOne } from '../db/index.js';
import { sanitizeText } from '../utils/sanitize.js';
import { findOrCreateCategory, getCategoryById } from './categoryService.js';

const BASE_SELECT = `
  SELECT
    wi.id,
    wi.user_id,
    wi.project_id,
    wi.work_date,
    wi.started_date,
    wi.work_time,
    wi.source_type,
    wi.source_ref,
    wi.category_id,
    c.name AS category_name,
    c.name AS category,
    wi.title,
    wi.summary,
    wi.technical_detail,
    wi.status,
    wi.is_pinned,
    wi.created_at,
    wi.updated_at,
    p.name AS project_name,
    p.slug AS project_slug,
    p.color AS project_color,
    crr.risk_level AS risk_level,
    crr.updated_at AS risk_reviewed_at
  FROM work_items wi
  JOIN categories c ON c.id = wi.category_id
  LEFT JOIN projects p ON p.id = wi.project_id
  LEFT JOIN commit_risk_reviews crr ON crr.work_item_id = wi.id
`;

function mapWorkItem(row) {
  if (!row) return null;
  return {
    ...row,
    is_pinned: Boolean(row.is_pinned),
  };
}

export async function listWorkItems(userId, filters = {}) {
  const where = ['wi.user_id = $1'];
  const params = [Number(userId)];
  const addParam = (val) => {
    params.push(val);
    return `$${params.length}`;
  };

  if (filters.start_date) {
    where.push(`wi.work_date >= ${addParam(filters.start_date)}`);
  }
  if (filters.end_date) {
    where.push(`wi.work_date <= ${addParam(filters.end_date)}`);
  }
  if (filters.project_id !== undefined && filters.project_id !== null && filters.project_id !== '') {
    where.push(`wi.project_id = ${addParam(Number(filters.project_id))}`);
  }
  if (Array.isArray(filters.project_slugs) && filters.project_slugs.length > 0) {
    const placeholders = filters.project_slugs.map((s) => addParam(String(s).toLowerCase())).join(', ');
    where.push(`LOWER(p.slug) IN (${placeholders})`);
  }
  if (filters.source_type) {
    where.push(`wi.source_type = ${addParam(filters.source_type)}`);
  }
  if (filters.category_id !== undefined && filters.category_id !== null && filters.category_id !== '') {
    where.push(`wi.category_id = ${addParam(Number(filters.category_id))}`);
  }
  if (filters.category) {
    where.push(`LOWER(c.name) = LOWER(${addParam(String(filters.category).trim())})`);
  }
  if (Array.isArray(filters.categories) && filters.categories.length > 0) {
    const placeholders = filters.categories.map((c) => addParam(String(c).trim().toLowerCase())).join(', ');
    where.push(`LOWER(c.name) IN (${placeholders})`);
  }
  if (filters.status) {
    where.push(`wi.status = ${addParam(filters.status)}`);
  }
  if (filters.is_pinned === true || filters.is_pinned === 'true' || filters.is_pinned === '1') {
    where.push('wi.is_pinned = TRUE');
  }
  if (filters.q && String(filters.q).trim()) {
    const p = addParam(`%${String(filters.q).trim()}%`);
    where.push(`(wi.title ILIKE ${p} OR wi.summary ILIKE ${p} OR wi.technical_detail ILIKE ${p} OR c.name ILIKE ${p})`);
  }
  if (Array.isArray(filters.keywords) && filters.keywords.length > 0) {
    const kwClauses = [];
    for (const kw of filters.keywords) {
      const clean = String(kw || '').trim();
      if (!clean) continue;
      const p = addParam(`%${clean}%`);
      kwClauses.push(`(wi.title ILIKE ${p} OR wi.summary ILIKE ${p} OR wi.technical_detail ILIKE ${p} OR c.name ILIKE ${p})`);
    }
    if (kwClauses.length > 0) {
      where.push(`(${kwClauses.join(' OR ')})`);
    }
  }

  const timeExpr = "COALESCE(wi.work_time, to_char(wi.created_at AT TIME ZONE 'Asia/Bangkok', 'HH24:MI:SS'))";
  const orderBy = filters.prioritize_pinned
    ? `ORDER BY wi.is_pinned DESC, wi.work_date DESC, ${timeExpr} DESC, wi.id DESC`
    : `ORDER BY wi.work_date DESC, wi.is_pinned DESC, ${timeExpr} DESC, wi.id DESC`;

  const limitNum = filters.limit ? Math.min(Math.max(1, Number(filters.limit)), 1000) : 500;
  const limitParam = addParam(limitNum);
  const sql = `${BASE_SELECT} WHERE ${where.join(' AND ')} ${orderBy} LIMIT ${limitParam}`;

  const { rows } = await query(sql, params);
  return rows.map(mapWorkItem);
}

export async function getWorkItemById(userId, id) {
  const row = await queryOne(`${BASE_SELECT} WHERE wi.id = $1 AND wi.user_id = $2`, [
    Number(id),
    Number(userId),
  ]);
  return mapWorkItem(row);
}

export async function resolveCategoryForWorkItem(userId, { category_id, category_name, category }) {
  if (category_id) {
    const found = await getCategoryById(userId, category_id);
    if (found) return { category: found, created: false };
  }
  const name = category_name || category;
  return findOrCreateCategory(userId, name);
}

function formatCurrentLocalTime() {
  const now = new Date();
  return [
    String(now.getHours()).padStart(2, '0'),
    String(now.getMinutes()).padStart(2, '0'),
    String(now.getSeconds()).padStart(2, '0'),
  ].join(':');
}

function normalizeStartedDate(startedDate, workDate) {
  if (!startedDate) return null;
  const s = String(startedDate).trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return null;
  return workDate && s > workDate ? workDate : s;
}

function normalizeWorkTime(workTime) {
  if (!workTime) return null;
  const trimmed = String(workTime).trim();
  if (/^\d{2}:\d{2}$/.test(trimmed)) return `${trimmed}:00`;
  if (/^\d{2}:\d{2}:\d{2}$/.test(trimmed)) return trimmed;
  return null;
}

export async function createWorkItem(
  userId,
  {
    project_id = null,
    work_date,
    started_date = null,
    work_time = null,
    source_type = 'manual',
    source_ref = null,
    category_id = null,
    category_name = null,
    category = null,
    title,
    summary = null,
    technical_detail = null,
    status = 'done',
    is_pinned = false,
  }
) {
  const { category: resolvedCat, created: categoryCreated } = await resolveCategoryForWorkItem(
    userId,
    { category_id, category_name, category }
  );

  let validProjectId = null;
  if (project_id) {
    const proj = await queryOne('SELECT id FROM projects WHERE id = $1 AND user_id = $2', [
      Number(project_id),
      Number(userId),
    ]);
    if (proj) validProjectId = proj.id;
  }

  const finalRef = source_ref || `manual:${crypto.randomUUID()}`;
  const finalWorkTime = normalizeWorkTime(work_time) || formatCurrentLocalTime();
  const finalStartedDate = normalizeStartedDate(started_date, work_date);

  const inserted = await queryOne(
    `INSERT INTO work_items
       (user_id, project_id, work_date, started_date, work_time, source_type, source_ref, category_id, title, summary, technical_detail, status, is_pinned)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
     RETURNING id`,
    [
      Number(userId),
      validProjectId,
      work_date,
      finalStartedDate,
      finalWorkTime,
      source_type,
      finalRef,
      resolvedCat.id,
      sanitizeText(title).trim().slice(0, 255),
      summary ? sanitizeText(summary).trim() : null,
      technical_detail ? sanitizeText(technical_detail).trim() : null,
      status,
      Boolean(is_pinned),
    ]
  );

  return {
    item: await getWorkItemById(userId, inserted.id),
    category_created: categoryCreated,
  };
}

export async function updateWorkItem(userId, id, data) {
  const existing = await getWorkItemById(userId, id);
  if (!existing) return null;

  let nextCategoryId = existing.category_id;
  if (data.category_id !== undefined || data.category_name !== undefined || data.category !== undefined) {
    const { category: resolved } = await resolveCategoryForWorkItem(userId, {
      category_id: data.category_id,
      category_name: data.category_name,
      category: data.category,
    });
    nextCategoryId = resolved.id;
  }

  let nextProjectId = existing.project_id;
  if (data.project_id !== undefined) {
    if (data.project_id) {
      const proj = await queryOne('SELECT id FROM projects WHERE id = $1 AND user_id = $2', [
        Number(data.project_id),
        Number(userId),
      ]);
      nextProjectId = proj ? proj.id : null;
    } else {
      nextProjectId = null;
    }
  }

  const nextWorkDate = data.work_date !== undefined ? data.work_date : existing.work_date;
  const nextStartedDate =
    data.started_date !== undefined
      ? normalizeStartedDate(data.started_date, nextWorkDate)
      : existing.started_date;

  await query(
    `UPDATE work_items
     SET project_id = $1,
         work_date = $2,
         started_date = $3,
         work_time = $4,
         category_id = $5,
         title = $6,
         summary = $7,
         technical_detail = $8,
         status = $9,
         is_pinned = $10,
         updated_at = NOW()
     WHERE id = $11 AND user_id = $12`,
    [
      nextProjectId,
      nextWorkDate,
      nextStartedDate,
      data.work_time !== undefined ? normalizeWorkTime(data.work_time) : existing.work_time,
      nextCategoryId,
      data.title !== undefined ? sanitizeText(data.title).trim().slice(0, 255) : existing.title,
      data.summary !== undefined ? (data.summary ? sanitizeText(data.summary).trim() : null) : existing.summary,
      data.technical_detail !== undefined
        ? data.technical_detail
          ? sanitizeText(data.technical_detail).trim()
          : null
        : existing.technical_detail,
      data.status !== undefined ? data.status : existing.status,
      data.is_pinned !== undefined ? Boolean(data.is_pinned) : existing.is_pinned,
      Number(id),
      Number(userId),
    ]
  );

  return getWorkItemById(userId, id);
}

export async function deleteWorkItem(userId, id) {
  const res = await query('DELETE FROM work_items WHERE id = $1 AND user_id = $2', [
    Number(id),
    Number(userId),
  ]);
  return res.rowCount > 0;
}

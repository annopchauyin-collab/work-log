import crypto from 'node:crypto';
import { getDb } from '../db/index.js';
import { sanitizeText } from '../utils/sanitize.js';
import { findOrCreateCategory, getCategoryById } from './categoryService.js';

const BASE_SELECT = `
  SELECT
    wi.id,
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

export function listWorkItems(filters = {}) {
  const db = getDb();
  const where = [];
  const params = [];

  if (filters.start_date) {
    where.push('wi.work_date >= ?');
    params.push(filters.start_date);
  }
  if (filters.end_date) {
    where.push('wi.work_date <= ?');
    params.push(filters.end_date);
  }
  if (filters.project_id !== undefined && filters.project_id !== null && filters.project_id !== '') {
    where.push('wi.project_id = ?');
    params.push(Number(filters.project_id));
  }
  if (Array.isArray(filters.project_slugs) && filters.project_slugs.length > 0) {
    const placeholders = filters.project_slugs.map(() => '?').join(', ');
    where.push(`LOWER(p.slug) IN (${placeholders})`);
    params.push(...filters.project_slugs.map((s) => String(s).toLowerCase()));
  }
  if (filters.source_type) {
    where.push('wi.source_type = ?');
    params.push(filters.source_type);
  }
  if (filters.category_id !== undefined && filters.category_id !== null && filters.category_id !== '') {
    where.push('wi.category_id = ?');
    params.push(Number(filters.category_id));
  }
  if (filters.category) {
    where.push('LOWER(c.name) = LOWER(?)');
    params.push(String(filters.category).trim());
  }
  if (Array.isArray(filters.categories) && filters.categories.length > 0) {
    const placeholders = filters.categories.map(() => '?').join(', ');
    where.push(`LOWER(c.name) IN (${placeholders})`);
    params.push(...filters.categories.map((c) => String(c).trim().toLowerCase()));
  }
  if (filters.status) {
    where.push('wi.status = ?');
    params.push(filters.status);
  }
  if (filters.is_pinned === true || filters.is_pinned === 'true' || filters.is_pinned === '1') {
    where.push('wi.is_pinned = 1');
  }
  if (filters.q && String(filters.q).trim()) {
    const like = `%${String(filters.q).trim()}%`;
    where.push('(wi.title LIKE ? OR wi.summary LIKE ? OR wi.technical_detail LIKE ? OR c.name LIKE ?)');
    params.push(like, like, like, like);
  }
  if (Array.isArray(filters.keywords) && filters.keywords.length > 0) {
    const kwClauses = [];
    for (const kw of filters.keywords) {
      const clean = String(kw || '').trim();
      if (!clean) continue;
      const like = `%${clean}%`;
      kwClauses.push('(wi.title LIKE ? OR wi.summary LIKE ? OR wi.technical_detail LIKE ? OR c.name LIKE ?)');
      params.push(like, like, like, like);
    }
    if (kwClauses.length > 0) {
      where.push(`(${kwClauses.join(' OR ')})`);
    }
  }

  const timeExpr = "COALESCE(wi.work_time, time(wi.created_at, 'localtime'))";
  const orderBy = filters.prioritize_pinned
    ? `ORDER BY wi.is_pinned DESC, wi.work_date DESC, ${timeExpr} DESC, wi.id DESC`
    : `ORDER BY wi.work_date DESC, wi.is_pinned DESC, ${timeExpr} DESC, wi.id DESC`;

  const limitClause = filters.limit ? `LIMIT ${Math.min(Math.max(1, Number(filters.limit)), 1000)}` : 'LIMIT 500';
  const sql = `${BASE_SELECT} ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ${orderBy} ${limitClause}`;

  return db.prepare(sql).all(...params).map(mapWorkItem);
}

export function getWorkItemById(id) {
  const db = getDb();
  const row = db.prepare(`${BASE_SELECT} WHERE wi.id = ?`).get(Number(id));
  return mapWorkItem(row);
}

export function resolveCategoryForWorkItem({ category_id, category_name, category }) {
  if (category_id) {
    const found = getCategoryById(category_id);
    if (found) return { category: found, created: false };
  }
  const name = category_name || category;
  return findOrCreateCategory(name);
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

export function createWorkItem({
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
}) {
  const db = getDb();
  const { category: resolvedCat, created: categoryCreated } = resolveCategoryForWorkItem({
    category_id,
    category_name,
    category,
  });

  const finalRef = source_ref || `manual:${crypto.randomUUID()}`;
  const finalWorkTime = normalizeWorkTime(work_time) || formatCurrentLocalTime();
  const finalStartedDate = normalizeStartedDate(started_date, work_date);
  const info = db
    .prepare(
      `INSERT INTO work_items
         (project_id, work_date, started_date, work_time, source_type, source_ref, category_id, title, summary, technical_detail, status, is_pinned)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      project_id ? Number(project_id) : null,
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
      is_pinned ? 1 : 0
    );

  return {
    item: getWorkItemById(info.lastInsertRowid),
    category_created: categoryCreated,
  };
}

export function updateWorkItem(id, data) {
  const db = getDb();
  const existing = getWorkItemById(id);
  if (!existing) return null;

  let nextCategoryId = existing.category_id;
  if (data.category_id !== undefined || data.category_name !== undefined || data.category !== undefined) {
    const { category: resolved } = resolveCategoryForWorkItem({
      category_id: data.category_id,
      category_name: data.category_name,
      category: data.category,
    });
    nextCategoryId = resolved.id;
  }

  db.prepare(
    `UPDATE work_items
     SET project_id = ?,
         work_date = ?,
         started_date = ?,
         work_time = ?,
         category_id = ?,
         title = ?,
         summary = ?,
         technical_detail = ?,
         status = ?,
         is_pinned = ?,
         updated_at = datetime('now')
     WHERE id = ?`
  ).run(
    data.project_id !== undefined ? (data.project_id ? Number(data.project_id) : null) : existing.project_id,
    data.work_date !== undefined ? data.work_date : existing.work_date,
    data.started_date !== undefined
      ? normalizeStartedDate(data.started_date, data.work_date !== undefined ? data.work_date : existing.work_date)
      : existing.started_date,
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
    data.is_pinned !== undefined ? (data.is_pinned ? 1 : 0) : existing.is_pinned ? 1 : 0,
    Number(id)
  );

  return getWorkItemById(id);
}

export function deleteWorkItem(id) {
  const db = getDb();
  const res = db.prepare('DELETE FROM work_items WHERE id = ?').run(Number(id));
  return res.changes > 0;
}

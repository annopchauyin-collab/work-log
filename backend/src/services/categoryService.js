import { getDb } from '../db/index.js';

// Synonyms mapped to canonical default categories to prevent duplicate category clutter
const SYNONYM_MAP = {
  // bugfix
  bug: 'bugfix',
  bugs: 'bugfix',
  fix: 'bugfix',
  hotfix: 'bugfix',
  'bug fix': 'bugfix',
  'แก้บั๊ก': 'bugfix',
  'แก้ไขบั๊ก': 'bugfix',
  'แก้ข้อผิดพลาด': 'bugfix',
  // feature
  feat: 'feature',
  enhancement: 'feature',
  development: 'feature',
  dev: 'feature',
  'พัฒนาฟีเจอร์': 'feature',
  'เพิ่มฟีเจอร์': 'feature',
  'ฟีเจอร์': 'feature',
  // infra
  infrastructure: 'infra',
  devops: 'infra',
  deploy: 'infra',
  deployment: 'infra',
  server: 'infra',
  ci: 'infra',
  'ci/cd': 'infra',
  docker: 'infra',
  k8s: 'infra',
  k3s: 'infra',
  // meeting
  meetings: 'meeting',
  sync: 'meeting',
  standup: 'meeting',
  'ประชุม': 'meeting',
  'นัดคุย': 'meeting',
  // support
  'it support': 'support',
  helpdesk: 'support',
  troubleshoot: 'support',
  troubleshooting: 'support',
  'ซัพพอร์ต': 'support',
  'ช่วยเหลือ': 'support',
  'แก้ปัญหาหน้างาน': 'support',
  // planning
  plan: 'planning',
  design: 'planning',
  architecture: 'planning',
  spec: 'planning',
  'วางแผน': 'planning',
  'ออกแบบระบบ': 'planning',
  // admin
  administration: 'admin',
  document: 'admin',
  documentation: 'admin',
  docs: 'admin',
  paperwork: 'admin',
  'งานเอกสาร': 'admin',
  'ธุรการ': 'admin',
  'เอกสาร': 'admin',
};

function mapCategory(row) {
  if (!row) return null;
  return {
    ...row,
    is_default: Boolean(row.is_default),
  };
}

export function normalizeCategoryName(name) {
  return String(name || '')
    .trim()
    .replace(/\s+/g, ' ');
}

export function listCategories() {
  const db = getDb();
  return db
    .prepare(
      `SELECT c.*,
         (SELECT COUNT(*) FROM work_items wi WHERE wi.category_id = c.id) AS usage_count
       FROM categories c
       ORDER BY c.is_default DESC, c.name ASC`
    )
    .all()
    .map(mapCategory);
}

export function getCategoryById(id) {
  const db = getDb();
  const row = db.prepare('SELECT * FROM categories WHERE id = ?').get(Number(id));
  return mapCategory(row);
}

export function getCategoryByName(name) {
  const normalized = normalizeCategoryName(name);
  if (!normalized) return null;
  const db = getDb();
  const exact = db
    .prepare('SELECT * FROM categories WHERE name = ? COLLATE NOCASE')
    .get(normalized);
  if (exact) return mapCategory(exact);

  const canonical = SYNONYM_MAP[normalized.toLowerCase()];
  if (canonical) {
    const mapped = db
      .prepare('SELECT * FROM categories WHERE name = ? COLLATE NOCASE')
      .get(canonical);
    if (mapped) return mapCategory(mapped);
  }
  return null;
}

export function createCategory(name, { isDefault = false } = {}) {
  const normalized = normalizeCategoryName(name);
  if (!normalized) {
    throw new Error('Category name is required.');
  }
  const existing = getCategoryByName(normalized);
  if (existing) {
    return { category: existing, created: false };
  }
  const db = getDb();
  const info = db
    .prepare('INSERT INTO categories (name, is_default) VALUES (?, ?)')
    .run(normalized, isDefault ? 1 : 0);
  return { category: getCategoryById(info.lastInsertRowid), created: true };
}

export function findOrCreateCategory(name) {
  const normalized = normalizeCategoryName(name);
  if (!normalized) {
    const fallback = getCategoryByName('admin') || listCategories()[0];
    return { category: fallback, created: false };
  }
  const existing = getCategoryByName(normalized);
  if (existing) {
    return { category: existing, created: false };
  }
  return createCategory(normalized, { isDefault: false });
}

export function renameCategory(id, newName) {
  const db = getDb();
  const existing = getCategoryById(id);
  if (!existing) return null;

  const normalized = normalizeCategoryName(newName);
  if (!normalized) throw new Error('Category name cannot be empty.');

  const duplicate = db
    .prepare('SELECT id FROM categories WHERE name = ? COLLATE NOCASE AND id != ?')
    .get(normalized, Number(id));
  if (duplicate) {
    const err = new Error(`Category "${normalized}" already exists. Use merge instead.`);
    err.statusCode = 409;
    throw err;
  }

  db.prepare('UPDATE categories SET name = ? WHERE id = ?').run(normalized, Number(id));
  return getCategoryById(id);
}

export function mergeCategories(sourceId, targetId) {
  const db = getDb();
  const srcId = Number(sourceId);
  const dstId = Number(targetId);
  if (srcId === dstId) {
    const err = new Error('Source and target categories must be different.');
    err.statusCode = 400;
    throw err;
  }
  const src = getCategoryById(srcId);
  const dst = getCategoryById(dstId);
  if (!src || !dst) {
    const err = new Error('Source or target category not found.');
    err.statusCode = 404;
    throw err;
  }

  const tx = db.transaction(() => {
    const updated = db
      .prepare('UPDATE work_items SET category_id = ?, updated_at = datetime(\'now\') WHERE category_id = ?')
      .run(dstId, srcId);
    db.prepare('DELETE FROM categories WHERE id = ?').run(srcId);
    return updated.changes;
  });

  const movedItems = tx();
  return { merged: true, target: getCategoryById(dstId), moved_items: movedItems };
}

export function deleteCategory(id) {
  const db = getDb();
  const existing = getCategoryById(id);
  if (!existing) return { deleted: false, reason: 'not_found' };

  const usage = db
    .prepare('SELECT COUNT(*) AS cnt FROM work_items WHERE category_id = ?')
    .get(Number(id)).cnt;
  if (usage > 0) {
    const err = new Error(
      `Cannot delete category "${existing.name}" because ${usage} work item(s) use it. Merge it into another category first.`
    );
    err.statusCode = 409;
    throw err;
  }

  db.prepare('DELETE FROM categories WHERE id = ?').run(Number(id));
  return { deleted: true };
}

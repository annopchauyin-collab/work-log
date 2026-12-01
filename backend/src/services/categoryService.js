import { query, queryOne, withTransaction } from '../db/index.js';

const SYNONYM_MAP = {
  bug: 'bugfix',
  bugs: 'bugfix',
  fix: 'bugfix',
  hotfix: 'bugfix',
  'bug fix': 'bugfix',
  'แก้บั๊ก': 'bugfix',
  'แก้ไขบั๊ก': 'bugfix',
  'แก้ข้อผิดพลาด': 'bugfix',
  feat: 'feature',
  enhancement: 'feature',
  development: 'feature',
  dev: 'feature',
  'พัฒนาฟีเจอร์': 'feature',
  'เพิ่มฟีเจอร์': 'feature',
  'ฟีเจอร์': 'feature',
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
  meetings: 'meeting',
  sync: 'meeting',
  standup: 'meeting',
  'ประชุม': 'meeting',
  'นัดคุย': 'meeting',
  'it support': 'support',
  helpdesk: 'support',
  troubleshoot: 'support',
  troubleshooting: 'support',
  'ซัพพอร์ต': 'support',
  'ช่วยเหลือ': 'support',
  'แก้ปัญหาหน้างาน': 'support',
  plan: 'planning',
  design: 'planning',
  architecture: 'planning',
  spec: 'planning',
  'วางแผน': 'planning',
  'ออกแบบระบบ': 'planning',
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
    usage_count: row.usage_count !== undefined ? Number(row.usage_count) : undefined,
  };
}

export function normalizeCategoryName(name) {
  return String(name || '')
    .trim()
    .replace(/\s+/g, ' ');
}

export async function listCategories(userId) {
  const { rows } = await query(
    `SELECT c.*,
       (SELECT COUNT(*)::int FROM work_items wi WHERE wi.category_id = c.id AND wi.user_id = c.user_id) AS usage_count
     FROM categories c
     WHERE c.user_id = $1
     ORDER BY c.is_default DESC, c.name ASC`,
    [Number(userId)]
  );
  return rows.map(mapCategory);
}

export async function getCategoryById(userId, id) {
  const row = await queryOne('SELECT * FROM categories WHERE id = $1 AND user_id = $2', [
    Number(id),
    Number(userId),
  ]);
  return mapCategory(row);
}

export async function getCategoryByName(userId, name) {
  const normalized = normalizeCategoryName(name);
  if (!normalized) return null;
  const exact = await queryOne(
    'SELECT * FROM categories WHERE user_id = $1 AND LOWER(name) = LOWER($2)',
    [Number(userId), normalized]
  );
  if (exact) return mapCategory(exact);

  const canonical = SYNONYM_MAP[normalized.toLowerCase()];
  if (canonical) {
    const mapped = await queryOne(
      'SELECT * FROM categories WHERE user_id = $1 AND LOWER(name) = LOWER($2)',
      [Number(userId), canonical]
    );
    if (mapped) return mapCategory(mapped);
  }
  return null;
}

export async function createCategory(userId, name, { isDefault = false } = {}) {
  const normalized = normalizeCategoryName(name);
  if (!normalized) {
    throw new Error('Category name is required.');
  }
  const existing = await getCategoryByName(userId, normalized);
  if (existing) {
    return { category: existing, created: false };
  }
  const row = await queryOne(
    `INSERT INTO categories (user_id, name, is_default)
     VALUES ($1, $2, $3)
     RETURNING *`,
    [Number(userId), normalized, Boolean(isDefault)]
  );
  return { category: mapCategory(row), created: true };
}

export async function findOrCreateCategory(userId, name) {
  const normalized = normalizeCategoryName(name);
  if (!normalized) {
    const fallback = (await getCategoryByName(userId, 'admin')) || (await listCategories(userId))[0];
    return { category: fallback, created: false };
  }
  const existing = await getCategoryByName(userId, normalized);
  if (existing) {
    return { category: existing, created: false };
  }
  return createCategory(userId, normalized, { isDefault: false });
}

export async function renameCategory(userId, id, newName) {
  const existing = await getCategoryById(userId, id);
  if (!existing) return null;

  const normalized = normalizeCategoryName(newName);
  if (!normalized) throw new Error('Category name cannot be empty.');

  const duplicate = await queryOne(
    'SELECT id FROM categories WHERE user_id = $1 AND LOWER(name) = LOWER($2) AND id != $3',
    [Number(userId), normalized, Number(id)]
  );
  if (duplicate) {
    const err = new Error(`Category "${normalized}" already exists. Use merge instead.`);
    err.statusCode = 409;
    throw err;
  }

  const row = await queryOne(
    'UPDATE categories SET name = $1 WHERE id = $2 AND user_id = $3 RETURNING *',
    [normalized, Number(id), Number(userId)]
  );
  return mapCategory(row);
}

export async function mergeCategories(userId, sourceId, targetId) {
  const srcId = Number(sourceId);
  const dstId = Number(targetId);
  if (srcId === dstId) {
    const err = new Error('Source and target categories must be different.');
    err.statusCode = 400;
    throw err;
  }
  const src = await getCategoryById(userId, srcId);
  const dst = await getCategoryById(userId, dstId);
  if (!src || !dst) {
    const err = new Error('Source or target category not found.');
    err.statusCode = 404;
    throw err;
  }

  const movedItems = await withTransaction(async (client) => {
    const updated = await client.query(
      'UPDATE work_items SET category_id = $1, updated_at = NOW() WHERE category_id = $2 AND user_id = $3',
      [dstId, srcId, Number(userId)]
    );
    await client.query('DELETE FROM categories WHERE id = $1 AND user_id = $2', [
      srcId,
      Number(userId),
    ]);
    return updated.rowCount;
  });

  return { merged: true, target: await getCategoryById(userId, dstId), moved_items: movedItems };
}

export async function deleteCategory(userId, id) {
  const existing = await getCategoryById(userId, id);
  if (!existing) return { deleted: false, reason: 'not_found' };

  const usage = (
    await queryOne('SELECT COUNT(*)::int AS cnt FROM work_items WHERE category_id = $1 AND user_id = $2', [
      Number(id),
      Number(userId),
    ])
  ).cnt;
  if (usage > 0) {
    const err = new Error(
      `Cannot delete category "${existing.name}" because ${usage} work item(s) use it. Merge it into another category first.`
    );
    err.statusCode = 409;
    throw err;
  }

  await query('DELETE FROM categories WHERE id = $1 AND user_id = $2', [Number(id), Number(userId)]);
  return { deleted: true };
}

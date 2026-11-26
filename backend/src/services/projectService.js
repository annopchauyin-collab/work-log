import { getDb } from '../db/index.js';

function mapProject(row) {
  if (!row) return null;
  return {
    ...row,
    is_active: Boolean(row.is_active),
  };
}

export function listProjects({ includeInactive = true } = {}) {
  const db = getDb();
  const sql = includeInactive
    ? `SELECT p.*,
         (SELECT COUNT(*) FROM work_items wi WHERE wi.project_id = p.id) AS work_item_count,
         (SELECT COUNT(*) FROM git_repositories gr WHERE gr.project_id = p.id) AS repo_count
       FROM projects p
       ORDER BY p.is_active DESC, p.name ASC`
    : `SELECT p.*,
         (SELECT COUNT(*) FROM work_items wi WHERE wi.project_id = p.id) AS work_item_count,
         (SELECT COUNT(*) FROM git_repositories gr WHERE gr.project_id = p.id) AS repo_count
       FROM projects p
       WHERE p.is_active = 1
       ORDER BY p.name ASC`;
  return db.prepare(sql).all().map(mapProject);
}

export function getProjectById(id) {
  const db = getDb();
  const row = db.prepare('SELECT * FROM projects WHERE id = ?').get(Number(id));
  return mapProject(row);
}

export function getProjectBySlug(slug) {
  if (!slug) return null;
  const db = getDb();
  const row = db
    .prepare('SELECT * FROM projects WHERE LOWER(slug) = LOWER(?)')
    .get(String(slug).trim());
  return mapProject(row);
}

export function createProject({ name, slug, description = null, color = '#3B82F6' }) {
  const db = getDb();
  const normalizedSlug = slug
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '');
  const info = db
    .prepare(
      `INSERT INTO projects (name, slug, description, color)
       VALUES (?, ?, ?, ?)`
    )
    .run(name.trim(), normalizedSlug, description ?? null, color);
  return getProjectById(info.lastInsertRowid);
}

export function updateProject(id, data) {
  const db = getDb();
  const existing = getProjectById(id);
  if (!existing) return null;

  const next = {
    name: data.name !== undefined ? data.name.trim() : existing.name,
    slug:
      data.slug !== undefined
        ? data.slug
            .trim()
            .toLowerCase()
            .replace(/[^a-z0-9-]+/g, '-')
            .replace(/^-+|-+$/g, '')
        : existing.slug,
    description: data.description !== undefined ? data.description : existing.description,
    color: data.color !== undefined ? data.color : existing.color,
    is_active: data.is_active !== undefined ? (data.is_active ? 1 : 0) : existing.is_active ? 1 : 0,
  };

  db.prepare(
    `UPDATE projects
     SET name = ?, slug = ?, description = ?, color = ?, is_active = ?
     WHERE id = ?`
  ).run(next.name, next.slug, next.description, next.color, next.is_active, Number(id));

  return getProjectById(id);
}

export function deleteProject(id) {
  const db = getDb();
  const existing = getProjectById(id);
  if (!existing) return { deleted: false, reason: 'not_found' };

  const repoCount = db
    .prepare('SELECT COUNT(*) AS cnt FROM git_repositories WHERE project_id = ?')
    .get(Number(id)).cnt;
  const itemCount = db
    .prepare('SELECT COUNT(*) AS cnt FROM work_items WHERE project_id = ?')
    .get(Number(id)).cnt;

  if (repoCount > 0 || itemCount > 0) {
    // Soft-disable when referenced by repositories or work items
    db.prepare('UPDATE projects SET is_active = 0 WHERE id = ?').run(Number(id));
    return {
      deleted: true,
      soft_deleted: true,
      message: 'Project has linked repositories or work items and was deactivated instead of hard-deleted.',
    };
  }

  db.prepare('DELETE FROM projects WHERE id = ?').run(Number(id));
  return { deleted: true, soft_deleted: false };
}

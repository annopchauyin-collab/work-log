import { query, queryOne } from '../db/index.js';

function mapProject(row) {
  if (!row) return null;
  return {
    ...row,
    is_active: Boolean(row.is_active),
    work_item_count: row.work_item_count !== undefined ? Number(row.work_item_count) : undefined,
    repo_count: row.repo_count !== undefined ? Number(row.repo_count) : undefined,
  };
}

export async function listProjects(userId, { includeInactive = true } = {}) {
  const sql = includeInactive
    ? `SELECT p.*,
         (SELECT COUNT(*)::int FROM work_items wi WHERE wi.project_id = p.id AND wi.user_id = p.user_id) AS work_item_count,
         (SELECT COUNT(*)::int FROM git_repositories gr WHERE gr.project_id = p.id AND gr.user_id = p.user_id) AS repo_count
       FROM projects p
       WHERE p.user_id = $1
       ORDER BY p.is_active DESC, p.name ASC`
    : `SELECT p.*,
         (SELECT COUNT(*)::int FROM work_items wi WHERE wi.project_id = p.id AND wi.user_id = p.user_id) AS work_item_count,
         (SELECT COUNT(*)::int FROM git_repositories gr WHERE gr.project_id = p.id AND gr.user_id = p.user_id) AS repo_count
       FROM projects p
       WHERE p.user_id = $1 AND p.is_active = TRUE
       ORDER BY p.name ASC`;
  const { rows } = await query(sql, [Number(userId)]);
  return rows.map(mapProject);
}

export async function getProjectById(userId, id) {
  const row = await queryOne('SELECT * FROM projects WHERE id = $1 AND user_id = $2', [
    Number(id),
    Number(userId),
  ]);
  return mapProject(row);
}

export async function getProjectBySlug(userId, slug) {
  if (!slug) return null;
  const row = await queryOne(
    'SELECT * FROM projects WHERE user_id = $1 AND LOWER(slug) = LOWER($2)',
    [Number(userId), String(slug).trim()]
  );
  return mapProject(row);
}

export async function createProject(userId, { name, slug, description = null, color = '#3B82F6' }) {
  const normalizedSlug = slug
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '');
  const row = await queryOne(
    `INSERT INTO projects (user_id, name, slug, description, color)
     VALUES ($1, $2, $3, $4, $5)
     RETURNING *`,
    [Number(userId), name.trim(), normalizedSlug, description ?? null, color]
  );
  return mapProject(row);
}

export async function updateProject(userId, id, data) {
  const existing = await getProjectById(userId, id);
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
    is_active: data.is_active !== undefined ? Boolean(data.is_active) : existing.is_active,
  };

  const row = await queryOne(
    `UPDATE projects
     SET name = $1, slug = $2, description = $3, color = $4, is_active = $5
     WHERE id = $6 AND user_id = $7
     RETURNING *`,
    [next.name, next.slug, next.description, next.color, next.is_active, Number(id), Number(userId)]
  );
  return mapProject(row);
}

export async function deleteProject(userId, id) {
  const existing = await getProjectById(userId, id);
  if (!existing) return { deleted: false, reason: 'not_found' };

  const repoCnt = (
    await queryOne('SELECT COUNT(*)::int AS cnt FROM git_repositories WHERE project_id = $1 AND user_id = $2', [
      Number(id),
      Number(userId),
    ])
  ).cnt;
  const itemCnt = (
    await queryOne('SELECT COUNT(*)::int AS cnt FROM work_items WHERE project_id = $1 AND user_id = $2', [
      Number(id),
      Number(userId),
    ])
  ).cnt;

  if (repoCnt > 0 || itemCnt > 0) {
    await query('UPDATE projects SET is_active = FALSE WHERE id = $1 AND user_id = $2', [
      Number(id),
      Number(userId),
    ]);
    return {
      deleted: true,
      soft_deleted: true,
      message: 'Project has linked repositories or work items and was deactivated instead of hard-deleted.',
    };
  }

  await query('DELETE FROM projects WHERE id = $1 AND user_id = $2', [Number(id), Number(userId)]);
  return { deleted: true, soft_deleted: false };
}

import fs from 'node:fs';
import path from 'node:path';
import { query, queryOne } from '../db/index.js';
import { env } from '../config/env.js';
import { encryptSecret } from '../utils/crypto.js';

function mapPublicRepo(row) {
  if (!row) return null;
  const { encrypted_token, ...rest } = row;
  return {
    ...rest,
    has_token: Boolean(encrypted_token),
    is_active: Boolean(row.is_active),
  };
}

export async function listRepositories(userId) {
  const { rows } = await query(
    `SELECT r.*, p.name AS project_name, p.slug AS project_slug, p.color AS project_color
     FROM git_repositories r
     LEFT JOIN projects p ON p.id = r.project_id AND p.user_id = r.user_id
     WHERE r.user_id = $1
     ORDER BY r.created_at DESC`,
    [Number(userId)]
  );
  return rows.map(mapPublicRepo);
}

export async function getRepositoryById(userId, id, { includeSecret = false } = {}) {
  const row = await queryOne(
    `SELECT r.*, p.name AS project_name, p.slug AS project_slug, p.color AS project_color
     FROM git_repositories r
     LEFT JOIN projects p ON p.id = r.project_id AND p.user_id = r.user_id
     WHERE r.id = $1 AND r.user_id = $2`,
    [Number(id), Number(userId)]
  );
  if (!row) return null;
  if (includeSecret) {
    return { ...row, is_active: Boolean(row.is_active), has_token: Boolean(row.encrypted_token) };
  }
  return mapPublicRepo(row);
}

export async function createRepository(
  userId,
  {
    project_id,
    name,
    repo_url,
    branch = 'main',
    auth_type = 'none',
    token = null,
    author_emails,
    is_active = true,
  }
) {
  const project = await queryOne('SELECT id FROM projects WHERE id = $1 AND user_id = $2', [
    Number(project_id),
    Number(userId),
  ]);
  if (!project) {
    const err = new Error('Selected project not found.');
    err.statusCode = 400;
    throw err;
  }

  const encryptedToken = auth_type === 'token' && token ? encryptSecret(token) : null;
  const inserted = await queryOne(
    `INSERT INTO git_repositories
       (user_id, project_id, name, repo_url, branch, auth_type, encrypted_token, author_emails, is_active)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
     RETURNING id`,
    [
      Number(userId),
      Number(project_id),
      name.trim(),
      repo_url.trim(),
      branch.trim() || 'main',
      auth_type,
      encryptedToken,
      author_emails.trim(),
      Boolean(is_active),
    ]
  );

  const id = inserted.id;
  // Isolate Git bare repo cache per user
  const cachePath = path.join(env.gitCacheDir, `u-${Number(userId)}`, `repo-${id}.git`);
  await query('UPDATE git_repositories SET local_cache_path = $1 WHERE id = $2 AND user_id = $3', [
    cachePath,
    id,
    Number(userId),
  ]);

  return getRepositoryById(userId, id);
}

export async function updateRepository(userId, id, data) {
  const existing = await getRepositoryById(userId, id, { includeSecret: true });
  if (!existing) return null;

  const nextAuthType = data.auth_type ?? existing.auth_type;
  let nextEncryptedToken = existing.encrypted_token;

  if (nextAuthType !== 'token') {
    nextEncryptedToken = null;
  } else if (data.token !== undefined && data.token !== '') {
    nextEncryptedToken = encryptSecret(data.token);
  }

  await query(
    `UPDATE git_repositories
     SET project_id = $1, name = $2, repo_url = $3, branch = $4, auth_type = $5,
         encrypted_token = $6, author_emails = $7, is_active = $8
     WHERE id = $9 AND user_id = $10`,
    [
      data.project_id !== undefined ? Number(data.project_id) : existing.project_id,
      data.name !== undefined ? data.name.trim() : existing.name,
      data.repo_url !== undefined ? data.repo_url.trim() : existing.repo_url,
      data.branch !== undefined ? data.branch.trim() : existing.branch,
      nextAuthType,
      nextEncryptedToken,
      data.author_emails !== undefined ? data.author_emails.trim() : existing.author_emails,
      data.is_active !== undefined ? Boolean(data.is_active) : existing.is_active,
      Number(id),
      Number(userId),
    ]
  );

  return getRepositoryById(userId, id);
}

export async function deleteRepository(userId, id) {
  const existing = await getRepositoryById(userId, id, { includeSecret: true });
  if (!existing) return false;

  await query('DELETE FROM git_repositories WHERE id = $1 AND user_id = $2', [
    Number(id),
    Number(userId),
  ]);

  if (existing.local_cache_path && fs.existsSync(existing.local_cache_path)) {
    try {
      fs.rmSync(existing.local_cache_path, { recursive: true, force: true });
    } catch {
      // Ignore cleanup errors
    }
  }
  return true;
}

export async function listSyncLogs(userId, { repositoryId = null, limit = 30 } = {}) {
  const safeLimit = Math.min(Math.max(1, Number(limit) || 30), 200);
  if (repositoryId) {
    const { rows } = await query(
      `SELECT sl.*, r.name AS repository_name
       FROM sync_logs sl
       LEFT JOIN git_repositories r ON r.id = sl.repository_id
       WHERE sl.user_id = $1 AND sl.repository_id = $2
       ORDER BY sl.started_at DESC
       LIMIT $3`,
      [Number(userId), Number(repositoryId), safeLimit]
    );
    return rows;
  }
  const { rows } = await query(
    `SELECT sl.*, r.name AS repository_name
     FROM sync_logs sl
     LEFT JOIN git_repositories r ON r.id = sl.repository_id
     WHERE sl.user_id = $1
     ORDER BY sl.started_at DESC
     LIMIT $2`,
    [Number(userId), safeLimit]
  );
  return rows;
}

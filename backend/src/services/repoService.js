import fs from 'node:fs';
import path from 'node:path';
import { getDb } from '../db/index.js';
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

export function listRepositories() {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT r.*, p.name AS project_name, p.slug AS project_slug, p.color AS project_color
       FROM git_repositories r
       LEFT JOIN projects p ON p.id = r.project_id
       ORDER BY r.created_at DESC`
    )
    .all();
  return rows.map(mapPublicRepo);
}

export function getRepositoryById(id, { includeSecret = false } = {}) {
  const db = getDb();
  const row = db
    .prepare(
      `SELECT r.*, p.name AS project_name, p.slug AS project_slug, p.color AS project_color
       FROM git_repositories r
       LEFT JOIN projects p ON p.id = r.project_id
       WHERE r.id = ?`
    )
    .get(Number(id));
  if (!row) return null;
  if (includeSecret) {
    return { ...row, is_active: Boolean(row.is_active), has_token: Boolean(row.encrypted_token) };
  }
  return mapPublicRepo(row);
}

export function createRepository({
  project_id,
  name,
  repo_url,
  branch = 'main',
  auth_type = 'none',
  token = null,
  author_emails,
  is_active = true,
}) {
  const db = getDb();
  const encryptedToken = auth_type === 'token' && token ? encryptSecret(token) : null;

  const info = db
    .prepare(
      `INSERT INTO git_repositories
         (project_id, name, repo_url, branch, auth_type, encrypted_token, author_emails, is_active)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      Number(project_id),
      name.trim(),
      repo_url.trim(),
      branch.trim() || 'main',
      auth_type,
      encryptedToken,
      author_emails.trim(),
      is_active ? 1 : 0
    );

  const id = info.lastInsertRowid;
  const cachePath = path.join(env.gitCacheDir, `repo-${id}.git`);
  db.prepare('UPDATE git_repositories SET local_cache_path = ? WHERE id = ?').run(cachePath, id);

  return getRepositoryById(id);
}

export function updateRepository(id, data) {
  const db = getDb();
  const existing = getRepositoryById(id, { includeSecret: true });
  if (!existing) return null;

  const nextAuthType = data.auth_type ?? existing.auth_type;
  let nextEncryptedToken = existing.encrypted_token;

  if (nextAuthType !== 'token') {
    nextEncryptedToken = null;
  } else if (data.token !== undefined && data.token !== '') {
    nextEncryptedToken = encryptSecret(data.token);
  }

  db.prepare(
    `UPDATE git_repositories
     SET project_id = ?, name = ?, repo_url = ?, branch = ?, auth_type = ?,
         encrypted_token = ?, author_emails = ?, is_active = ?
     WHERE id = ?`
  ).run(
    data.project_id !== undefined ? Number(data.project_id) : existing.project_id,
    data.name !== undefined ? data.name.trim() : existing.name,
    data.repo_url !== undefined ? data.repo_url.trim() : existing.repo_url,
    data.branch !== undefined ? data.branch.trim() : existing.branch,
    nextAuthType,
    nextEncryptedToken,
    data.author_emails !== undefined ? data.author_emails.trim() : existing.author_emails,
    data.is_active !== undefined ? (data.is_active ? 1 : 0) : existing.is_active ? 1 : 0,
    Number(id)
  );

  return getRepositoryById(id);
}

export function deleteRepository(id) {
  const db = getDb();
  const existing = getRepositoryById(id, { includeSecret: true });
  if (!existing) return false;

  db.prepare('DELETE FROM git_repositories WHERE id = ?').run(Number(id));

  if (existing.local_cache_path && fs.existsSync(existing.local_cache_path)) {
    try {
      fs.rmSync(existing.local_cache_path, { recursive: true, force: true });
    } catch {
      // Ignore cleanup errors if directory is already gone
    }
  }
  return true;
}

export function listSyncLogs({ repositoryId = null, limit = 30 } = {}) {
  const db = getDb();
  if (repositoryId) {
    return db
      .prepare(
        `SELECT sl.*, r.name AS repository_name
         FROM sync_logs sl
         LEFT JOIN git_repositories r ON r.id = sl.repository_id
         WHERE sl.repository_id = ?
         ORDER BY sl.started_at DESC
         LIMIT ?`
      )
      .all(Number(repositoryId), Number(limit));
  }
  return db
    .prepare(
      `SELECT sl.*, r.name AS repository_name
       FROM sync_logs sl
       LEFT JOIN git_repositories r ON r.id = sl.repository_id
       ORDER BY sl.started_at DESC
       LIMIT ?`
    )
    .all(Number(limit));
}

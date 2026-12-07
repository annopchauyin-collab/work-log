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

function resolveAuthCredentials({
  auth_type,
  auth_username,
  token,
  clear_token = false,
  copy_token_from_repo_id,
  existingAuthUsername = null,
  existingEncryptedToken = null,
}) {
  if (auth_type === 'none') {
    return { authUsername: null, encryptedToken: null };
  }

  let nextUsername =
    auth_username !== undefined
      ? String(auth_username || '').trim() || null
      : existingAuthUsername || null;

  let nextEncryptedToken = existingEncryptedToken;
  if (clear_token) {
    nextEncryptedToken = null;
  } else if (token) {
    nextEncryptedToken = encryptSecret(token);
  } else if (copy_token_from_repo_id) {
    const source = getRepositoryById(copy_token_from_repo_id, { includeSecret: true });
    if (!source || !source.encrypted_token) {
      const err = new Error('Repository ต้นทางยังไม่ได้บันทึก Token/Password ไว้');
      err.statusCode = 400;
      throw err;
    }
    nextEncryptedToken = source.encrypted_token;
    if (!nextUsername && source.auth_username) {
      nextUsername = source.auth_username;
    }
  }

  return { authUsername: nextUsername, encryptedToken: nextEncryptedToken };
}

export function createRepository({
  project_id,
  name,
  repo_url,
  branch = 'main',
  auth_type = 'none',
  auth_username = null,
  token = null,
  copy_token_from_repo_id = null,
  author_emails,
  is_active = true,
}) {
  const db = getDb();
  const { authUsername, encryptedToken } = resolveAuthCredentials({
    auth_type,
    auth_username,
    token,
    copy_token_from_repo_id,
  });

  const info = db
    .prepare(
      `INSERT INTO git_repositories
         (project_id, name, repo_url, branch, auth_type, auth_username, encrypted_token, author_emails, is_active)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      Number(project_id),
      name.trim(),
      repo_url.trim(),
      branch.trim() || 'main',
      auth_type,
      authUsername,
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
  const { authUsername: nextAuthUsername, encryptedToken: nextEncryptedToken } =
    resolveAuthCredentials({
      auth_type: nextAuthType,
      auth_username: data.auth_username,
      token: data.token,
      clear_token: Boolean(data.clear_token),
      copy_token_from_repo_id: data.copy_token_from_repo_id,
      existingAuthUsername: existing.auth_username,
      existingEncryptedToken: existing.encrypted_token,
    });

  db.prepare(
    `UPDATE git_repositories
     SET project_id = ?, name = ?, repo_url = ?, branch = ?, auth_type = ?,
         auth_username = ?, encrypted_token = ?, author_emails = ?, is_active = ?
     WHERE id = ?`
  ).run(
    data.project_id !== undefined ? Number(data.project_id) : existing.project_id,
    data.name !== undefined ? data.name.trim() : existing.name,
    data.repo_url !== undefined ? data.repo_url.trim() : existing.repo_url,
    data.branch !== undefined ? data.branch.trim() : existing.branch,
    nextAuthType,
    nextAuthUsername,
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

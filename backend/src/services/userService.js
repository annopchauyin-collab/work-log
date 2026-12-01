import crypto from 'node:crypto';
import { GoogleGenAI } from '@google/genai';
import { query, queryOne, seedDefaultCategoriesForUser, withTransaction } from '../db/index.js';
import { decryptSecret, encryptSecret } from '../utils/crypto.js';
import { hashPassword, verifyPassword } from './authService.js';

function mapPublicUser(row) {
  if (!row) return null;
  return {
    id: row.id,
    username: row.username,
    display_name: row.display_name,
    role: row.role,
    is_active: Boolean(row.is_active),
    has_gemini_key: Boolean(row.encrypted_gemini_api_key),
    gemini_key_prefix: row.gemini_key_prefix || null,
    telegram_chat_id: row.telegram_chat_id || null,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

function buildKeyPrefix(rawKey) {
  const s = String(rawKey || '').trim();
  if (s.length <= 10) return '****';
  return `${s.slice(0, 6)}...${s.slice(-4)}`;
}

export function hashWebhookKey(rawKey) {
  return crypto.createHash('sha256').update(String(rawKey || '')).digest('hex');
}

export async function getUserById(id) {
  const row = await queryOne('SELECT * FROM users WHERE id = $1', [Number(id)]);
  return mapPublicUser(row);
}

export async function getUserByUsername(username) {
  const row = await queryOne('SELECT * FROM users WHERE LOWER(username) = LOWER($1)', [
    String(username || '').trim(),
  ]);
  return row || null;
}

export async function getPrimaryAdminUser() {
  const row = await queryOne(
    `SELECT * FROM users WHERE role = 'admin' AND is_active = TRUE ORDER BY id ASC LIMIT 1`
  );
  return mapPublicUser(row);
}

export async function listAllUsers() {
  const { rows } = await query(
    `SELECT id, username, display_name, role, is_active, encrypted_gemini_api_key, gemini_key_prefix, telegram_chat_id, created_at, updated_at
     FROM users
     ORDER BY CASE WHEN role = 'admin' THEN 0 ELSE 1 END, id ASC`
  );
  return rows.map(mapPublicUser);
}

export async function listActiveUsersWithGeminiKey() {
  const { rows } = await query(
    `SELECT * FROM users WHERE is_active = TRUE AND encrypted_gemini_api_key IS NOT NULL ORDER BY id ASC`
  );
  return rows.map(mapPublicUser);
}

export async function authenticateUser(username, password) {
  const row = await getUserByUsername(username);
  if (!row || !row.is_active) return null;
  if (!verifyPassword(password, row.password_hash)) return null;
  return mapPublicUser(row);
}

export async function createUser({ username, display_name, password, role = 'user' }) {
  const cleanUsername = String(username || '').trim().toLowerCase();
  const cleanDisplay = String(display_name || cleanUsername).trim();
  const passwordHash = hashPassword(password);

  return withTransaction(async (client) => {
    const { rows } = await client.query(
      `INSERT INTO users (username, display_name, password_hash, role, is_active)
       VALUES ($1, $2, $3, $4, TRUE)
       RETURNING *`,
      [cleanUsername, cleanDisplay, passwordHash, role === 'admin' ? 'admin' : 'user']
    );
    const created = rows[0];
    await seedDefaultCategoriesForUser(created.id, client);
    return mapPublicUser(created);
  });
}

export async function adminUpdateUser(id, data) {
  const existing = await queryOne('SELECT * FROM users WHERE id = $1', [Number(id)]);
  if (!existing) return null;

  const nextDisplay = data.display_name !== undefined ? data.display_name.trim() : existing.display_name;
  const nextRole = data.role !== undefined ? (data.role === 'admin' ? 'admin' : 'user') : existing.role;
  const nextActive = data.is_active !== undefined ? Boolean(data.is_active) : existing.is_active;
  const nextHash = data.password ? hashPassword(data.password) : existing.password_hash;

  const row = await queryOne(
    `UPDATE users
     SET display_name = $1, role = $2, is_active = $3, password_hash = $4, updated_at = NOW()
     WHERE id = $5
     RETURNING *`,
    [nextDisplay, nextRole, nextActive, nextHash, Number(id)]
  );
  return mapPublicUser(row);
}

export async function deleteUser(id, actorUserId) {
  if (Number(id) === Number(actorUserId)) {
    const err = new Error('ไม่สามารถลบบัญชีของตัวเองได้');
    err.statusCode = 400;
    throw err;
  }
  const res = await query('DELETE FROM users WHERE id = $1', [Number(id)]);
  return res.rowCount > 0;
}

export async function updateUserProfile(userId, data) {
  const existing = await queryOne('SELECT * FROM users WHERE id = $1', [Number(userId)]);
  if (!existing) return null;

  const nextDisplay = data.display_name !== undefined ? data.display_name.trim() : existing.display_name;
  const nextTelegram =
    data.telegram_chat_id !== undefined
      ? data.telegram_chat_id
        ? String(data.telegram_chat_id).trim()
        : null
      : existing.telegram_chat_id;

  let nextEncKey = existing.encrypted_gemini_api_key;
  let nextPrefix = existing.gemini_key_prefix;

  if (data.clear_gemini_api_key === true) {
    nextEncKey = null;
    nextPrefix = null;
  } else if (typeof data.gemini_api_key === 'string' && data.gemini_api_key.trim().length > 0) {
    const rawKey = data.gemini_api_key.trim();
    nextEncKey = encryptSecret(rawKey);
    nextPrefix = buildKeyPrefix(rawKey);
  }

  const row = await queryOne(
    `UPDATE users
     SET display_name = $1,
         telegram_chat_id = $2,
         encrypted_gemini_api_key = $3,
         gemini_key_prefix = $4,
         updated_at = NOW()
     WHERE id = $5
     RETURNING *`,
    [nextDisplay, nextTelegram, nextEncKey, nextPrefix, Number(userId)]
  );
  return mapPublicUser(row);
}

export async function changeUserPassword(userId, currentPassword, newPassword) {
  const existing = await queryOne('SELECT * FROM users WHERE id = $1', [Number(userId)]);
  if (!existing) {
    const err = new Error('User not found.');
    err.statusCode = 404;
    throw err;
  }
  if (!verifyPassword(currentPassword, existing.password_hash)) {
    const err = new Error('รหัสผ่านเดิมไม่ถูกต้อง');
    err.statusCode = 400;
    throw err;
  }
  const nextHash = hashPassword(newPassword);
  await query('UPDATE users SET password_hash = $1, updated_at = NOW() WHERE id = $2', [
    nextHash,
    Number(userId),
  ]);
  return { ok: true };
}

/**
 * Mandatory BYOK Gemini API key resolver (no central fallback).
 */
export async function getUserGeminiApiKey(userId) {
  const row = await queryOne(
    'SELECT encrypted_gemini_api_key FROM users WHERE id = $1 AND is_active = TRUE',
    [Number(userId)]
  );
  if (!row || !row.encrypted_gemini_api_key) {
    return null;
  }
  return decryptSecret(row.encrypted_gemini_api_key);
}

export async function getUserGeminiClient(userId, injectedClient = null) {
  if (injectedClient) return injectedClient;
  const apiKey = await getUserGeminiApiKey(userId);
  if (!apiKey) {
    const err = new Error(
      'ยังไม่ได้ตั้งค่า Gemini API Key ส่วนตัว กรุณาไปที่ไอคอนตั้งค่า (มุมขวาบน) เพื่อกรอก API Key ของคุณก่อนใช้งาน AI'
    );
    err.statusCode = 400;
    throw err;
  }
  return new GoogleGenAI({ apiKey });
}

// Per-user Webhook Keys (routes incoming webhooks strictly to the owning user)
export async function listUserWebhookKeys(userId) {
  const { rows } = await query(
    `SELECT id, user_id, name, key_prefix, is_active, last_used_at, created_at
     FROM user_webhook_keys
     WHERE user_id = $1
     ORDER BY is_active DESC, id DESC`,
    [Number(userId)]
  );
  return rows;
}

export async function createUserWebhookKey(userId, { name }) {
  const rawKey = `wl_wh_${crypto.randomBytes(24).toString('base64url')}`;
  const keyHash = hashWebhookKey(rawKey);
  const keyPrefix = `${rawKey.slice(0, 12)}...${rawKey.slice(-4)}`;

  const row = await queryOne(
    `INSERT INTO user_webhook_keys (user_id, name, key_prefix, key_hash, is_active)
     VALUES ($1, $2, $3, $4, TRUE)
     RETURNING id, user_id, name, key_prefix, is_active, last_used_at, created_at`,
    [Number(userId), String(name || 'Default Webhook').trim(), keyPrefix, keyHash]
  );
  return { ...row, raw_key: rawKey };
}

export async function updateUserWebhookKey(userId, keyId, data) {
  const existing = await queryOne(
    'SELECT * FROM user_webhook_keys WHERE id = $1 AND user_id = $2',
    [Number(keyId), Number(userId)]
  );
  if (!existing) return null;

  const nextName = data.name !== undefined ? data.name.trim() : existing.name;
  const nextActive = data.is_active !== undefined ? Boolean(data.is_active) : existing.is_active;

  return queryOne(
    `UPDATE user_webhook_keys
     SET name = $1, is_active = $2
     WHERE id = $3 AND user_id = $4
     RETURNING id, user_id, name, key_prefix, is_active, last_used_at, created_at`,
    [nextName, nextActive, Number(keyId), Number(userId)]
  );
}

export async function deleteUserWebhookKey(userId, keyId) {
  const res = await query(
    'DELETE FROM user_webhook_keys WHERE id = $1 AND user_id = $2',
    [Number(keyId), Number(userId)]
  );
  return res.rowCount > 0;
}

export async function authenticateUserWebhookKey(rawKey) {
  if (!rawKey) return null;
  const keyHash = hashWebhookKey(rawKey);
  const row = await queryOne(
    `SELECT wk.id, wk.user_id, wk.name, wk.is_active, u.username, u.is_active AS user_active
     FROM user_webhook_keys wk
     JOIN users u ON u.id = wk.user_id
     WHERE wk.key_hash = $1`,
    [keyHash]
  );
  if (!row || !row.is_active || !row.user_active) return null;
  await query('UPDATE user_webhook_keys SET last_used_at = NOW() WHERE id = $1', [row.id]);
  return {
    webhookKeyId: row.id,
    userId: row.user_id,
    username: row.username,
    keyName: row.name,
  };
}

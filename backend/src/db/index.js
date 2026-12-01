import pg from 'pg';
import crypto from 'node:crypto';
import { env } from '../config/env.js';

const { Pool } = pg;

export const DEFAULT_CATEGORIES = [
  'feature',
  'bugfix',
  'infra',
  'meeting',
  'support',
  'planning',
  'admin',
];

let poolInstance = null;

function hashInitialPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(String(password), salt, 64).toString('hex');
  return `scrypt:${salt}:${hash}`;
}

export async function initDatabase(connectionString = env.databaseUrl, options = {}) {
  if (poolInstance && !options.forceNew) {
    return poolInstance;
  }

  const pool =
    options.pool ||
    new Pool({
      connectionString,
      max: Number(process.env.PG_POOL_MAX || 10),
      idleTimeoutMillis: 30000,
      connectionTimeoutMillis: 10000,
    });

  poolInstance = pool;

  await pool.query(`
    CREATE TABLE IF NOT EXISTS users (
      id SERIAL PRIMARY KEY,
      username VARCHAR(80) NOT NULL UNIQUE,
      display_name VARCHAR(120) NOT NULL,
      password_hash TEXT NOT NULL,
      role VARCHAR(20) NOT NULL DEFAULT 'user' CHECK (role IN ('admin', 'user')),
      is_active BOOLEAN NOT NULL DEFAULT TRUE,
      encrypted_gemini_api_key TEXT,
      gemini_key_prefix VARCHAR(32),
      telegram_chat_id VARCHAR(64),
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS user_webhook_keys (
      id SERIAL PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      name VARCHAR(100) NOT NULL,
      key_prefix VARCHAR(32) NOT NULL,
      key_hash VARCHAR(64) NOT NULL UNIQUE,
      is_active BOOLEAN NOT NULL DEFAULT TRUE,
      last_used_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS idx_user_webhook_keys_user ON user_webhook_keys(user_id);

    CREATE TABLE IF NOT EXISTS projects (
      id SERIAL PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      name VARCHAR(100) NOT NULL,
      slug VARCHAR(100) NOT NULL,
      description TEXT,
      color VARCHAR(16) NOT NULL DEFAULT '#3B82F6',
      is_active BOOLEAN NOT NULL DEFAULT TRUE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      UNIQUE (user_id, slug)
    );
    CREATE INDEX IF NOT EXISTS idx_projects_user ON projects(user_id);

    CREATE TABLE IF NOT EXISTS categories (
      id SERIAL PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      name VARCHAR(100) NOT NULL,
      is_default BOOLEAN NOT NULL DEFAULT FALSE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE UNIQUE INDEX IF NOT EXISTS idx_categories_user_name_ci ON categories(user_id, LOWER(name));

    CREATE TABLE IF NOT EXISTS git_repositories (
      id SERIAL PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE RESTRICT,
      name VARCHAR(100) NOT NULL,
      repo_url TEXT NOT NULL,
      branch VARCHAR(100) NOT NULL DEFAULT 'main',
      auth_type VARCHAR(20) NOT NULL DEFAULT 'none' CHECK (auth_type IN ('none', 'token', 'ssh')),
      encrypted_token TEXT,
      author_emails TEXT NOT NULL,
      local_cache_path TEXT,
      last_synced_hash VARCHAR(64),
      last_synced_at TIMESTAMPTZ,
      is_active BOOLEAN NOT NULL DEFAULT TRUE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS idx_git_repositories_user ON git_repositories(user_id);

    CREATE TABLE IF NOT EXISTS work_items (
      id SERIAL PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      project_id INTEGER REFERENCES projects(id) ON DELETE SET NULL,
      work_date VARCHAR(10) NOT NULL,
      started_date VARCHAR(10),
      work_time VARCHAR(8),
      source_type VARCHAR(20) NOT NULL CHECK (source_type IN ('git', 'manual')),
      source_ref VARCHAR(255) NOT NULL,
      category_id INTEGER NOT NULL REFERENCES categories(id) ON DELETE RESTRICT,
      title VARCHAR(255) NOT NULL,
      summary TEXT,
      technical_detail TEXT,
      status VARCHAR(20) NOT NULL DEFAULT 'done' CHECK (status IN ('done', 'in_progress', 'blocker')),
      is_pinned BOOLEAN NOT NULL DEFAULT FALSE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      UNIQUE (user_id, source_ref)
    );
    CREATE INDEX IF NOT EXISTS idx_work_items_user_date ON work_items(user_id, work_date DESC, work_time DESC, id DESC);
    CREATE INDEX IF NOT EXISTS idx_work_items_user_started ON work_items(user_id, started_date);
    CREATE INDEX IF NOT EXISTS idx_work_items_user_project ON work_items(user_id, project_id);
    CREATE INDEX IF NOT EXISTS idx_work_items_user_category ON work_items(user_id, category_id);

    CREATE TABLE IF NOT EXISTS sync_logs (
      id SERIAL PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      repository_id INTEGER NOT NULL REFERENCES git_repositories(id) ON DELETE CASCADE,
      status VARCHAR(20) NOT NULL CHECK (status IN ('success', 'failed')),
      commits_fetched INTEGER NOT NULL DEFAULT 0,
      error_message TEXT,
      started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      finished_at TIMESTAMPTZ
    );
    CREATE INDEX IF NOT EXISTS idx_sync_logs_user_started ON sync_logs(user_id, started_at DESC);

    CREATE TABLE IF NOT EXISTS ai_chat_messages (
      id SERIAL PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      role VARCHAR(20) NOT NULL CHECK (role IN ('user', 'assistant')),
      message TEXT NOT NULL,
      metadata_json TEXT,
      is_error BOOLEAN NOT NULL DEFAULT FALSE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS idx_ai_chat_messages_user_id ON ai_chat_messages(user_id, id DESC);

    CREATE TABLE IF NOT EXISTS weekly_digests (
      id SERIAL PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      digest_date VARCHAR(10) NOT NULL,
      start_date VARCHAR(10) NOT NULL,
      end_date VARCHAR(10) NOT NULL,
      summary_text TEXT NOT NULL,
      item_count INTEGER NOT NULL DEFAULT 0,
      model_used VARCHAR(100),
      telegram_sent BOOLEAN NOT NULL DEFAULT FALSE,
      telegram_error TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS idx_weekly_digests_user ON weekly_digests(user_id, id DESC);

    CREATE TABLE IF NOT EXISTS fcm_tokens (
      id SERIAL PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      token TEXT NOT NULL,
      device_label VARCHAR(120),
      user_agent TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      UNIQUE (user_id, token)
    );
    CREATE INDEX IF NOT EXISTS idx_fcm_tokens_user ON fcm_tokens(user_id);

    CREATE TABLE IF NOT EXISTS app_notifications (
      id SERIAL PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      type VARCHAR(80) NOT NULL DEFAULT 'weekly_digest',
      title VARCHAR(200) NOT NULL,
      body_preview TEXT NOT NULL,
      full_content TEXT NOT NULL,
      ref_type VARCHAR(80),
      ref_id INTEGER,
      is_read BOOLEAN NOT NULL DEFAULT FALSE,
      read_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS idx_app_notifications_user_created ON app_notifications(user_id, id DESC);

    CREATE TABLE IF NOT EXISTS commit_risk_reviews (
      id SERIAL PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      work_item_id INTEGER NOT NULL UNIQUE REFERENCES work_items(id) ON DELETE CASCADE,
      repository_id INTEGER,
      commit_hash VARCHAR(64) NOT NULL,
      risk_level VARCHAR(20) NOT NULL CHECK (risk_level IN ('LOW', 'MEDIUM', 'HIGH', 'CRITICAL')),
      summary TEXT NOT NULL,
      findings_json TEXT NOT NULL,
      checklist_json TEXT NOT NULL,
      checked_checklist_json TEXT NOT NULL DEFAULT '[]',
      diff_stats_json TEXT NOT NULL,
      model_used VARCHAR(100),
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS idx_commit_risk_reviews_user ON commit_risk_reviews(user_id, risk_level);

    CREATE TABLE IF NOT EXISTS ai_usage_logs (
      id SERIAL PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      feature VARCHAR(64) NOT NULL,
      step VARCHAR(100),
      model VARCHAR(100) NOT NULL,
      status VARCHAR(20) NOT NULL DEFAULT 'success' CHECK (status IN ('success', 'error', 'timeout')),
      duration_ms INTEGER NOT NULL DEFAULT 0,
      prompt_tokens INTEGER NOT NULL DEFAULT 0,
      output_tokens INTEGER NOT NULL DEFAULT 0,
      thoughts_tokens INTEGER NOT NULL DEFAULT 0,
      cached_tokens INTEGER NOT NULL DEFAULT 0,
      total_tokens INTEGER NOT NULL DEFAULT 0,
      estimated_cost_usd DOUBLE PRECISION NOT NULL DEFAULT 0,
      ref_type VARCHAR(64),
      ref_id INTEGER,
      error_message TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS idx_ai_usage_logs_user_created ON ai_usage_logs(user_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_ai_usage_logs_user_feature ON ai_usage_logs(user_id, feature);
    CREATE INDEX IF NOT EXISTS idx_ai_usage_logs_ref ON ai_usage_logs(user_id, ref_type, ref_id);

    CREATE TABLE IF NOT EXISTS ai_gateway_keys (
      id SERIAL PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      name VARCHAR(100) NOT NULL,
      description TEXT,
      key_prefix VARCHAR(32) NOT NULL,
      key_hash VARCHAR(64) NOT NULL UNIQUE,
      is_active BOOLEAN NOT NULL DEFAULT TRUE,
      monthly_budget_usd DOUBLE PRECISION,
      last_used_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS idx_ai_gateway_keys_user ON ai_gateway_keys(user_id);

    CREATE TABLE IF NOT EXISTS daily_log_notes (
      id SERIAL PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      log_date VARCHAR(10) NOT NULL,
      message TEXT NOT NULL,
      created_by VARCHAR(100),
      status VARCHAR(40) NOT NULL DEFAULT 'resolved',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS idx_daily_log_notes_user_date ON daily_log_notes(user_id, log_date);
  `);

  // Bootstrap initial admin user if users table is empty
  const { rows: countRows } = await pool.query('SELECT COUNT(*)::int AS cnt FROM users');
  if ((countRows[0]?.cnt || 0) === 0) {
    const adminUsername = String(env.authUsername || 'admin').trim().toLowerCase();
    const adminPasswordHash = hashInitialPassword(env.authPassword || 'admin1234');
    const { rows: inserted } = await pool.query(
      `INSERT INTO users (username, display_name, password_hash, role, is_active)
       VALUES ($1, $2, $3, 'admin', TRUE)
       RETURNING id`,
      [adminUsername, 'Administrator', adminPasswordHash]
    );
    const adminId = inserted[0].id;
    await seedDefaultCategoriesForUser(adminId, pool);
  }

  return pool;
}

export async function seedDefaultCategoriesForUser(userId, client = null) {
  const executor = client || getPool();
  for (const name of DEFAULT_CATEGORIES) {
    await executor.query(
      `INSERT INTO categories (user_id, name, is_default)
       VALUES ($1, $2, TRUE)
       ON CONFLICT (user_id, LOWER(name)) DO NOTHING`,
      [Number(userId), name]
    );
  }
}

export function getPool() {
  if (!poolInstance) {
    throw new Error('Database has not been initialized. Call await initDatabase() first.');
  }
  return poolInstance;
}

export async function query(text, params = []) {
  return getPool().query(text, params);
}

export async function queryOne(text, params = []) {
  const res = await getPool().query(text, params);
  return res.rows[0] || null;
}

export async function withTransaction(fn) {
  const client = await getPool().connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

export async function closeDatabase() {
  if (poolInstance) {
    const p = poolInstance;
    poolInstance = null;
    await p.end();
  }
}

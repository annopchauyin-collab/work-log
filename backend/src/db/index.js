import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';

const DEFAULT_CATEGORIES = [
  'feature',
  'bugfix',
  'infra',
  'meeting',
  'support',
  'planning',
  'admin',
];

let dbInstance = null;

export function initDatabase(dbPath) {
  const dir = path.dirname(dbPath);
  if (dbPath !== ':memory:' && !fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }

  const db = new Database(dbPath);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.pragma('busy_timeout = 5000');

  db.exec(`
    CREATE TABLE IF NOT EXISTS projects (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      slug TEXT NOT NULL UNIQUE,
      description TEXT,
      color TEXT NOT NULL DEFAULT '#3B82F6',
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS categories (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL UNIQUE COLLATE NOCASE,
      is_default INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS git_repositories (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      project_id INTEGER NOT NULL,
      name TEXT NOT NULL,
      repo_url TEXT NOT NULL,
      branch TEXT NOT NULL DEFAULT 'main',
      auth_type TEXT NOT NULL DEFAULT 'none' CHECK (auth_type IN ('none', 'token', 'ssh')),
      auth_username TEXT,
      encrypted_token TEXT,
      author_emails TEXT NOT NULL,
      local_cache_path TEXT,
      last_synced_hash TEXT,
      last_synced_at TEXT,
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE RESTRICT
    );

    CREATE TABLE IF NOT EXISTS work_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      project_id INTEGER,
      work_date TEXT NOT NULL,
      started_date TEXT,
      work_time TEXT,
      source_type TEXT NOT NULL CHECK (source_type IN ('git', 'manual')),
      source_ref TEXT NOT NULL UNIQUE,
      category_id INTEGER NOT NULL,
      title TEXT NOT NULL,
      summary TEXT,
      technical_detail TEXT,
      status TEXT NOT NULL DEFAULT 'done' CHECK (status IN ('done', 'in_progress', 'blocker')),
      is_pinned INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE SET NULL,
      FOREIGN KEY (category_id) REFERENCES categories(id) ON DELETE RESTRICT
    );

    CREATE INDEX IF NOT EXISTS idx_work_items_work_date ON work_items(work_date);
    CREATE INDEX IF NOT EXISTS idx_work_items_category_id ON work_items(category_id);
    CREATE INDEX IF NOT EXISTS idx_work_items_project_id ON work_items(project_id);
    CREATE INDEX IF NOT EXISTS idx_work_items_pinned_date ON work_items(is_pinned DESC, work_date DESC);

    CREATE TABLE IF NOT EXISTS sync_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      repository_id INTEGER NOT NULL,
      status TEXT NOT NULL CHECK (status IN ('success', 'failed')),
      commits_fetched INTEGER NOT NULL DEFAULT 0,
      error_message TEXT,
      started_at TEXT NOT NULL,
      finished_at TEXT,
      FOREIGN KEY (repository_id) REFERENCES git_repositories(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_sync_logs_repo_started ON sync_logs(repository_id, started_at DESC);

    CREATE TABLE IF NOT EXISTS ai_chat_messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      role TEXT NOT NULL CHECK (role IN ('user', 'assistant')),
      message TEXT NOT NULL,
      metadata_json TEXT,
      is_error INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS weekly_digests (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      digest_date TEXT NOT NULL,
      start_date TEXT NOT NULL,
      end_date TEXT NOT NULL,
      summary_text TEXT NOT NULL,
      item_count INTEGER NOT NULL DEFAULT 0,
      model_used TEXT,
      telegram_sent INTEGER NOT NULL DEFAULT 0,
      telegram_error TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS weekly_polished_reports (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      week_start TEXT NOT NULL,
      week_end TEXT NOT NULL,
      project_id INTEGER NOT NULL DEFAULT 0,
      include_sunday INTEGER NOT NULL DEFAULT 0,
      source_hash TEXT NOT NULL,
      selected_ids_json TEXT NOT NULL,
      headline TEXT NOT NULL DEFAULT '',
      days_json TEXT NOT NULL,
      overall_note TEXT NOT NULL DEFAULT '',
      model_used TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE(week_start, project_id, include_sunday)
    );

    CREATE TABLE IF NOT EXISTS fcm_tokens (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      token TEXT NOT NULL UNIQUE,
      device_label TEXT,
      user_agent TEXT,
      created_at TEXT NOT NULL,
      last_seen_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS app_notifications (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      type TEXT NOT NULL DEFAULT 'weekly_digest',
      title TEXT NOT NULL,
      body_preview TEXT NOT NULL,
      full_content TEXT NOT NULL,
      ref_type TEXT,
      ref_id INTEGER,
      is_read INTEGER NOT NULL DEFAULT 0,
      read_at TEXT,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_app_notifications_created ON app_notifications(id DESC);

    CREATE TABLE IF NOT EXISTS commit_risk_reviews (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      work_item_id INTEGER NOT NULL UNIQUE,
      repository_id INTEGER,
      commit_hash TEXT NOT NULL,
      risk_level TEXT NOT NULL CHECK (risk_level IN ('LOW', 'MEDIUM', 'HIGH', 'CRITICAL')),
      summary TEXT NOT NULL,
      findings_json TEXT NOT NULL,
      checklist_json TEXT NOT NULL,
      checked_checklist_json TEXT NOT NULL DEFAULT '[]',
      diff_stats_json TEXT NOT NULL,
      model_used TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (work_item_id) REFERENCES work_items(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_commit_risk_reviews_level ON commit_risk_reviews(risk_level);

    CREATE TABLE IF NOT EXISTS ai_usage_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      feature TEXT NOT NULL,
      step TEXT,
      model TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'success' CHECK (status IN ('success', 'error', 'timeout')),
      duration_ms INTEGER NOT NULL DEFAULT 0,
      prompt_tokens INTEGER NOT NULL DEFAULT 0,
      output_tokens INTEGER NOT NULL DEFAULT 0,
      thoughts_tokens INTEGER NOT NULL DEFAULT 0,
      cached_tokens INTEGER NOT NULL DEFAULT 0,
      total_tokens INTEGER NOT NULL DEFAULT 0,
      estimated_cost_usd REAL NOT NULL DEFAULT 0,
      ref_type TEXT,
      ref_id INTEGER,
      error_message TEXT,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_ai_usage_logs_created ON ai_usage_logs(created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_ai_usage_logs_feature ON ai_usage_logs(feature);
    CREATE INDEX IF NOT EXISTS idx_ai_usage_logs_ref ON ai_usage_logs(ref_type, ref_id);

    CREATE TABLE IF NOT EXISTS ai_gateway_keys (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      description TEXT,
      key_prefix TEXT NOT NULL,
      key_hash TEXT NOT NULL UNIQUE,
      is_active INTEGER NOT NULL DEFAULT 1,
      monthly_budget_usd REAL,
      last_used_at TEXT,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_ai_gateway_keys_hash ON ai_gateway_keys(key_hash);

    CREATE TABLE IF NOT EXISTS daily_log_notes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      log_date TEXT NOT NULL,
      message TEXT NOT NULL,
      created_by TEXT,
      status TEXT NOT NULL DEFAULT 'resolved',
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_daily_log_notes_date ON daily_log_notes(log_date);
  `);

  const workItemCols = db.prepare('PRAGMA table_info(work_items)').all();
  if (!workItemCols.some((c) => c.name === 'work_time')) {
    db.exec('ALTER TABLE work_items ADD COLUMN work_time TEXT;');
  }
  if (!workItemCols.some((c) => c.name === 'started_date')) {
    db.exec('ALTER TABLE work_items ADD COLUMN started_date TEXT;');
  }
  db.exec('CREATE INDEX IF NOT EXISTS idx_work_items_started_date ON work_items(started_date);');
  db.exec('CREATE INDEX IF NOT EXISTS idx_work_items_date_time ON work_items(work_date DESC, work_time DESC, id DESC);');

  const repoCols = db.prepare('PRAGMA table_info(git_repositories)').all();
  if (repoCols.length > 0 && !repoCols.some((c) => c.name === 'auth_username')) {
    db.exec('ALTER TABLE git_repositories ADD COLUMN auth_username TEXT;');
  }

  const reviewCols = db.prepare('PRAGMA table_info(commit_risk_reviews)').all();
  if (reviewCols.length > 0 && !reviewCols.some((c) => c.name === 'checked_checklist_json')) {
    db.exec("ALTER TABLE commit_risk_reviews ADD COLUMN checked_checklist_json TEXT NOT NULL DEFAULT '[]';");
  }

  const insertCat = db.prepare(
    'INSERT OR IGNORE INTO categories (name, is_default) VALUES (?, 1)'
  );
  const seedTx = db.transaction((names) => {
    for (const name of names) {
      insertCat.run(name);
    }
  });
  seedTx(DEFAULT_CATEGORIES);

  dbInstance = db;
  return db;
}

export function getDb() {
  if (!dbInstance) {
    throw new Error('Database has not been initialized. Call initDatabase() first.');
  }
  return dbInstance;
}

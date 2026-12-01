import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import { env, validateEnv } from '../config/env.js';
import { closeDatabase, initDatabase, withTransaction } from '../db/index.js';
import { getPrimaryAdminUser, getUserByUsername } from '../services/userService.js';

function tableExists(sqlite, name) {
  const row = sqlite
    .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name=?")
    .get(name);
  return Boolean(row);
}

function safeTimestamp(val) {
  if (!val) return new Date().toISOString();
  const d = new Date(val);
  return Number.isNaN(d.getTime()) ? new Date().toISOString() : d.toISOString();
}

/**
 * One-time migration script: SQLite (worklog.db) -> PostgreSQL v2 (Admin account)
 * Usage:
 *   node src/scripts/migrateFromSqlite.js /path/to/worklog.db [--username admin]
 */
async function main() {
  const args = process.argv.slice(2);
  const sqlitePath = args.find((a) => !a.startsWith('-')) || process.env.SQLITE_SOURCE_PATH || '/app/data/worklog.db';
  const usernameIdx = args.indexOf('--username');
  const targetUsername = usernameIdx !== -1 ? args[usernameIdx + 1] : null;

  if (!fs.existsSync(sqlitePath)) {
    console.error(`❌ ไม่พบไฟล์ SQLite ที่: ${sqlitePath}`);
    process.exit(1);
  }

  validateEnv();
  await initDatabase(env.databaseUrl);

  const targetUser = targetUsername
    ? await getUserByUsername(targetUsername)
    : await getPrimaryAdminUser();
  if (!targetUser) {
    console.error('❌ ไม่พบบัญชีผู้ใช้ปลายทางใน PostgreSQL');
    process.exit(1);
  }

  const uid = targetUser.id;
  console.log(`🚀 เริ่มย้ายข้อมูลจาก SQLite (${sqlitePath}) ไปยัง PostgreSQL (user=@${targetUser.username}, id=${uid})...`);

  const sqlite = new Database(sqlitePath, { readonly: true });

  try {
    await withTransaction(async (client) => {
      // 1. Projects
      const projectMap = new Map();
      if (tableExists(sqlite, 'projects')) {
        const rows = sqlite.prepare('SELECT * FROM projects ORDER BY id ASC').all();
        for (const r of rows) {
          const res = await client.query(
            `INSERT INTO projects (user_id, name, slug, description, color, is_active, created_at)
             VALUES ($1, $2, $3, $4, $5, $6, $7)
             ON CONFLICT (user_id, slug) DO UPDATE SET name = EXCLUDED.name, color = EXCLUDED.color
             RETURNING id`,
            [uid, r.name, r.slug, r.description, r.color || '#3B82F6', Boolean(r.is_active), safeTimestamp(r.created_at)]
          );
          projectMap.set(r.id, res.rows[0].id);
        }
        console.log(`  ✓ projects: ${rows.length} รายการ`);
      }

      // 2. Categories
      const categoryMap = new Map();
      if (tableExists(sqlite, 'categories')) {
        const rows = sqlite.prepare('SELECT * FROM categories ORDER BY id ASC').all();
        for (const r of rows) {
          const existing = await client.query(
            'SELECT id FROM categories WHERE user_id = $1 AND LOWER(name) = LOWER($2)',
            [uid, r.name]
          );
          if (existing.rows[0]) {
            categoryMap.set(r.id, existing.rows[0].id);
          } else {
            const res = await client.query(
              `INSERT INTO categories (user_id, name, is_default, created_at)
               VALUES ($1, $2, $3, $4)
               RETURNING id`,
              [uid, r.name, Boolean(r.is_default), safeTimestamp(r.created_at)]
            );
            categoryMap.set(r.id, res.rows[0].id);
          }
        }
        console.log(`  ✓ categories: ${rows.length} รายการ`);
      }

      // 3. Git Repositories
      const repoMap = new Map();
      if (tableExists(sqlite, 'git_repositories')) {
        const rows = sqlite.prepare('SELECT * FROM git_repositories ORDER BY id ASC').all();
        for (const r of rows) {
          const newProjectId = projectMap.get(r.project_id);
          if (!newProjectId) continue;
          const res = await client.query(
            `INSERT INTO git_repositories
               (user_id, project_id, name, repo_url, branch, auth_type, encrypted_token, author_emails, last_synced_hash, last_synced_at, is_active, created_at)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
             RETURNING id`,
            [
              uid,
              newProjectId,
              r.name,
              r.repo_url,
              r.branch || 'main',
              r.auth_type || 'none',
              r.encrypted_token || null,
              r.author_emails || '',
              r.last_synced_hash || null,
              r.last_synced_at ? safeTimestamp(r.last_synced_at) : null,
              Boolean(r.is_active),
              safeTimestamp(r.created_at),
            ]
          );
          const newRepoId = res.rows[0].id;
          repoMap.set(r.id, newRepoId);
          const newCachePath = path.join(env.gitCacheDir, `u-${uid}`, `repo-${newRepoId}.git`);
          await client.query('UPDATE git_repositories SET local_cache_path = $1 WHERE id = $2', [
            newCachePath,
            newRepoId,
          ]);
        }
        console.log(`  ✓ git_repositories: ${rows.length} รายการ (Git cache จะถูกสร้างใหม่ใน u-${uid}/ เมื่อกด Sync)`);
      }

      // 4. Work Items (remap git:{oldRepoId}:{hash} -> git:{newRepoId}:{hash})
      const workItemMap = new Map();
      if (tableExists(sqlite, 'work_items')) {
        const rows = sqlite.prepare('SELECT * FROM work_items ORDER BY id ASC').all();
        let migrated = 0;
        for (const r of rows) {
          const newCatId = categoryMap.get(r.category_id);
          if (!newCatId) continue;
          const newProjectId = r.project_id ? projectMap.get(r.project_id) || null : null;
          let sourceRef = r.source_ref;
          const gitMatch = String(sourceRef || '').match(/^git:(\d+):(.+)$/);
          if (gitMatch) {
            const mappedRepoId = repoMap.get(Number(gitMatch[1]));
            if (mappedRepoId) sourceRef = `git:${mappedRepoId}:${gitMatch[2]}`;
          }

          const res = await client.query(
            `INSERT INTO work_items
               (user_id, project_id, work_date, started_date, work_time, source_type, source_ref, category_id, title, summary, technical_detail, status, is_pinned, created_at, updated_at)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)
             ON CONFLICT (user_id, source_ref) DO NOTHING
             RETURNING id`,
            [
              uid,
              newProjectId,
              r.work_date,
              r.started_date || null,
              r.work_time || null,
              r.source_type,
              sourceRef,
              newCatId,
              r.title,
              r.summary || null,
              r.technical_detail || null,
              r.status || 'done',
              Boolean(r.is_pinned),
              safeTimestamp(r.created_at),
              safeTimestamp(r.updated_at),
            ]
          );
          if (res.rows[0]) {
            workItemMap.set(r.id, res.rows[0].id);
            migrated += 1;
          }
        }
        console.log(`  ✓ work_items: ${migrated}/${rows.length} รายการ`);
      }

      // 5. Commit Risk Reviews
      if (tableExists(sqlite, 'commit_risk_reviews')) {
        const rows = sqlite.prepare('SELECT * FROM commit_risk_reviews ORDER BY id ASC').all();
        let migrated = 0;
        for (const r of rows) {
          const newItemId = workItemMap.get(r.work_item_id);
          if (!newItemId) continue;
          const newRepoId = r.repository_id ? repoMap.get(r.repository_id) || null : null;
          await client.query(
            `INSERT INTO commit_risk_reviews
               (user_id, work_item_id, repository_id, commit_hash, risk_level, summary, findings_json, checklist_json, checked_checklist_json, diff_stats_json, model_used, created_at, updated_at)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
             ON CONFLICT (work_item_id) DO NOTHING`,
            [
              uid,
              newItemId,
              newRepoId,
              r.commit_hash,
              r.risk_level,
              r.summary,
              r.findings_json || '[]',
              r.checklist_json || '[]',
              r.checked_checklist_json || '[]',
              r.diff_stats_json || '{}',
              r.model_used || null,
              safeTimestamp(r.created_at),
              safeTimestamp(r.updated_at),
            ]
          );
          migrated += 1;
        }
        console.log(`  ✓ commit_risk_reviews: ${migrated} รายการ`);
      }

      // 6. Sync Logs
      if (tableExists(sqlite, 'sync_logs')) {
        const rows = sqlite.prepare('SELECT * FROM sync_logs ORDER BY id ASC').all();
        let migrated = 0;
        for (const r of rows) {
          const newRepoId = repoMap.get(r.repository_id);
          if (!newRepoId) continue;
          await client.query(
            `INSERT INTO sync_logs (user_id, repository_id, status, commits_fetched, error_message, started_at, finished_at)
             VALUES ($1, $2, $3, $4, $5, $6, $7)`,
            [
              uid,
              newRepoId,
              r.status,
              r.commits_fetched || 0,
              r.error_message || null,
              safeTimestamp(r.started_at),
              r.finished_at ? safeTimestamp(r.finished_at) : null,
            ]
          );
          migrated += 1;
        }
        console.log(`  ✓ sync_logs: ${migrated} รายการ`);
      }

      // 7. AI Chat Messages
      if (tableExists(sqlite, 'ai_chat_messages')) {
        const rows = sqlite.prepare('SELECT * FROM ai_chat_messages ORDER BY id ASC').all();
        for (const r of rows) {
          await client.query(
            `INSERT INTO ai_chat_messages (user_id, role, message, metadata_json, is_error, created_at)
             VALUES ($1, $2, $3, $4, $5, $6)`,
            [uid, r.role, r.message, r.metadata_json || null, Boolean(r.is_error), safeTimestamp(r.created_at)]
          );
        }
        console.log(`  ✓ ai_chat_messages: ${rows.length} รายการ`);
      }

      // 8. Weekly Digests
      if (tableExists(sqlite, 'weekly_digests')) {
        const rows = sqlite.prepare('SELECT * FROM weekly_digests ORDER BY id ASC').all();
        for (const r of rows) {
          await client.query(
            `INSERT INTO weekly_digests (user_id, digest_date, start_date, end_date, summary_text, item_count, model_used, telegram_sent, telegram_error, created_at)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
            [
              uid,
              r.digest_date,
              r.start_date,
              r.end_date,
              r.summary_text,
              r.item_count || 0,
              r.model_used || null,
              Boolean(r.telegram_sent),
              r.telegram_error || null,
              safeTimestamp(r.created_at),
            ]
          );
        }
        console.log(`  ✓ weekly_digests: ${rows.length} รายการ`);
      }

      // 9. App Notifications & FCM Tokens
      if (tableExists(sqlite, 'app_notifications')) {
        const rows = sqlite.prepare('SELECT * FROM app_notifications ORDER BY id ASC').all();
        for (const r of rows) {
          await client.query(
            `INSERT INTO app_notifications (user_id, type, title, body_preview, full_content, ref_type, ref_id, is_read, read_at, created_at)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
            [
              uid,
              r.type || 'weekly_digest',
              r.title,
              r.body_preview,
              r.full_content,
              r.ref_type || null,
              r.ref_id || null,
              Boolean(r.is_read),
              r.read_at ? safeTimestamp(r.read_at) : null,
              safeTimestamp(r.created_at),
            ]
          );
        }
        console.log(`  ✓ app_notifications: ${rows.length} รายการ`);
      }

      if (tableExists(sqlite, 'fcm_tokens')) {
        const rows = sqlite.prepare('SELECT * FROM fcm_tokens ORDER BY id ASC').all();
        for (const r of rows) {
          await client.query(
            `INSERT INTO fcm_tokens (user_id, token, device_label, user_agent, created_at, last_seen_at)
             VALUES ($1, $2, $3, $4, $5, $6)
             ON CONFLICT (user_id, token) DO NOTHING`,
            [uid, r.token, r.device_label || null, r.user_agent || null, safeTimestamp(r.created_at), safeTimestamp(r.last_seen_at)]
          );
        }
        console.log(`  ✓ fcm_tokens: ${rows.length} รายการ`);
      }

      // 10. AI Gateway Keys
      const gwKeyMap = new Map();
      if (tableExists(sqlite, 'ai_gateway_keys')) {
        const rows = sqlite.prepare('SELECT * FROM ai_gateway_keys ORDER BY id ASC').all();
        for (const r of rows) {
          const res = await client.query(
            `INSERT INTO ai_gateway_keys (user_id, name, description, key_prefix, key_hash, is_active, monthly_budget_usd, last_used_at, created_at)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
             ON CONFLICT (key_hash) DO NOTHING
             RETURNING id`,
            [
              uid,
              r.name,
              r.description || null,
              r.key_prefix,
              r.key_hash,
              Boolean(r.is_active),
              r.monthly_budget_usd ?? null,
              r.last_used_at ? safeTimestamp(r.last_used_at) : null,
              safeTimestamp(r.created_at),
            ]
          );
          if (res.rows[0]) gwKeyMap.set(r.id, res.rows[0].id);
        }
        console.log(`  ✓ ai_gateway_keys: ${rows.length} รายการ`);
      }

      // 11. AI Usage Logs
      if (tableExists(sqlite, 'ai_usage_logs')) {
        const rows = sqlite.prepare('SELECT * FROM ai_usage_logs ORDER BY id ASC').all();
        for (const r of rows) {
          let mappedRefId = r.ref_id || null;
          if (r.ref_type === 'work_item' && r.ref_id) mappedRefId = workItemMap.get(r.ref_id) || null;
          if (r.ref_type === 'gateway_key' && r.ref_id) mappedRefId = gwKeyMap.get(r.ref_id) || null;
          await client.query(
            `INSERT INTO ai_usage_logs
               (user_id, feature, step, model, status, duration_ms, prompt_tokens, output_tokens, thoughts_tokens, cached_tokens, total_tokens, estimated_cost_usd, ref_type, ref_id, error_message, created_at)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16)`,
            [
              uid,
              r.feature,
              r.step || null,
              r.model,
              r.status || 'success',
              r.duration_ms || 0,
              r.prompt_tokens || 0,
              r.output_tokens || 0,
              r.thoughts_tokens || 0,
              r.cached_tokens || 0,
              r.total_tokens || 0,
              r.estimated_cost_usd || 0,
              r.ref_type || null,
              mappedRefId,
              r.error_message || null,
              safeTimestamp(r.created_at),
            ]
          );
        }
        console.log(`  ✓ ai_usage_logs: ${rows.length} รายการ`);
      }

      // 12. Daily Log Notes
      if (tableExists(sqlite, 'daily_log_notes')) {
        const rows = sqlite.prepare('SELECT * FROM daily_log_notes ORDER BY id ASC').all();
        for (const r of rows) {
          await client.query(
            `INSERT INTO daily_log_notes (user_id, log_date, message, created_by, status, created_at)
             VALUES ($1, $2, $3, $4, $5, $6)`,
            [uid, r.log_date, r.message, r.created_by || null, r.status || 'resolved', safeTimestamp(r.created_at)]
          );
        }
        console.log(`  ✓ daily_log_notes: ${rows.length} รายการ`);
      }
    });

    console.log('\n✅ ย้ายข้อมูลจาก SQLite ไปยัง PostgreSQL v2 สำเร็จครบทุกตาราง!');
  } finally {
    sqlite.close();
    await closeDatabase();
  }
}

main().catch((err) => {
  console.error('❌ Migration failed:', err);
  process.exit(1);
});

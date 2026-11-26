import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { promisify } from 'node:util';
import { getDb } from '../db/index.js';
import { env } from '../config/env.js';
import { decryptSecret } from '../utils/crypto.js';
import { sanitizeErrorMessage, sanitizeText } from '../utils/sanitize.js';
import { getCategoryByName, findOrCreateCategory } from './categoryService.js';
import { getRepositoryById, listRepositories } from './repoService.js';

const execFileAsync = promisify(execFile);

function runGit(args, { envExtra = {}, timeoutMs = 120000 } = {}) {
  return execFileAsync('git', args, {
    timeout: timeoutMs,
    maxBuffer: 15 * 1024 * 1024,
    env: {
      ...process.env,
      GIT_TERMINAL_PROMPT: '0',
      ...envExtra,
    },
  });
}

async function withGitAuth(repo, fn) {
  let token = null;
  let askPassPath = null;
  try {
    const envExtra = {};
    if (repo.auth_type === 'token' && repo.encrypted_token) {
      token = decryptSecret(repo.encrypted_token);
      const tmpName = `worklog-askpass-${crypto.randomBytes(8).toString('hex')}.sh`;
      askPassPath = path.join(os.tmpdir(), tmpName);
      // GIT_ASKPASS script reads token from env var so it is never written directly into the script or CLI args
      const script = [
        '#!/bin/sh',
        'case "$1" in',
        '  *Username*|*username*) echo "oauth2" ;;',
        '  *) printf "%s\\n" "$WORKLOG_GIT_TOKEN" ;;',
        'esac',
        '',
      ].join('\n');
      fs.writeFileSync(askPassPath, script, { mode: 0o700 });
      envExtra.GIT_ASKPASS = askPassPath;
      envExtra.WORKLOG_GIT_TOKEN = token;
    }
    return await fn(envExtra, token ? [token] : []);
  } finally {
    if (askPassPath && fs.existsSync(askPassPath)) {
      try {
        fs.unlinkSync(askPassPath);
      } catch {
        // Ignore cleanup failure
      }
    }
  }
}

export async function testRepositoryConnection(repoOrId) {
  const repo =
    typeof repoOrId === 'object'
      ? repoOrId
      : getRepositoryById(repoOrId, { includeSecret: true });
  if (!repo) {
    const err = new Error('Repository not found.');
    err.statusCode = 404;
    throw err;
  }

  return withGitAuth(repo, async (envExtra, secrets) => {
    try {
      const { stdout } = await runGit(
        ['ls-remote', '--heads', repo.repo_url, repo.branch],
        { envExtra, timeoutMs: 30000 }
      );
      const trimmed = stdout.trim();
      if (!trimmed) {
        return {
          ok: false,
          message: `Connected to remote, but branch "${repo.branch}" was not found.`,
        };
      }
      const [hash] = trimmed.split(/\s+/);
      return {
        ok: true,
        branch: repo.branch,
        head_hash: hash,
        message: `Connected successfully to branch "${repo.branch}".`,
      };
    } catch (err) {
      return {
        ok: false,
        message: sanitizeErrorMessage(err, secrets),
      };
    }
  });
}

function classifyCommitCategory(subject) {
  const s = String(subject || '').trim().toLowerCase();
  if (/^(fix|bugfix|hotfix)(\(.+\))?:/.test(s) || /\b(fix|bug|hotfix)\b/.test(s)) {
    return 'bugfix';
  }
  if (/^(ci|cd|build|chore|ops|infra|docker|deploy)(\(.+\))?:/.test(s)) {
    return 'infra';
  }
  if (/^(docs|doc)(\(.+\))?:/.test(s)) {
    return 'admin';
  }
  return 'feature';
}

function parseGitLogOutput(raw) {
  if (!raw || !raw.trim()) return [];
  const records = raw.split('\x1e').filter((r) => r.trim().length > 0);
  const commits = [];

  for (const record of records) {
    const parts = record.split('\x1f');
    if (parts.length < 4) continue;
    const hash = parts[0].trim();
    const workDate = parts[1].trim();
    const subject = parts[2].trim();
    const body = (parts[3] || '').trim();
    const stat = (parts[4] || '').trim();
    if (!hash || !workDate || !subject) continue;
    commits.push({ hash, workDate, subject, body, stat });
  }
  return commits;
}

export async function syncRepository(repoId, { sinceDays = null } = {}) {
  const db = getDb();
  const repo = getRepositoryById(repoId, { includeSecret: true });
  if (!repo) {
    const err = new Error('Repository not found.');
    err.statusCode = 404;
    throw err;
  }

  const startedAt = new Date().toISOString();
  const logInsert = db
    .prepare(
      `INSERT INTO sync_logs (repository_id, status, commits_fetched, started_at)
       VALUES (?, 'failed', 0, ?)`
    )
    .run(repo.id, startedAt);
  const syncLogId = logInsert.lastInsertRowid;

  const cachePath =
    repo.local_cache_path || path.join(env.gitCacheDir, `repo-${repo.id}.git`);

  return withGitAuth(repo, async (envExtra, secrets) => {
    try {
      if (!fs.existsSync(env.gitCacheDir)) {
        fs.mkdirSync(env.gitCacheDir, { recursive: true });
      }

      if (!fs.existsSync(cachePath)) {
        await runGit(['clone', '--bare', repo.repo_url, cachePath], { envExtra });
      } else {
        await runGit(
          [
            '-C',
            cachePath,
            'fetch',
            'origin',
            `+refs/heads/${repo.branch}:refs/heads/${repo.branch}`,
          ],
          { envExtra }
        );
      }

      const logArgs = [
        '-C',
        cachePath,
        'log',
        repo.branch,
        '--no-merges',
        '--date=short',
        '--stat',
        '--format=%x1e%H%x1f%cd%x1f%s%x1f%b%x1f',
      ];

      if (sinceDays && Number(sinceDays) > 0) {
        logArgs.push(`--since=${Number(sinceDays)}.days.ago`);
      } else if (repo.last_synced_at) {
        // Overlap by 1 day and rely on UNIQUE(source_ref) deduplication
        const overlapDate = new Date(new Date(repo.last_synced_at).getTime() - 86400000);
        logArgs.push(`--since=${overlapDate.toISOString()}`);
      }

      const emails = String(repo.author_emails || '')
        .split(',')
        .map((e) => e.trim())
        .filter(Boolean);
      for (const email of emails) {
        logArgs.push(`--author=${email}`);
      }

      const { stdout } = await runGit(logArgs, { envExtra });
      const commits = parseGitLogOutput(stdout);

      const insertStmt = db.prepare(
        `INSERT OR IGNORE INTO work_items
           (project_id, work_date, source_type, source_ref, category_id, title, summary, technical_detail, status)
         VALUES (?, ?, 'git', ?, ?, ?, ?, ?, 'done')`
      );

      let insertedCount = 0;
      const insertTx = db.transaction((items) => {
        for (const c of items) {
          const catName = classifyCommitCategory(c.subject);
          const cat = getCategoryByName(catName) || findOrCreateCategory(catName).category;
          const cleanTitle = sanitizeText(c.subject).slice(0, 255);
          const cleanSummary = c.body ? sanitizeText(c.body) : null;
          const cleanDetail = c.stat
            ? sanitizeText(`Commit ${c.hash.slice(0, 8)}\n${c.stat}`)
            : `Commit ${c.hash.slice(0, 8)}`;

          const res = insertStmt.run(
            repo.project_id,
            c.workDate,
            `git:${repo.id}:${c.hash}`,
            cat.id,
            cleanTitle,
            cleanSummary,
            cleanDetail
          );
          insertedCount += res.changes;
        }
      });
      insertTx(commits);

      const finishedAt = new Date().toISOString();
      const latestHash = commits[0]?.hash || repo.last_synced_hash || null;

      db.prepare(
        `UPDATE git_repositories
         SET local_cache_path = ?, last_synced_hash = ?, last_synced_at = ?
         WHERE id = ?`
      ).run(cachePath, latestHash, finishedAt, repo.id);

      db.prepare(
        `UPDATE sync_logs
         SET status = 'success', commits_fetched = ?, error_message = NULL, finished_at = ?
         WHERE id = ?`
      ).run(insertedCount, finishedAt, syncLogId);

      return {
        status: 'success',
        repository_id: repo.id,
        commits_scanned: commits.length,
        commits_fetched: insertedCount,
        last_synced_hash: latestHash,
        last_synced_at: finishedAt,
      };
    } catch (err) {
      const finishedAt = new Date().toISOString();
      const safeError = sanitizeErrorMessage(err, secrets);
      db.prepare(
        `UPDATE sync_logs
         SET status = 'failed', error_message = ?, finished_at = ?
         WHERE id = ?`
      ).run(safeError, finishedAt, syncLogId);

      const wrapped = new Error(safeError);
      wrapped.statusCode = 502;
      throw wrapped;
    }
  });
}

let activeSyncAllPromise = null;

function isRepositoryStale(repo, maxAgeHours) {
  if (!repo.last_synced_at) return true;
  const lastMs = Date.parse(repo.last_synced_at);
  if (!Number.isFinite(lastMs)) return true;
  return Date.now() - lastMs >= maxAgeHours * 3600 * 1000;
}

export async function syncAllRepositories({
  sinceDays = null,
  staleOnly = false,
  maxAgeHours = 24,
} = {}) {
  if (activeSyncAllPromise) {
    return activeSyncAllPromise;
  }

  activeSyncAllPromise = (async () => {
    const activeRepos = listRepositories().filter((r) => r.is_active);
    const targets = staleOnly
      ? activeRepos.filter((r) => isRepositoryStale(r, maxAgeHours))
      : activeRepos;

    const results = [];
    let syncedCount = 0;
    let failedCount = 0;
    let totalCommitsFetched = 0;

    for (const repo of targets) {
      try {
        const res = await syncRepository(repo.id, { sinceDays });
        syncedCount += 1;
        totalCommitsFetched += res.commits_fetched || 0;
        results.push({
          repository_id: repo.id,
          name: repo.name,
          status: 'success',
          commits_fetched: res.commits_fetched,
          commits_scanned: res.commits_scanned,
        });
      } catch (err) {
        failedCount += 1;
        results.push({
          repository_id: repo.id,
          name: repo.name,
          status: 'failed',
          error: err instanceof Error ? err.message : 'Sync failed',
        });
      }
    }

    return {
      total_active: activeRepos.length,
      targeted_count: targets.length,
      synced_count: syncedCount,
      skipped_count: activeRepos.length - targets.length,
      failed_count: failedCount,
      total_commits_fetched: totalCommitsFetched,
      results,
    };
  })();

  try {
    return await activeSyncAllPromise;
  } finally {
    activeSyncAllPromise = null;
  }
}

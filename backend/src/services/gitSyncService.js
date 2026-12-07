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

function hasExplicitSshUser(repoUrl) {
  const u = String(repoUrl || '').trim();
  if (/^ssh:\/\/[^/@]+@/i.test(u)) return true;
  if (/^[^/:\s]+@[^/:\s]+:/.test(u)) return true;
  return false;
}

function buildSafeSshCommand({ username = null, allowPassword = false } = {}) {
  const parts = ['ssh', '-o', 'StrictHostKeyChecking=accept-new'];
  if (allowPassword) {
    parts.push('-o', 'BatchMode=no');
    parts.push('-o', 'NumberOfPasswordPrompts=1');
    parts.push('-o', 'PreferredAuthentications=password,keyboard-interactive,publickey');
  } else {
    parts.push('-o', 'BatchMode=yes');
  }
  const cleanUser = String(username || '').trim();
  if (cleanUser && /^[a-zA-Z0-9._@-]+$/.test(cleanUser)) {
    parts.push('-l', cleanUser);
  }
  return parts.join(' ');
}

async function withGitAuth(repo, fn) {
  let secret = null;
  let askPassPath = null;
  try {
    const envExtra = {};
    const authUsername = String(repo.auth_username || '').trim();

    if (repo.auth_type === 'token' && repo.encrypted_token) {
      secret = decryptSecret(repo.encrypted_token);
      const tmpName = `worklog-askpass-${crypto.randomBytes(8).toString('hex')}.sh`;
      askPassPath = path.join(os.tmpdir(), tmpName);
      // GIT_ASKPASS script reads username & token/password from env vars so secrets are never written to disk or CLI args
      const script = [
        '#!/bin/sh',
        'case "$1" in',
        '  *Username*|*username*) printf "%s\\n" "$WORKLOG_GIT_USERNAME" ;;',
        '  *) printf "%s\\n" "$WORKLOG_GIT_TOKEN" ;;',
        'esac',
        '',
      ].join('\n');
      fs.writeFileSync(askPassPath, script, { mode: 0o700 });
      envExtra.GIT_ASKPASS = askPassPath;
      envExtra.WORKLOG_GIT_USERNAME = authUsername || 'oauth2';
      envExtra.WORKLOG_GIT_TOKEN = secret;
    } else if (repo.auth_type === 'ssh') {
      const sshUserOpt = !hasExplicitSshUser(repo.repo_url) ? authUsername : null;
      if (repo.encrypted_token) {
        secret = decryptSecret(repo.encrypted_token);
        const tmpName = `worklog-ssh-askpass-${crypto.randomBytes(8).toString('hex')}.sh`;
        askPassPath = path.join(os.tmpdir(), tmpName);
        // SSH_ASKPASS + SSH_ASKPASS_REQUIRE=force lets OpenSSH 8.4+ authenticate with password non-interactively
        const script = [
          '#!/bin/sh',
          'printf "%s\\n" "$WORKLOG_GIT_TOKEN"',
          '',
        ].join('\n');
        fs.writeFileSync(askPassPath, script, { mode: 0o700 });
        envExtra.SSH_ASKPASS = askPassPath;
        envExtra.SSH_ASKPASS_REQUIRE = 'force';
        envExtra.DISPLAY = process.env.DISPLAY || ':0';
        envExtra.WORKLOG_GIT_TOKEN = secret;
        envExtra.GIT_SSH_COMMAND = buildSafeSshCommand({
          username: sshUserOpt,
          allowPassword: true,
        });
      } else {
        envExtra.GIT_SSH_COMMAND = buildSafeSshCommand({
          username: sshUserOpt,
          allowPassword: false,
        });
      }
    }

    return await fn(envExtra, secret ? [secret] : []);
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

function parseIsoDateTime(rawDate) {
  const isoMatch = String(rawDate || '').trim().match(/^(\d{4}-\d{2}-\d{2})(?:[T ](\d{2}:\d{2}:\d{2}))?/);
  return {
    workDate: isoMatch ? isoMatch[1] : String(rawDate || '').trim().slice(0, 10),
    workTime: isoMatch && isoMatch[2] ? isoMatch[2] : null,
  };
}

function parseGitLogOutput(raw) {
  if (!raw || !raw.trim()) return [];
  const records = raw.split('\x1e').filter((r) => r.trim().length > 0);
  const commits = [];

  for (const record of records) {
    const parts = record.split('\x1f');
    if (parts.length < 4) continue;
    const hash = parts[0].trim();
    const rawDate = parts[1].trim();
    const subject = parts[2].trim();
    const body = (parts[3] || '').trim();
    const stat = (parts[4] || '').trim();
    const { workDate, workTime } = parseIsoDateTime(rawDate);
    if (!hash || !workDate || !subject) continue;
    commits.push({ hash, workDate, workTime, subject, body, stat });
  }
  return commits;
}

export async function backfillMissingWorkTimes() {
  const db = getDb();
  db.prepare(
    `UPDATE work_items
     SET work_time = time(created_at, 'localtime')
     WHERE source_type = 'manual' AND work_time IS NULL`
  ).run();

  const missingGit = db
    .prepare(
      `SELECT source_ref FROM work_items
       WHERE source_type = 'git' AND work_time IS NULL`
    )
    .all();
  if (missingGit.length === 0) return 0;

  const byRepo = new Map();
  for (const row of missingGit) {
    const match = String(row.source_ref || '').match(/^git:(\d+):([0-9a-fA-F]+)$/);
    if (!match) continue;
    const repoId = Number(match[1]);
    const hash = match[2];
    if (!byRepo.has(repoId)) byRepo.set(repoId, []);
    byRepo.get(repoId).push(hash);
  }

  const updateStmt = db.prepare(
    `UPDATE work_items SET work_time = ? WHERE source_ref = ? AND work_time IS NULL`
  );

  let updated = 0;
  for (const [repoId, hashes] of byRepo.entries()) {
    const repo = getRepositoryById(repoId);
    const cachePath = repo?.local_cache_path || path.join(env.gitCacheDir, `repo-${repoId}.git`);
    if (!fs.existsSync(cachePath)) continue;

    for (let i = 0; i < hashes.length; i += 100) {
      const batch = hashes.slice(i, i + 100);
      try {
        const { stdout } = await runGit([
          '-C',
          cachePath,
          'show',
          '-s',
          '--format=%H%x1f%cI',
          ...batch,
        ]);
        const updates = [];
        for (const line of stdout.split('\n')) {
          const [hash, rawDate] = line.split('\x1f');
          if (!hash || !rawDate) continue;
          const { workTime } = parseIsoDateTime(rawDate);
          if (workTime) updates.push([workTime, `git:${repoId}:${hash.trim()}`]);
        }
        if (updates.length > 0) {
          db.transaction((rows) => {
            for (const [wt, ref] of rows) {
              updated += updateStmt.run(wt, ref).changes;
            }
          })(updates);
        }
      } catch {
        // Skip unreachable/corrupt cache during best-effort backfill
      }
    }
  }
  return updated;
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
        '--stat',
        '--format=%x1e%H%x1f%cI%x1f%s%x1f%b%x1f',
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
           (project_id, work_date, work_time, source_type, source_ref, category_id, title, summary, technical_detail, status)
         VALUES (?, ?, ?, 'git', ?, ?, ?, ?, ?, 'done')`
      );
      const backfillTimeStmt = db.prepare(
        `UPDATE work_items SET work_time = ? WHERE source_ref = ? AND work_time IS NULL`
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
          const sourceRef = `git:${repo.id}:${c.hash}`;

          const res = insertStmt.run(
            repo.project_id,
            c.workDate,
            c.workTime,
            sourceRef,
            cat.id,
            cleanTitle,
            cleanSummary,
            cleanDetail
          );
          if (res.changes > 0) {
            insertedCount += res.changes;
          } else if (c.workTime) {
            backfillTimeStmt.run(c.workTime, sourceRef);
          }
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

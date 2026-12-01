import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { promisify } from 'node:util';
import { Type } from '@google/genai';
import { query, queryOne } from '../db/index.js';
import { env } from '../config/env.js';
import { decryptSecret } from '../utils/crypto.js';
import { sanitizeErrorMessage, sanitizeText } from '../utils/sanitize.js';
import { getRepositoryById } from './repoService.js';
import { getWorkItemById } from './workItemService.js';
import { getUserById, getUserGeminiClient } from './userService.js';
import { getLatestUsageForRef, recordAiUsage } from './aiUsageService.js';

const execFileAsync = promisify(execFile);
const MAX_DIFF_CHARS = 75000;
const MAX_PER_FILE_CHARS = 18000;
const inFlightReviews = new Map();

const IGNORED_FILE_PATTERNS = [
  /(^|\/)package-lock\.json$/i,
  /(^|\/)yarn\.lock$/i,
  /(^|\/)pnpm-lock\.yaml$/i,
  /(^|\/)dist\//i,
  /(^|\/)build\//i,
  /\.min\.(js|css)$/i,
  /\.map$/i,
  /\.(png|jpg|jpeg|gif|webp|ico|woff2?|ttf|eot|pdf|zip)$/i,
];

function getReviewFallbackModels() {
  return Array.from(
    new Set([env.geminiReviewModel, env.geminiModel, env.geminiLiteModel].filter(Boolean))
  );
}

function runGit(args, { envExtra = {}, timeoutMs = 45000 } = {}) {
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
    if (repo?.auth_type === 'token' && repo?.encrypted_token) {
      token = decryptSecret(repo.encrypted_token);
      const tmpName = `worklog-risk-askpass-${crypto.randomBytes(8).toString('hex')}.sh`;
      askPassPath = path.join(os.tmpdir(), tmpName);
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

export function parseGitSourceRef(sourceRef) {
  const match = String(sourceRef || '').match(/^git:(\d+):([0-9a-fA-F]{7,64})$/);
  if (!match) return null;
  return { repositoryId: Number(match[1]), commitHash: match[2] };
}

export function getFilePriority(filePath) {
  const p = String(filePath || '').toLowerCase();
  if (
    /(migration|schema|db\/|auth|security|crypto|sanitize|routes\/|services\/|dockerfile|docker-compose|kubernetes\/|k8s\/|\.env\.example|config\/)/.test(
      p
    )
  ) {
    return 1;
  }
  if (/(jobs\/|api\/|pages\/|components\/|hooks\/|lib\/|utils\/|src\/)/.test(p)) {
    return 2;
  }
  return 3;
}

export function isIgnoredDiffFile(filePath) {
  return IGNORED_FILE_PATTERNS.some((re) => re.test(String(filePath || '')));
}

async function ensureCommitInCache(repo, cachePath, commitHash) {
  if (fs.existsSync(cachePath)) {
    try {
      await runGit(['-C', cachePath, 'cat-file', '-e', `${commitHash}^{commit}`]);
      return;
    } catch {
      // Fall through to fetch
    }
  }

  if (!repo) {
    const err = new Error('ไม่พบข้อมูล Git Repository ในระบบ (อาจถูกลบไปแล้ว)');
    err.statusCode = 404;
    throw err;
  }

  await withGitAuth(repo, async (envExtra, secrets) => {
    try {
      const parentDir = path.dirname(cachePath);
      if (!fs.existsSync(parentDir)) {
        fs.mkdirSync(parentDir, { recursive: true });
      }
      if (!fs.existsSync(cachePath)) {
        await runGit(['clone', '--bare', repo.repo_url, cachePath], { envExtra, timeoutMs: 120000 });
      } else {
        await runGit(
          ['-C', cachePath, 'fetch', 'origin', `+refs/heads/${repo.branch}:refs/heads/${repo.branch}`],
          { envExtra, timeoutMs: 120000 }
        );
      }
      await runGit(['-C', cachePath, 'cat-file', '-e', `${commitHash}^{commit}`]);
    } catch (err) {
      const wrapped = new Error(
        `ไม่สามารถดึงข้อมูล Commit ${commitHash.slice(0, 8)} จาก Git Cache ได้: ${sanitizeErrorMessage(err, secrets)}`
      );
      wrapped.statusCode = 502;
      throw wrapped;
    }
  });
}

async function extractRuntimeContext(cachePath, commitHash) {
  const hints = [];
  for (const pkgPath of ['package.json', 'backend/package.json', 'frontend/package.json']) {
    try {
      const { stdout } = await runGit(['-C', cachePath, 'show', `${commitHash}:${pkgPath}`]);
      const pkg = JSON.parse(stdout);
      hints.push(JSON.stringify({ file: pkgPath, engines: pkg.engines, dependencies: pkg.dependencies }));
    } catch {}
  }
  try {
    const { stdout } = await runGit(['-C', cachePath, 'show', `${commitHash}:Dockerfile`]);
    const fromLines = stdout
      .split('\n')
      .map((l) => l.trim())
      .filter((l) => /^FROM\s+/i.test(l));
    if (fromLines.length > 0) hints.push(`Dockerfile base images: ${fromLines.join(' | ')}`);
  } catch {}
  return hints.join('\n');
}

async function extractRecentCommitsContext(cachePath, commitHash) {
  try {
    const { stdout } = await runGit([
      '-C',
      cachePath,
      'log',
      '-n',
      '5',
      '--no-merges',
      '--format=- %h (%cs): %s',
      `${commitHash}~1`,
    ]);
    return sanitizeText(stdout.trim());
  } catch {
    return '';
  }
}

async function extractPrioritizedCommitDiff(cachePath, commitHash) {
  const { stdout: metaOut } = await runGit([
    '-C',
    cachePath,
    'show',
    '-s',
    '--format=%H%x1f%cI%x1f%an%x1f%s%x1f%b',
    commitHash,
  ]);
  const [fullHash, commitDate, authorName, subject, body] = metaOut.split('\x1f');

  const { stdout: numstatOut } = await runGit([
    '-C',
    cachePath,
    'show',
    '--numstat',
    '--format=',
    commitHash,
  ]);

  const rawFiles = [];
  for (const line of numstatOut.split('\n')) {
    if (!line.trim()) continue;
    const parts = line.split('\t');
    if (parts.length < 3) continue;
    const [added, deleted, filePath] = parts;
    const isBinary = added === '-' && deleted === '-';
    rawFiles.push({
      filePath: filePath.trim(),
      added: isBinary ? 0 : Number(added) || 0,
      deleted: isBinary ? 0 : Number(deleted) || 0,
      isBinary,
      priority: getFilePriority(filePath.trim()),
    });
  }

  rawFiles.sort((a, b) => a.priority - b.priority || a.filePath.localeCompare(b.filePath));

  const reviewedFiles = [];
  const skippedFiles = [];
  const diffChunks = [];
  let totalChars = 0;
  let truncated = false;

  for (const f of rawFiles) {
    if (f.isBinary || isIgnoredDiffFile(f.filePath)) {
      skippedFiles.push({ file: f.filePath, reason: f.isBinary ? 'binary' : 'ignored_generated' });
      continue;
    }
    if (totalChars >= MAX_DIFF_CHARS) {
      truncated = true;
      skippedFiles.push({ file: f.filePath, reason: 'diff_budget_exceeded' });
      continue;
    }

    try {
      const { stdout: fileDiff } = await runGit([
        '-C',
        cachePath,
        'show',
        '--format=',
        '--unified=3',
        commitHash,
        '--',
        f.filePath,
      ]);

      let cleanDiff = sanitizeText(fileDiff.trim());
      if (!cleanDiff) continue;

      if (cleanDiff.length > MAX_PER_FILE_CHARS) {
        cleanDiff = `${cleanDiff.slice(0, MAX_PER_FILE_CHARS)}\n... [truncated file diff at ${MAX_PER_FILE_CHARS} chars]`;
        truncated = true;
      }

      if (totalChars + cleanDiff.length > MAX_DIFF_CHARS) {
        const remaining = MAX_DIFF_CHARS - totalChars;
        if (remaining > 1500) {
          cleanDiff = `${cleanDiff.slice(0, remaining)}\n... [truncated to fit total diff budget]`;
          diffChunks.push(cleanDiff);
          reviewedFiles.push(f.filePath);
          totalChars += cleanDiff.length;
        } else {
          skippedFiles.push({ file: f.filePath, reason: 'diff_budget_exceeded' });
        }
        truncated = true;
        continue;
      }

      diffChunks.push(cleanDiff);
      reviewedFiles.push(f.filePath);
      totalChars += cleanDiff.length;
    } catch {
      skippedFiles.push({ file: f.filePath, reason: 'read_error' });
    }
  }

  return {
    meta: {
      hash: (fullHash || commitHash).trim(),
      date: (commitDate || '').trim(),
      author: (authorName || '').trim(),
      subject: sanitizeText((subject || '').trim()),
      body: sanitizeText((body || '').trim()),
    },
    diffText: diffChunks.join('\n\n'),
    diffStats: {
      total_files: rawFiles.length,
      reviewed_files: reviewedFiles.length,
      skipped_files: skippedFiles,
      truncated,
      diff_chars: totalChars,
    },
  };
}

const RISK_REVIEW_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    risk_level: { type: Type.STRING, enum: ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'] },
    summary: { type: Type.STRING },
    findings: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          severity: { type: Type.STRING, enum: ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'] },
          category: {
            type: Type.STRING,
            enum: ['breaking_change', 'security', 'performance', 'edge_case', 'config_deploy'],
          },
          certainty: {
            type: Type.STRING,
            enum: ['confirmed_from_diff', 'needs_verification'],
          },
          file_path: { type: Type.STRING },
          title: { type: Type.STRING },
          detail: { type: Type.STRING },
          suggestion: { type: Type.STRING },
        },
        required: ['severity', 'category', 'certainty', 'file_path', 'title', 'detail', 'suggestion'],
      },
    },
    deploy_checklist: { type: Type.ARRAY, items: { type: Type.STRING } },
  },
  required: ['risk_level', 'summary', 'findings', 'deploy_checklist'],
};

async function generateRiskReviewWithFallback(aiClient, prompt, systemInstruction, userId, workItemId) {
  const models = getReviewFallbackModels();
  let lastErr = null;

  for (const model of models) {
    const controller = new AbortController();
    const timer = setTimeout(() => {
      controller.abort(new Error(`Gemini review timed out after ${env.geminiTimeoutMs / 1000}s on ${model}`));
    }, env.geminiTimeoutMs);
    const started = Date.now();

    try {
      const response = await aiClient.models.generateContent({
        model,
        contents: prompt,
        config: {
          systemInstruction,
          responseMimeType: 'application/json',
          responseSchema: RISK_REVIEW_SCHEMA,
          temperature: 0.15,
          abortSignal: controller.signal,
        },
      });

      const parsed = JSON.parse(response.text);
      const modelUsed = response?.modelVersion || model;
      const usage = await recordAiUsage({
        userId,
        feature: 'commit_risk',
        step: 'analyze_diff',
        model: modelUsed,
        status: 'success',
        duration_ms: Date.now() - started,
        response,
        ref_type: 'work_item',
        ref_id: workItemId,
      });
      return { parsed, modelUsed, usage };
    } catch (err) {
      lastErr = err;
      const isTimeout = err?.name === 'AbortError' || String(err?.message || '').includes('timed out');
      await recordAiUsage({
        userId,
        feature: 'commit_risk',
        step: 'analyze_diff',
        model,
        status: isTimeout ? 'timeout' : 'error',
        duration_ms: Date.now() - started,
        ref_type: 'work_item',
        ref_id: workItemId,
        error_message: err?.message || 'Commit risk review failed',
      });
    } finally {
      clearTimeout(timer);
    }
  }

  const wrapped = new Error(`ไม่สามารถวิเคราะห์ความเสี่ยงด้วย AI ได้: ${lastErr?.message || 'Unknown error'}`);
  wrapped.statusCode = 502;
  throw wrapped;
}

function mapReviewRow(row) {
  if (!row) return null;
  const safeParse = (s, fallback) => {
    try {
      return JSON.parse(s);
    } catch {
      return fallback;
    }
  };
  return {
    id: row.id,
    work_item_id: row.work_item_id,
    repository_id: row.repository_id,
    commit_hash: row.commit_hash,
    risk_level: row.risk_level,
    summary: row.summary,
    findings: safeParse(row.findings_json, []),
    deploy_checklist: safeParse(row.checklist_json, []),
    checked_checklist: safeParse(row.checked_checklist_json, []),
    diff_stats: safeParse(row.diff_stats_json, {}),
    model_used: row.model_used,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

export async function getCommitRiskReview(userId, workItemId) {
  const row = await queryOne(
    'SELECT * FROM commit_risk_reviews WHERE work_item_id = $1 AND user_id = $2',
    [Number(workItemId), Number(userId)]
  );
  const mapped = mapReviewRow(row);
  if (!mapped) return null;
  return {
    ...mapped,
    usage: await getLatestUsageForRef(userId, 'work_item', Number(workItemId)),
  };
}

export async function analyzeCommitRisk(userId, workItemId, { force = false, aiClient = null } = {}) {
  const uid = Number(userId);
  const id = Number(workItemId);
  const workItem = await getWorkItemById(uid, id);
  if (!workItem) {
    const err = new Error('Work item not found.');
    err.statusCode = 404;
    throw err;
  }
  if (workItem.source_type !== 'git') {
    const err = new Error('ฟีเจอร์วิเคราะห์ความเสี่ยงรองรับเฉพาะรายการจาก Git Commit เท่านั้น');
    err.statusCode = 400;
    throw err;
  }

  if (!force) {
    const existing = await getCommitRiskReview(uid, id);
    if (existing) return { ...existing, cached: true };
  }

  const lockKey = `${uid}:${id}`;
  if (inFlightReviews.has(lockKey)) {
    return inFlightReviews.get(lockKey);
  }

  const jobPromise = (async () => {
    const parsedRef = parseGitSourceRef(workItem.source_ref);
    if (!parsedRef) {
      const err = new Error('ไม่พบข้อมูล Commit Hash ใน source_ref ของรายการนี้');
      err.statusCode = 400;
      throw err;
    }

    const repo = await getRepositoryById(uid, parsedRef.repositoryId, { includeSecret: true });
    const cachePath =
      repo?.local_cache_path || path.join(env.gitCacheDir, `u-${uid}`, `repo-${parsedRef.repositoryId}.git`);

    await ensureCommitInCache(repo, cachePath, parsedRef.commitHash);

    const [extracted, runtimeCtx, recentCommitsCtx] = await Promise.all([
      extractPrioritizedCommitDiff(cachePath, parsedRef.commitHash),
      extractRuntimeContext(cachePath, parsedRef.commitHash),
      extractRecentCommitsContext(cachePath, parsedRef.commitHash),
    ]);

    if (!extracted.diffText) {
      const emptySummary =
        'Commit นี้ไม่มีโค้ดที่เข้าเกณฑ์ตรวจ (อาจเป็นไฟล์ lockfile, ไฟล์ build หรือไฟล์ไบนารีทั้งหมด)';
      await query(
        `INSERT INTO commit_risk_reviews
           (user_id, work_item_id, repository_id, commit_hash, risk_level, summary, findings_json, checklist_json, checked_checklist_json, diff_stats_json, model_used)
         VALUES ($1, $2, $3, $4, 'LOW', $5, '[]', '[]', '[]', $6, 'skipped-no-code-diff')
         ON CONFLICT (work_item_id) DO UPDATE SET
           risk_level = EXCLUDED.risk_level,
           summary = EXCLUDED.summary,
           findings_json = EXCLUDED.findings_json,
           checklist_json = EXCLUDED.checklist_json,
           checked_checklist_json = '[]',
           diff_stats_json = EXCLUDED.diff_stats_json,
           model_used = EXCLUDED.model_used,
           updated_at = NOW()`,
        [uid, id, parsedRef.repositoryId, parsedRef.commitHash, emptySummary, JSON.stringify(extracted.diffStats)]
      );
      return { ...(await getCommitRiskReview(uid, id)), cached: false };
    }

    const client = await getUserGeminiClient(uid, aiClient);

    const systemInstruction = `คุณคือ Senior Staff Engineer & Security Reviewer ที่วิเคราะห์ความเสี่ยงจาก git diff ก่อน Deploy ขึ้น Production
ตอบเป็นภาษาไทยที่กระชับ ชัดเจน และนำไปแก้ใน IDE ได้ทันที

กฎเหล็กเพื่อป้องกันคำเตือนหลอก (Anti-Hallucination Guardrails):
1. ห้ามตีตราว่าเวอร์ชัน Runtime/Node/Docker ใหม่, เวอร์ชันแพ็กเกจใหม่, Syntax ภาษาเวอร์ชันใหม่ หรือ API ของไลบรารีภายนอกที่อยู่นอกความรู้ของคุณเป็นบั๊ก HIGH หรือ CRITICAL เด็ดขาด ให้ยึดเวอร์ชันจริงตาม Runtime/Package Context ที่แนบไป
2. โฟกัสเฉพาะความเสี่ยงที่พิสูจน์ได้จากโค้ดใน diff เท่านั้น
3. หากไม่แน่ใจเรื่อง API ของแพ็กเกจภายนอก ให้ข้ามไป หรือหากจำเป็นต้องเตือนให้ตั้ง severity = "LOW" และ certainty = "needs_verification" เท่านั้น
4. พิจารณาบริบทของ Commit ก่อนหน้า 5 รายการที่แนบไปด้วย เพื่อไม่เตือนซ้ำเรื่องที่เพิ่งทำไปใน Commit ก่อนหน้า
5. หากโค้ดเรียบร้อยดีและไม่พบความเสี่ยงสำคัญ ให้ตั้ง risk_level = "LOW" และ findings = [] ได้เลย`;

    const prompt = [
      `โปรเจกต์: ${workItem.project_name || 'ไม่ระบุ'} | Commit: ${extracted.meta.hash.slice(0, 8)} (${extracted.meta.date})`,
      `หัวข้อ Commit: ${extracted.meta.subject}`,
      extracted.meta.body ? `รายละเอียด Commit:\n${extracted.meta.body}` : null,
      recentCommitsCtx ? `บริบท 5 Commit ก่อนหน้าของ Repo เดียวกัน:\n${recentCommitsCtx}` : null,
      runtimeCtx ? `Runtime & Package Context จริงของโปรเจกต์ (ณ Commit นี้):\n${runtimeCtx}` : null,
      `สถิติ Diff ที่ส่งตรวจ: ตรวจ ${extracted.diffStats.reviewed_files}/${extracted.diffStats.total_files} ไฟล์${
        extracted.diffStats.truncated ? ' (มีการตัดทอนบางไฟล์ที่ใหญ่เกิน)' : ''
      }`,
      `=== GIT DIFF ===\n${extracted.diffText}`,
    ]
      .filter(Boolean)
      .join('\n\n');

    const { parsed, modelUsed } = await generateRiskReviewWithFallback(
      client,
      prompt,
      systemInstruction,
      uid,
      id
    );

    await query(
      `INSERT INTO commit_risk_reviews
         (user_id, work_item_id, repository_id, commit_hash, risk_level, summary, findings_json, checklist_json, checked_checklist_json, diff_stats_json, model_used)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, '[]', $9, $10)
       ON CONFLICT (work_item_id) DO UPDATE SET
         risk_level = EXCLUDED.risk_level,
         summary = EXCLUDED.summary,
         findings_json = EXCLUDED.findings_json,
         checklist_json = EXCLUDED.checklist_json,
         checked_checklist_json = '[]',
         diff_stats_json = EXCLUDED.diff_stats_json,
         model_used = EXCLUDED.model_used,
         updated_at = NOW()`,
      [
        uid,
        id,
        parsedRef.repositoryId,
        parsedRef.commitHash,
        parsed.risk_level || 'LOW',
        parsed.summary || '',
        JSON.stringify(Array.isArray(parsed.findings) ? parsed.findings : []),
        JSON.stringify(Array.isArray(parsed.deploy_checklist) ? parsed.deploy_checklist : []),
        JSON.stringify(extracted.diffStats),
        modelUsed,
      ]
    );

    return { ...(await getCommitRiskReview(uid, id)), cached: false };
  })();

  inFlightReviews.set(lockKey, jobPromise);
  try {
    return await jobPromise;
  } finally {
    inFlightReviews.delete(lockKey);
  }
}

export async function updateCommitRiskChecklist(userId, workItemId, checkedIndices) {
  const existing = await getCommitRiskReview(userId, workItemId);
  if (!existing) {
    const err = new Error('Risk review not found.');
    err.statusCode = 404;
    throw err;
  }

  const maxIdx = existing.deploy_checklist.length;
  const clean = Array.from(
    new Set(
      (Array.isArray(checkedIndices) ? checkedIndices : [])
        .map((n) => Number(n))
        .filter((n) => Number.isInteger(n) && n >= 0 && n < maxIdx)
    )
  ).sort((a, b) => a - b);

  await query(
    `UPDATE commit_risk_reviews
     SET checked_checklist_json = $1, updated_at = NOW()
     WHERE work_item_id = $2 AND user_id = $3`,
    [JSON.stringify(clean), Number(workItemId), Number(userId)]
  );

  return getCommitRiskReview(userId, workItemId);
}

export function formatCommitRiskMarkdown(workItem, review) {
  const riskEmoji = { LOW: '🟢', MEDIUM: '🟡', HIGH: '🟠', CRITICAL: '🔴' }[review.risk_level] || '⚪';
  const lines = [
    `${riskEmoji} รายงานวิเคราะห์ความเสี่ยง Commit [${review.risk_level}]`,
    `โปรเจกต์: ${workItem.project_name || 'งานทั่วไป'} | Commit: ${review.commit_hash.slice(0, 8)}`,
    `หัวข้อ: ${workItem.title}`,
    '',
    `สรุปภาพรวม: ${review.summary}`,
  ];
  if (review.findings.length > 0) {
    lines.push('', `จุดเสี่ยงที่พบ (${review.findings.length} รายการ):`);
    review.findings.forEach((f, idx) => {
      const certLabel = f.certainty === 'confirmed_from_diff' ? 'ยืนยันจาก Diff' : 'ควรตรวจสอบเพิ่ม';
      lines.push(
        `${idx + 1}. [${f.severity}] (${f.category} • ${certLabel}) ${f.title}`,
        `   ไฟล์: ${f.file_path}`,
        `   รายละเอียด: ${f.detail}`,
        `   คำแนะนำ: ${f.suggestion}`
      );
    });
  } else {
    lines.push('', 'ไม่พบจุดเสี่ยงสำคัญใน Commit นี้');
  }
  if (review.deploy_checklist.length > 0) {
    lines.push('', 'เช็กลิสต์ก่อน/หลัง Deploy:');
    review.deploy_checklist.forEach((c) => lines.push(`- ${c}`));
  }
  return lines.join('\n');
}

export async function sendCommitRiskToTelegram(userId, workItemId) {
  const user = await getUserById(userId);
  const workItem = await getWorkItemById(userId, workItemId);
  const review = await getCommitRiskReview(userId, workItemId);
  if (!workItem || !review) {
    const err = new Error('ไม่พบผลวิเคราะห์ความเสี่ยงของรายการนี้ กรุณากดวิเคราะห์ก่อน');
    err.statusCode = 404;
    throw err;
  }

  const chatId = user?.telegram_chat_id;
  if (!env.telegramBotToken || !chatId) {
    const err = new Error('ยังไม่ได้ตั้งค่า TELEGRAM_BOT_TOKEN หรือ Telegram Chat ID ส่วนตัวในหน้าโปรไฟล์');
    err.statusCode = 400;
    throw err;
  }

  const fullText = formatCommitRiskMarkdown(workItem, review);
  const chunks = [];
  let current = '';
  for (const line of fullText.split('\n')) {
    if ((current + '\n' + line).length > 3900) {
      if (current) chunks.push(current);
      current = line.slice(0, 3900);
    } else {
      current = current ? `${current}\n${line}` : line;
    }
  }
  if (current) chunks.push(current);

  for (const text of chunks) {
    const res = await fetch(`https://api.telegram.org/bot${env.telegramBotToken}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: chatId, text }),
    });
    if (!res.ok) {
      const body = await res.text();
      const err = new Error(`Telegram API ${res.status}: ${body}`);
      err.statusCode = 502;
      throw err;
    }
  }

  return { sent: true, chunks: chunks.length };
}

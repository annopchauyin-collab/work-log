import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { buildApp } from '../src/app.js';
import { encryptSecret, decryptSecret } from '../src/utils/crypto.js';
import { sanitizeText } from '../src/utils/sanitize.js';

function createLocalGitRepo(baseDir) {
  const workDir = path.join(baseDir, 'sample-src');
  fs.mkdirSync(workDir, { recursive: true });
  execFileSync('git', ['init', '-b', 'main'], { cwd: workDir });
  execFileSync('git', ['config', 'user.name', 'Annop Dev'], { cwd: workDir });
  execFileSync('git', ['config', 'user.email', 'annop@company.local'], { cwd: workDir });

  fs.writeFileSync(path.join(workDir, 'index.js'), 'console.log("hello");\n');
  execFileSync('git', ['add', '.'], { cwd: workDir });
  execFileSync(
    'git',
    ['commit', '-m', 'feat: add worklog sync endpoint\n\nIncludes Bearer secret1234567890 token test'],
    { cwd: workDir }
  );

  fs.writeFileSync(path.join(workDir, 'fix.js'), 'export const fixed = true;\n');
  execFileSync('git', ['add', '.'], { cwd: workDir });
  execFileSync('git', ['commit', '-m', 'fix: resolve date filter bug'], { cwd: workDir });

  // Commit by another author (should be filtered out)
  fs.writeFileSync(path.join(workDir, 'other.js'), 'export const other = 1;\n');
  execFileSync('git', ['add', '.'], { cwd: workDir });
  execFileSync(
    'git',
    ['-c', 'user.name=Other Dev', '-c', 'user.email=other@company.local', 'commit', '-m', 'feat: other author work'],
    { cwd: workDir }
  );

  return workDir;
}

test('Worklog Hub Phase 1 End-to-End Integration', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'worklog-hub-test-'));
  const dbPath = path.join(tmpDir, 'test.db');
  const localRepoPath = createLocalGitRepo(tmpDir);

  let aiCallCount = 0;
  const mockAiClient = {
    models: {
      async generateContent({ contents, config }) {
        aiCallCount += 1;
        // Structured output call (Step 1 of /api/ai/chat)
        if (config?.responseMimeType === 'application/json') {
          if (String(contents).includes('เดินสายแลน')) {
            return {
              text: JSON.stringify({
                intent: 'LOG_WORK',
                log_items: [
                  {
                    work_date: '2026-11-25',
                    project_slug: 'scms-backend',
                    category_name: 'แก้บั๊ก',
                    is_new_category: false,
                    title: 'แก้บั๊กหน้าใบงาน SCMS',
                    summary: 'แก้ไขปัญหาบันทึกใบงานซ้ำในช่วงเช้า',
                    status: 'done',
                  },
                  {
                    work_date: '2026-11-25',
                    project_slug: null,
                    category_name: 'Network / เดินสายแลน',
                    is_new_category: true,
                    title: 'ช่วยฝ่ายไอทีเดินสายแลน',
                    summary: 'เดินสายแลนห้องประชุมช่วงบ่าย',
                    status: 'done',
                  },
                ],
              }),
            };
          }
          if (String(contents).includes('ไม่มีข้อมูลแน่ๆ')) {
            return {
              text: JSON.stringify({
                intent: 'QUERY',
                query_filters: {
                  start_date: '2020-01-01',
                  end_date: '2020-01-31',
                  project_slugs: ['scms-backend'],
                  categories: [],
                  keywords: [],
                  output_style: 'default',
                },
              }),
            };
          }
          return {
            text: JSON.stringify({
              intent: 'QUERY',
              query_filters: {
                start_date: '2020-01-01',
                end_date: '2030-12-31',
                project_slugs: ['scms-backend'],
                categories: [],
                keywords: [],
                output_style: 'executive',
              },
            }),
          };
        }

        // Plain markdown synthesis (summarize or chat Step 2)
        return { text: '### สรุปการทำงาน\n- งานสำคัญทั้งหมดดำเนินการเรียบร้อยแล้ว' };
      },
    },
  };

  const app = await buildApp({ dbPath, aiClient: mockAiClient, logger: false });

  try {
    // 1. Crypto & Sanitizer unit checks
    const enc = encryptSecret('ghp_superSecretToken1234567890');
    assert.notEqual(enc, 'ghp_superSecretToken1234567890');
    assert.equal(decryptSecret(enc), 'ghp_superSecretToken1234567890');
    const clean = sanitizeText('password=mySecret123 Bearer abcdef1234567890 ghp_abcdefghijklmnopqrstuvwxyz1234');
    assert.ok(!clean.includes('mySecret123'));
    assert.ok(!clean.includes('abcdef1234567890'));
    assert.ok(!clean.includes('ghp_'));

    // 2. Health is public; protected routes require auth
    const healthRes = await app.inject({ method: 'GET', url: '/api/health' });
    assert.equal(healthRes.statusCode, 200);

    const unauthRes = await app.inject({ method: 'GET', url: '/api/projects' });
    assert.equal(unauthRes.statusCode, 401);

    // 3. Login with valid credentials
    const loginRes = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { username: 'admin', password: process.env.AUTH_PASSWORD || 'admin1234' },
    });
    assert.equal(loginRes.statusCode, 200);
    const { token } = loginRes.json();
    assert.ok(token);
    const authHeaders = { authorization: `Bearer ${token}` };

    // 4. Create project
    const projRes = await app.inject({
      method: 'POST',
      url: '/api/projects',
      headers: authHeaders,
      payload: { name: 'SCMS Backend', slug: 'scms-backend', color: '#2563EB' },
    });
    assert.equal(projRes.statusCode, 201);
    const project = projRes.json();

    // 5. Add Git repo (with token encryption check), test connection, and sync
    const repoRes = await app.inject({
      method: 'POST',
      url: '/api/repositories',
      headers: authHeaders,
      payload: {
        project_id: project.id,
        name: 'SCMS Local Repo',
        repo_url: localRepoPath,
        branch: 'main',
        auth_type: 'none',
        author_emails: 'annop@company.local',
      },
    });
    assert.equal(repoRes.statusCode, 201);
    const repo = repoRes.json();
    assert.equal(repo.encrypted_token, undefined);

    // 5b. Token copy from existing repo (without exposing plaintext token)
    const tokenSrcRes = await app.inject({
      method: 'POST',
      url: '/api/repositories',
      headers: authHeaders,
      payload: {
        project_id: project.id,
        name: 'Token Source Repo',
        repo_url: localRepoPath,
        branch: 'main',
        auth_type: 'token',
        token: 'super-secret-plesk-token',
        author_emails: 'annop@company.local',
      },
    });
    assert.equal(tokenSrcRes.statusCode, 201);
    assert.equal(tokenSrcRes.json().has_token, true);

    const copiedTokenRes = await app.inject({
      method: 'PATCH',
      url: `/api/repositories/${repo.id}`,
      headers: authHeaders,
      payload: {
        auth_type: 'token',
        copy_token_from_repo_id: tokenSrcRes.json().id,
      },
    });
    assert.equal(copiedTokenRes.statusCode, 200);
    assert.equal(copiedTokenRes.json().has_token, true);
    // Reset back to auth_type=none for local bare repo test below
    await app.inject({
      method: 'PATCH',
      url: `/api/repositories/${repo.id}`,
      headers: authHeaders,
      payload: { auth_type: 'none' },
    });
    // Clean up extra source repo so sync-all/count expectations stay unchanged
    await app.inject({
      method: 'DELETE',
      url: `/api/repositories/${tokenSrcRes.json().id}`,
      headers: authHeaders,
    });

    const testConnRes = await app.inject({
      method: 'POST',
      url: `/api/repositories/${repo.id}/test-connection`,
      headers: authHeaders,
    });
    assert.equal(testConnRes.statusCode, 200);
    assert.equal(testConnRes.json().ok, true);

    const syncRes1 = await app.inject({
      method: 'POST',
      url: `/api/repositories/${repo.id}/sync`,
      headers: authHeaders,
      payload: { since_days: 30 },
    });
    assert.equal(syncRes1.statusCode, 200);
    assert.equal(syncRes1.json().commits_fetched, 2); // Only annop@company.local's 2 commits

    // Re-sync must not duplicate commits
    const syncRes2 = await app.inject({
      method: 'POST',
      url: `/api/repositories/${repo.id}/sync`,
      headers: authHeaders,
      payload: { since_days: 30 },
    });
    assert.equal(syncRes2.statusCode, 200);
    assert.equal(syncRes2.json().commits_fetched, 0);

    // Verify sanitized commit body and work_time population
    const itemsAfterSync = (
      await app.inject({ method: 'GET', url: '/api/work-items?source_type=git', headers: authHeaders })
    ).json().items;
    assert.equal(itemsAfterSync.length, 2);
    assert.ok(!JSON.stringify(itemsAfterSync).includes('secret1234567890'));
    assert.ok(itemsAfterSync.every((it) => /^\d{2}:\d{2}:\d{2}$/.test(it.work_time || '')));

    // 6. AI Chat: Multi-item LOG_WORK (1 synonym reuse -> bugfix, 1 new category)
    const chatLogRes = await app.inject({
      method: 'POST',
      url: '/api/ai/chat',
      headers: authHeaders,
      payload: { message: 'เช้าแก้บั๊กหน้าใบงาน SCMS บ่ายไปช่วยฝ่ายไอทีเดินสายแลน' },
    });
    assert.equal(chatLogRes.statusCode, 200);
    const chatLog = chatLogRes.json();
    assert.equal(chatLog.intent, 'LOG_WORK');
    assert.equal(chatLog.created_items.length, 2);
    // First item must reuse canonical 'bugfix' instead of creating 'แก้บั๊ก'
    assert.equal(chatLog.created_items[0].category_name, 'bugfix');
    assert.equal(chatLog.created_items[0].category_created, false);
    // Second item creates new category
    assert.equal(chatLog.created_items[1].category_name, 'Network / เดินสายแลน');
    assert.equal(chatLog.created_items[1].category_created, true);

    // 7. Category merge: merge new category into 'support'
    const cats = (await app.inject({ method: 'GET', url: '/api/categories', headers: authHeaders })).json().items;
    const netCat = cats.find((c) => c.name === 'Network / เดินสายแลน');
    const supportCat = cats.find((c) => c.name === 'support');
    const mergeRes = await app.inject({
      method: 'POST',
      url: '/api/categories/merge',
      headers: authHeaders,
      payload: { source_id: netCat.id, target_id: supportCat.id },
    });
    assert.equal(mergeRes.statusCode, 200);
    assert.equal(mergeRes.json().moved_items, 1);

    // 8. AI Chat: 2-Step QUERY with matches
    const chatQueryRes = await app.inject({
      method: 'POST',
      url: '/api/ai/chat',
      headers: authHeaders,
      payload: { message: 'ขอสรุปงาน SCMS ทั้งหมดหน่อย' },
    });
    assert.equal(chatQueryRes.statusCode, 200);
    const chatQuery = chatQueryRes.json();
    assert.equal(chatQuery.intent, 'QUERY');
    assert.equal(chatQuery.matched_count, 3); // 2 git + 1 manual SCMS

    // 9. AI Chat: 0-match QUERY skips Step 2 Gemini call
    const callsBeforeZero = aiCallCount;
    const zeroQueryRes = await app.inject({
      method: 'POST',
      url: '/api/ai/chat',
      headers: authHeaders,
      payload: { message: 'สรุปงานปี 2020 ที่ไม่มีข้อมูลแน่ๆ' },
    });
    assert.equal(zeroQueryRes.statusCode, 200);
    assert.equal(zeroQueryRes.json().matched_count, 0);
    assert.equal(aiCallCount - callsBeforeZero, 1); // Only Step 1 called!

    // 10. AI On-Demand Summarize
    const sumRes = await app.inject({
      method: 'POST',
      url: '/api/ai/summarize',
      headers: authHeaders,
      payload: { project_id: project.id, tone: 'line' },
    });
    assert.equal(sumRes.statusCode, 200);
    assert.equal(sumRes.json().item_count, 3);

    // 11. Timeline sorting by date AND time (work_date DESC, work_time DESC)
    const morningRes = await app.inject({
      method: 'POST',
      url: '/api/work-items',
      headers: authHeaders,
      payload: {
        work_date: '2026-11-20',
        work_time: '09:00',
        category_name: 'meeting',
        title: 'Morning standup',
      },
    });
    assert.equal(morningRes.statusCode, 201);

    const eveningRes = await app.inject({
      method: 'POST',
      url: '/api/work-items',
      headers: authHeaders,
      payload: {
        work_date: '2026-11-20',
        work_time: '17:30',
        category_name: 'meeting',
        title: 'Evening wrap-up',
      },
    });
    assert.equal(eveningRes.statusCode, 201);

    const noonRes = await app.inject({
      method: 'POST',
      url: '/api/work-items',
      headers: authHeaders,
      payload: {
        work_date: '2026-11-20',
        work_time: '12:15',
        category_name: 'meeting',
        title: 'Noon sync',
      },
    });
    assert.equal(noonRes.statusCode, 201);

    const sortedItems = (
      await app.inject({
        method: 'GET',
        url: '/api/work-items?start_date=2026-11-20&end_date=2026-11-20',
        headers: authHeaders,
      })
    ).json().items;
    assert.deepEqual(
      sortedItems.map((it) => it.title),
      ['Evening wrap-up', 'Noon sync', 'Morning standup']
    );

    // 12. AI Chat History persistence & clear
    const historyRes = await app.inject({
      method: 'GET',
      url: '/api/ai/chat/history',
      headers: authHeaders,
    });
    assert.equal(historyRes.statusCode, 200);
    const historyItems = historyRes.json().items;
    // 3 chat calls above (LOG_WORK, QUERY, 0-match QUERY) -> 6 messages (user + assistant each)
    assert.equal(historyItems.length, 6);
    assert.equal(historyItems[0].role, 'user');
    assert.equal(historyItems[1].role, 'assistant');
    assert.ok(historyItems[0].created_at);

    const clearRes = await app.inject({
      method: 'DELETE',
      url: '/api/ai/chat/history',
      headers: authHeaders,
    });
    assert.equal(clearRes.statusCode, 200);
    assert.equal(clearRes.json().cleared, true);

    const afterClearRes = await app.inject({
      method: 'GET',
      url: '/api/ai/chat/history',
      headers: authHeaders,
    });
    assert.equal(afterClearRes.json().items.length, 0);

    // 13. Weekly Digest service saves summary into weekly_digests table (instead of .txt)
    const { runWeeklyDigest, listWeeklyDigests } = await import('../src/services/weeklyDigestService.js');
    const digestResult = await runWeeklyDigest({
      sinceDays: 30,
      syncFirst: false,
      sendTelegram: false,
      aiClient: {
        models: {
          async generateContent() {
            return { text: '📊 สรุปความคืบหน้าประจำสัปดาห์\n1. SCMS Backend\n- ทดสอบระบบ' };
          },
        },
      },
    });
    assert.equal(digestResult.skipped, false);
    assert.ok(digestResult.item_count >= 1);
    assert.ok(digestResult.digest.id);
    const digests = listWeeklyDigests(5);
    assert.equal(digests.length, 1);
    assert.ok(digests[0].summary_text.includes('สรุปความคืบหน้าประจำสัปดาห์'));

    // 14. In-App Notification & FCM Token endpoints
    const fcmRegRes = await app.inject({
      method: 'POST',
      url: '/api/notifications/fcm-token',
      headers: authHeaders,
      payload: { token: 'sample-fcm-token-1234567890', device_label: 'iPhone PWA' },
    });
    assert.equal(fcmRegRes.statusCode, 200);
    assert.equal(fcmRegRes.json().ok, true);

    const notifListRes = await app.inject({
      method: 'GET',
      url: '/api/notifications',
      headers: authHeaders,
    });
    assert.equal(notifListRes.statusCode, 200);
    assert.equal(notifListRes.json().items.length, 1);
    assert.equal(notifListRes.json().unread_count, 1);
    assert.equal(notifListRes.json().registered_devices, 1);

    const notifId = notifListRes.json().items[0].id;
    const readRes = await app.inject({
      method: 'POST',
      url: `/api/notifications/${notifId}/read`,
      headers: authHeaders,
    });
    assert.equal(readRes.statusCode, 200);

    const afterReadRes = await app.inject({
      method: 'GET',
      url: '/api/notifications',
      headers: authHeaders,
    });
    assert.equal(afterReadRes.json().unread_count, 0);

    // 15. External Relay & Grafana AI Webhook endpoints
    process.env.WEBHOOK_API_KEY = 'test-webhook-secret-key';
    const { env } = await import('../src/config/env.js');
    env.webhookApiKey = 'test-webhook-secret-key';

    const unauthWebhookRes = await app.inject({
      method: 'POST',
      url: '/api/webhooks/notify',
      payload: { title: 'EQM Daily', message: 'Test' },
    });
    assert.equal(unauthWebhookRes.statusCode, 401);

    const relayRes = await app.inject({
      method: 'POST',
      url: '/api/webhooks/notify',
      headers: { 'x-webhook-key': 'test-webhook-secret-key' },
      payload: {
        title: 'EQM Performance Digest',
        message: 'CPU 12%, P95 45ms, All healthy',
        source: 'eqm-cron',
      },
    });
    assert.equal(relayRes.statusCode, 200);
    assert.equal(relayRes.json().ok, true);
    assert.equal(relayRes.json().notification.full_content, 'CPU 12%, P95 45ms, All healthy');

    const grafanaRes = await app.inject({
      method: 'POST',
      url: '/api/webhooks/grafana',
      headers: { authorization: 'Bearer test-webhook-secret-key' },
      payload: {
        status: 'firing',
        commonLabels: { alertname: 'HighErrorRate', service: 'scms-api' },
        alerts: [
          {
            status: 'firing',
            labels: { severity: 'critical' },
            annotations: { summary: 'HTTP 500 > 5% in last 5m' },
          },
        ],
      },
    });
    assert.equal(grafanaRes.statusCode, 200);
    assert.equal(grafanaRes.json().ok, true);
    assert.equal(grafanaRes.json().analyzed_by_ai, true);
    assert.ok(grafanaRes.json().notification.title.includes('HighErrorRate'));
  } finally {
    await app.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Legacy database without work_time column migrates cleanly', async () => {
  const Database = (await import('better-sqlite3')).default;
  const { initDatabase } = await import('../src/db/index.js');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'worklog-hub-legacy-'));
  const dbPath = path.join(tmpDir, 'legacy.db');

  try {
    const legacyDb = new Database(dbPath);
    legacyDb.exec(`
      CREATE TABLE work_items (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        project_id INTEGER,
        work_date TEXT NOT NULL,
        source_type TEXT NOT NULL,
        source_ref TEXT NOT NULL UNIQUE,
        category_id INTEGER NOT NULL,
        title TEXT NOT NULL,
        summary TEXT,
        technical_detail TEXT,
        status TEXT NOT NULL DEFAULT 'done',
        is_pinned INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
    `);
    legacyDb.close();

    const migrated = initDatabase(dbPath);
    const cols = migrated.prepare('PRAGMA table_info(work_items)').all();
    assert.ok(cols.some((c) => c.name === 'work_time'));
    migrated.close();
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Analytics Overview & Hybrid Work Calendar (Option C, 7-working-day cap)', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'worklog-analytics-test-'));
  const dbPath = path.join(tmpDir, 'analytics.db');
  const app = await buildApp({ dbPath, logger: false });

  try {
    const loginRes = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { username: 'admin', password: process.env.AUTH_PASSWORD || 'admin1234' },
    });
    const { token } = loginRes.json();
    const authHeaders = { authorization: `Bearer ${token}` };

    const proj = (
      await app.inject({
        method: 'POST',
        url: '/api/projects',
        headers: authHeaders,
        payload: { name: 'Sales Portal', slug: 'sales-portal', color: '#10B981' },
      })
    ).json();

    // Friday Nov 6, 2026: previous work item
    await app.inject({
      method: 'POST',
      url: '/api/work-items',
      headers: authHeaders,
      payload: {
        project_id: proj.id,
        work_date: '2026-11-06',
        category_name: 'feature',
        title: 'Setup Sales DB',
      },
    });

    // Wednesday Nov 11, 2026: no started_date -> Auto-Span should cover Mon Nov 9, Tue Nov 10, Wed Nov 11 (skipping Sat 7 & Sun 8)
    const autoItem = (
      await app.inject({
        method: 'POST',
        url: '/api/work-items',
        headers: authHeaders,
        payload: {
          project_id: proj.id,
          work_date: '2026-11-11',
          category_name: 'feature',
          title: 'สร้างเมนูขาย',
        },
      })
    ).json().item;

    // Thursday Nov 26, 2026: 11 working days after Nov 11 -> must be capped at 7 working days (Nov 18..26 skipping Sat 21 & Sun 22)
    await app.inject({
      method: 'POST',
      url: '/api/work-items',
      headers: authHeaders,
      payload: {
        project_id: proj.id,
        work_date: '2026-11-26',
        category_name: 'bugfix',
        title: 'Long gap task capped at 7 working days',
      },
    });

    // Test calendar with auto_span=true
    const calOn = (
      await app.inject({
        method: 'GET',
        url: '/api/analytics/calendar?month=2026-11&auto_span=true&max_span_days=7',
        headers: authHeaders,
      })
    ).json();

    const salesItem = calOn.items.find((i) => i.id === autoItem.id);
    assert.equal(salesItem.span_mode, 'estimated');
    assert.equal(salesItem.effective_start, '2026-11-09');
    assert.equal(salesItem.effective_end, '2026-11-11');
    assert.equal(salesItem.working_days_count, 3);

    const cappedItem = calOn.items.find((i) => i.title === 'Long gap task capped at 7 working days');
    assert.equal(cappedItem.span_mode, 'estimated');
    assert.equal(cappedItem.working_days_count, 7);

    // Explicit started_date override
    await app.inject({
      method: 'PATCH',
      url: `/api/work-items/${autoItem.id}`,
      headers: authHeaders,
      payload: { started_date: '2026-11-10' },
    });

    const calExplicit = (
      await app.inject({
        method: 'GET',
        url: '/api/analytics/calendar?month=2026-11&auto_span=true&max_span_days=7',
        headers: authHeaders,
      })
    ).json();
    const updatedSales = calExplicit.items.find((i) => i.id === autoItem.id);
    assert.equal(updatedSales.span_mode, 'explicit');
    assert.equal(updatedSales.effective_start, '2026-11-10');
    assert.equal(updatedSales.working_days_count, 2);

    // Overview KPIs & Heatmap
    const ov = (
      await app.inject({
        method: 'GET',
        url: '/api/analytics/overview?start_date=2026-11-01&end_date=2026-11-30',
        headers: authHeaders,
      })
    ).json();
    assert.equal(ov.kpis.total_items, 3);
    assert.equal(ov.kpis.active_days, 3);
    assert.equal(ov.by_project[0].project_name, 'Sales Portal');
    assert.ok(Array.isArray(ov.heatmap) && ov.heatmap.length >= 180);
  } finally {
    await app.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('On-Demand Commit Risk Review caches result and respects force re-run', async () => {
  const { analyzeCommitRisk, getCommitRiskReview, updateCommitRiskChecklist, getFilePriority, isIgnoredDiffFile } = await import(
    '../src/services/commitRiskService.js'
  );

  // Priority & ignore helpers
  assert.equal(getFilePriority('backend/src/routes/auth.js'), 1);
  assert.equal(getFilePriority('kubernetes/deployment.yaml'), 1);
  assert.equal(getFilePriority('frontend/src/pages/DashboardPage.tsx'), 2);
  assert.equal(getFilePriority('README.md'), 3);
  assert.equal(isIgnoredDiffFile('frontend/package-lock.json'), true);
  assert.equal(isIgnoredDiffFile('backend/src/services/authService.js'), false);

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'worklog-risk-test-'));
  const dbPath = path.join(tmpDir, 'risk.db');
  const localRepoPath = createLocalGitRepo(tmpDir);
  const app = await buildApp({ dbPath, logger: false });

  try {
    const loginRes = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { username: 'admin', password: process.env.AUTH_PASSWORD || 'admin1234' },
    });
    const { token } = loginRes.json();
    const authHeaders = { authorization: `Bearer ${token}` };

    const proj = (
      await app.inject({
        method: 'POST',
        url: '/api/projects',
        headers: authHeaders,
        payload: { name: 'Risk Demo', slug: 'risk-demo', color: '#6366F1' },
      })
    ).json();

    const repo = (
      await app.inject({
        method: 'POST',
        url: '/api/repositories',
        headers: authHeaders,
        payload: {
          project_id: proj.id,
          name: 'Risk Repo',
          repo_url: localRepoPath,
          branch: 'main',
          auth_type: 'none',
          author_emails: 'annop@company.local',
        },
      })
    ).json();

    await app.inject({
      method: 'POST',
      url: `/api/repositories/${repo.id}/sync`,
      headers: authHeaders,
      payload: { since_days: 30 },
    });

    const items = (
      await app.inject({ method: 'GET', url: '/api/work-items?source_type=git', headers: authHeaders })
    ).json().items;
    assert.ok(items.length >= 1);
    const target = items[0];

    let mockCalls = 0;
    const mockAi = {
      models: {
        async generateContent() {
          mockCalls += 1;
          return {
            text: JSON.stringify({
              risk_level: 'MEDIUM',
              summary: 'แก้ไข logic วันที่และเพิ่ม endpoint ใหม่ ควรทดสอบ timezone',
              findings: [
                {
                  severity: 'MEDIUM',
                  category: 'edge_case',
                  certainty: 'confirmed_from_diff',
                  file_path: 'fix.js',
                  title: 'ตรวจสอบ edge case การกรองวันที่',
                  detail: 'หากส่งวันที่ว่างอาจต้องมีค่า fallback',
                  suggestion: 'เพิ่มการตรวจค่า null ก่อนแปลงวันที่',
                },
              ],
              deploy_checklist: ['ทดสอบการกรองวันที่บนหน้าเว็บหลัง Deploy'],
            }),
          };
        },
      },
    };

    const first = await analyzeCommitRisk(target.id, { aiClient: mockAi });
    assert.equal(first.risk_level, 'MEDIUM');
    assert.equal(first.cached, false);
    assert.equal(mockCalls, 1);

    // Second call without force must return cached DB record without calling Gemini again
    const second = await analyzeCommitRisk(target.id, { aiClient: mockAi });
    assert.equal(second.cached, true);
    assert.equal(mockCalls, 1);

    // Persist checked checklist item
    const updatedChecklist = updateCommitRiskChecklist(target.id, [0, 99]);
    assert.deepEqual(updatedChecklist.checked_checklist, [0]);
    assert.deepEqual(getCommitRiskReview(target.id).checked_checklist, [0]);

    // Force re-run calls Gemini again and resets checklist state
    const third = await analyzeCommitRisk(target.id, { force: true, aiClient: mockAi });
    assert.equal(third.cached, false);
    assert.equal(mockCalls, 2);
    assert.deepEqual(third.checked_checklist, []);

    const fetched = getCommitRiskReview(target.id);
    assert.equal(fetched.risk_level, 'MEDIUM');
  } finally {
    await app.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('AI Usage tracking calculates cost accurately and summarizes logs', async () => {
  const { calculateCostUsd, recordAiUsage, getAiUsageSummary, clearAiUsageLogs } = await import(
    '../src/services/aiUsageService.js'
  );

  // Verify pricing math (gemini-2.5-flash-lite: $0.10/1M in, $0.40/1M out+think)
  const cost = calculateCostUsd('gemini-2.5-flash-lite', {
    prompt_tokens: 1_000_000,
    output_tokens: 500_000,
    thoughts_tokens: 500_000,
    cached_tokens: 0,
  });
  assert.equal(cost, 0.5);

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'worklog-usage-test-'));
  const dbPath = path.join(tmpDir, 'usage.db');
  const app = await buildApp({ dbPath, logger: false });

  try {
    recordAiUsage({
      feature: 'ai_chat',
      step: 'synthesize',
      model: 'gemini-3.6-flash',
      status: 'success',
      duration_ms: 1250,
      response: {
        usageMetadata: {
          promptTokenCount: 2000,
          candidatesTokenCount: 500,
          thoughtsTokenCount: 100,
          totalTokenCount: 2600,
        },
      },
    });

    const summary = getAiUsageSummary({ days: 30 });
    assert.equal(summary.kpis.total_requests, 1);
    assert.equal(summary.kpis.total_tokens, 2600);
    assert.ok(summary.kpis.estimated_cost_usd > 0);
    assert.equal(summary.by_feature[0].feature, 'ai_chat');

    clearAiUsageLogs();
    assert.equal(getAiUsageSummary({ days: 30 }).kpis.total_requests, 0);
  } finally {
    await app.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('AI Gateway Proxy authenticates key, forwards Base64 payload, logs usage, and enforces budget', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'worklog-gateway-test-'));
  const dbPath = path.join(tmpDir, 'gateway.db');
  const prevApiKey = process.env.GEMINI_API_KEY;
  process.env.GEMINI_API_KEY = 'real-upstream-gemini-key-for-test';

  let capturedUrl = '';
  let capturedHeaderKey = '';
  let capturedBody = null;
  const mockFetch = async (url, init) => {
    capturedUrl = String(url);
    capturedHeaderKey = init.headers['x-goog-api-key'];
    capturedBody = JSON.parse(init.body);
    return new Response(
      JSON.stringify({
        candidates: [{ content: { parts: [{ text: 'ป้ายแดง 1234' }] } }],
        usageMetadata: { promptTokenCount: 1500, candidatesTokenCount: 50, totalTokenCount: 1550 },
        modelVersion: 'gemini-3.6-flash',
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  };

  const app = await buildApp({ dbPath, proxyFetch: mockFetch, logger: false });

  try {
    const loginRes = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { username: 'admin', password: process.env.AUTH_PASSWORD || 'admin1234' },
    });
    const { token } = loginRes.json();
    const authHeaders = { authorization: `Bearer ${token}` };

    const keyRes = await app.inject({
      method: 'POST',
      url: '/api/ai-gateway/keys',
      headers: authHeaders,
      payload: { name: 'red-plate-api', monthly_budget_usd: 10 },
    });
    assert.equal(keyRes.statusCode, 201);
    const createdKey = keyRes.json();
    assert.ok(createdKey.raw_key.startsWith('wl_gw_'));

    const badRes = await app.inject({
      method: 'POST',
      url: '/api/ai-proxy/v1beta/models/gemini-3.6-flash:generateContent',
      headers: { 'x-goog-api-key': 'invalid-key' },
      payload: { contents: [] },
    });
    assert.equal(badRes.statusCode, 401);

    const okRes = await app.inject({
      method: 'POST',
      url: `/api/ai-proxy/v1beta/models/gemini-3.6-flash:generateContent?key=${createdKey.raw_key}`,
      payload: {
        contents: [
          {
            parts: [
              { text: 'อ่านป้ายทะเบียน' },
              { inlineData: { mimeType: 'image/jpeg', data: 'aGVsbG8=' } },
            ],
          },
        ],
      },
    });
    assert.equal(okRes.statusCode, 200);
    assert.equal(okRes.json().candidates[0].content.parts[0].text, 'ป้ายแดง 1234');
    assert.ok(!capturedUrl.includes(createdKey.raw_key));
    assert.ok(capturedUrl.endsWith('/v1beta/models/gemini-3.6-flash:generateContent'));
    assert.equal(capturedHeaderKey, 'real-upstream-gemini-key-for-test');
    assert.equal(capturedBody.contents[0].parts[1].inlineData.data, 'aGVsbG8=');

    const usageRes = (
      await app.inject({ method: 'GET', url: '/api/ai/usage?feature=ai_gateway', headers: authHeaders })
    ).json();
    assert.equal(usageRes.kpis.total_requests, 1);
    assert.equal(usageRes.kpis.total_tokens, 1550);
    assert.equal(usageRes.logs[0].step, 'red-plate-api');

    await app.inject({
      method: 'PATCH',
      url: `/api/ai-gateway/keys/${createdKey.id}`,
      headers: authHeaders,
      payload: { monthly_budget_usd: 0.0001 },
    });
    const overRes = await app.inject({
      method: 'POST',
      url: '/api/ai-proxy/v1beta/models/gemini-3.6-flash:generateContent',
      headers: { 'x-goog-api-key': createdKey.raw_key },
      payload: { contents: [] },
    });
    assert.equal(overRes.statusCode, 429);
  } finally {
    if (prevApiKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = prevApiKey;
    await app.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

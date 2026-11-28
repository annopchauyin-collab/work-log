import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { initDatabase, getDb } from '../src/db/index.js';
import { splitTelegramMessage } from '../src/services/weeklyDigestService.js';
import {
  addDailyLogNote,
  analyzeLokiLogs,
  buildDailyLokiMessage,
  getBangkokDayRangeNs,
  getDailyLokiSummary,
  listDailyLogNotes,
  runDailyEqmLokiSummary,
} from '../src/services/eqmLokiSummaryService.js';

function makeLokiStream(entries) {
  return [
    {
      stream: { container: 'eqm-app' },
      values: entries.map((obj, idx) => [String(1700000000000000000 + idx), JSON.stringify(obj)]),
    },
  ];
}

describe('EQM Loki Daily Summary', () => {
  beforeEach(() => {
    initDatabase(':memory:');
  });

  it('splits long Telegram messages cleanly on newline boundaries', () => {
    const short = splitTelegramMessage('hello world', 4000);
    assert.deepEqual(short, ['hello world']);

    const lines = Array.from({ length: 100 }, (_, i) => `Line ${i + 1}: ${'x'.repeat(60)}`).join('\n');
    const chunks = splitTelegramMessage(lines, 1000);
    assert.ok(chunks.length > 1);
    for (const c of chunks) {
      assert.ok(c.length <= 1000);
    }
  });

  it('computes exact Asia/Bangkok day range in nanoseconds', () => {
    const { startNs, endNs } = getBangkokDayRangeNs('2026-11-28');
    const expectedStart = BigInt(Date.parse('2026-11-28T00:00:00+07:00')) * 1_000_000n;
    const expectedEnd = BigInt(Date.parse('2026-11-28T23:59:59+07:00')) * 1_000_000n;
    assert.equal(startNs, expectedStart.toString());
    assert.equal(endNs, expectedEnd.toString());
    assert.throws(() => getBangkokDayRangeNs('28-11-2026'));
  });

  it('analyzes Loki logs into display stats and AI diagnostic context accurately', () => {
    const results = makeLokiStream([
      {
        datetime: '2026-11-28 09:15:00',
        method: 'GET',
        path: '/api/items',
        controller_action: 'Items::index',
        status_code: 200,
        response_time_ms: 120.5,
        memory_usage_mb: 16.5,
        response_size_byte: 524288,
        user_id: 'u001',
        client_ip: '10.0.0.1',
        trace_id: 't1',
      },
      {
        datetime: '2026-11-28 09:20:00',
        method: 'POST',
        path: '/api/pledge/save',
        controller_action: 'Pledge::save',
        status_code: 200,
        response_time_ms: 2350.0,
        memory_usage_mb: 32.0,
        response_size_byte: 524288,
        user_id: 'u001',
        client_ip: '10.0.0.1',
        trace_id: 't2',
      },
      {
        datetime: '2026-11-28 14:05:12',
        method: 'GET',
        path: '/api/missing',
        status_code: 404,
        response_time_ms: 50,
        memory_usage_mb: 12.0,
        response_size_byte: 1024,
        user_id: 'u002',
        client_ip: '10.0.0.2',
        trace_id: 't3',
      },
      {
        datetime: '2026-11-28 14:10:00',
        method: 'POST',
        path: '/api/pledge/cancel',
        controller_action: 'Pledge::cancel',
        status_code: 500,
        response_time_ms: 1400,
        memory_usage_mb: 28.0,
        response_size_byte: 2048,
        user_id: '',
        client_ip: '10.0.0.3',
        trace_id: 't4',
      },
      {
        level: 'ERROR',
        message: 'SQLSTATE[42000]: Syntax error near WHERE',
        path: '/api/pledge/cancel',
        controller_action: 'Pledge::cancel',
        trace_id: 't4',
      },
      {
        level: 'ERROR',
        message: 'SQLSTATE[42000]:   Syntax error near WHERE',
        path: '/api/pledge/cancel',
        controller_action: 'Pledge::cancel',
        trace_id: 't5',
      },
    ]);

    const { display, ai_context } = analyzeLokiLogs(results, '2026-11-28');

    assert.equal(display.total_requests, 4);
    assert.deepEqual(display.status_counts, { '2xx': 2, '3xx': 0, '4xx': 1, '5xx': 1, other: 0 });
    assert.equal(display.success_rate, 50);
    assert.equal(display.unique_users_count, 2);
    assert.equal(display.unique_ips_count, 3);
    assert.equal(display.slow_requests_1s, 2);
    assert.equal(display.slow_requests_2s, 1);
    assert.equal(display.max_response_ms, 2350);
    assert.equal(display.server_error_count, 1);
    assert.equal(display.server_errors[0].user_id, 'guest');
    assert.equal(display.system_error_logs, 2);
    assert.equal(display.system_error_samples.length, 1);
    assert.equal(display.system_error_samples[0].count, 2);
    assert.equal(ai_context.overview.date, '2026-11-28');
    assert.equal(ai_context.slow_endpoints_grouped.length, 2);
    assert.ok(ai_context.hourly_trends['09:00']);
    assert.ok(ai_context.hourly_trends['14:00']);

    const message = buildDailyLokiMessage(
      '2026-11-28',
      display,
      '• ภาพรวมสุขภาพระบบ: พบ 5xx 1 ครั้ง',
      [{ message: 'Pledge::cancel แก้ไขแล้ว', created_by: 'Dev' }],
      '2026-11-28 18:30:00'
    );
    assert.match(message, /⚠️ \[พบข้อผิดพลาด\]/);
    assert.match(message, /📌 บันทึกการแก้ไข\/ตรวจสอบจากทีมงาน:/);
    assert.match(message, /Pledge::cancel แก้ไขแล้ว \(โดย: Dev\)/);
    assert.match(message, /🤖 วิเคราะห์และคำแนะนำจาก AI:/);
    assert.match(message, /⏰ สร้างสรุปเมื่อ: 2026-11-28 18:30:00/);
  });

  it('runs end-to-end summary with model fallback, records AI token usage, and creates notification', async () => {
    addDailyLogNote({
      log_date: '2026-11-28',
      message: 'ตรวจสอบ Pledge::save เรียบร้อยแล้ว',
      created_by: 'Annop',
    });
    const notes = listDailyLogNotes('2026-11-28');
    assert.equal(notes.length, 1);

    const lokiPayload = {
      status: 'success',
      data: {
        result: makeLokiStream([
          {
            datetime: '2026-11-28 10:00:00',
            method: 'GET',
            path: '/dashboard',
            controller_action: 'Dashboard::index',
            status_code: 200,
            response_time_ms: 85,
            memory_usage_mb: 14,
            response_size_byte: 4096,
            user_id: 'emp01',
            client_ip: '192.168.1.10',
            trace_id: 'tr-100',
          },
        ]),
      },
    };

    const mockFetch = async () => ({
      status: 200,
      ok: true,
      json: async () => lokiPayload,
      text: async () => JSON.stringify(lokiPayload),
    });

    let callCount = 0;
    const mockAiClient = {
      models: {
        generateContent: async ({ model }) => {
          callCount++;
          if (callCount === 1) {
            throw new Error(`Model ${model} overloaded`);
          }
          return {
            modelVersion: model,
            text: '• ภาพรวมสุขภาพระบบ: ปกติดี 100%\n• ประสิทธิภาพ: ตอบสนองไว 85ms\n• ข้อเสนอแนะ: เฝ้าระวังต่อเนื่อง',
            usageMetadata: {
              promptTokenCount: 450,
              candidatesTokenCount: 120,
              thoughtsTokenCount: 30,
              cachedContentTokenCount: 0,
              totalTokenCount: 600,
            },
          };
        },
      },
    };

    const res = await runDailyEqmLokiSummary({
      date: '2026-11-28',
      sendTelegram: false,
      sendFcm: false,
      aiClient: mockAiClient,
      fetchImpl: mockFetch,
    });

    assert.equal(res.status, true);
    assert.equal(res.stats.total_requests, 1);
    assert.ok(res.ai_insight.includes('ภาพรวมสุขภาพระบบ'));
    assert.equal(res.usage.total_tokens, 600);
    assert.equal(res.notification.type, 'eqm_loki_daily');
    assert.equal(res.notification.ref_type, 'eqm-cron');

    const db = getDb();
    const usageRows = db
      .prepare("SELECT * FROM ai_usage_logs WHERE feature = 'eqm_loki_daily' ORDER BY id ASC")
      .all();
    assert.equal(usageRows.length, 2);
    assert.equal(usageRows[0].status, 'error');
    assert.equal(usageRows[1].status, 'success');
    assert.equal(usageRows[1].prompt_tokens, 450);
    assert.equal(usageRows[1].output_tokens, 120);
    assert.equal(usageRows[1].thoughts_tokens, 30);
    assert.equal(usageRows[1].total_tokens, 600);
    assert.ok(usageRows[1].estimated_cost_usd > 0);
  });

  it('handles empty Loki logs and HTTP errors gracefully', async () => {
    const emptyRes = await getDailyLokiSummary('2026-11-28', {
      fetchImpl: async () => ({
        status: 200,
        json: async () => ({ data: { result: [] } }),
      }),
    });
    assert.equal(emptyRes.status, true);
    assert.match(emptyRes.message, /ไม่พบข้อมูล Log ในระบบสำหรับวันนี้/);

    const errRes = await getDailyLokiSummary('2026-11-28', {
      fetchImpl: async () => ({
        status: 502,
      }),
    });
    assert.equal(errRes.status, false);
    assert.match(errRes.message, /HTTP 502/);
  });
});

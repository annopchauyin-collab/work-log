import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { initDatabase } from '../src/db/index.js';
import {
  analyzeOsLokiLogs,
  buildOsLokiMessage,
  classifySudoCommand,
  runDailyOsLokiSummary,
  sanitizeCommand,
} from '../src/services/osLokiSummaryService.js';

describe('OS Loki Daily Summary', () => {
  beforeEach(() => {
    initDatabase(':memory:');
  });

  it('sanitizes secrets and classifies sudo commands into change vs read_only', () => {
    const masked = sanitizeCommand('/usr/local/bin/deploy.sh --token=abc12345 PASSWORD=mysecret');
    assert.equal(masked, '/usr/local/bin/deploy.sh --token=*** PASSWORD=***');

    assert.equal(classifySudoCommand('/usr/bin/bash /home/doz/gl-web/scripts/auto_deploy_k3s.sh --force'), 'change');
    assert.equal(classifySudoCommand('/usr/local/bin/k3s kubectl logs -n tj-apps -l app=gl-web --tail=40'), 'read_only');
    assert.equal(classifySudoCommand('systemctl restart nginx'), 'change');
  });

  it('filters noise and extracts sudo, ssh, critical errors, and kauditd stats', () => {
    const baseNs = 1796870600000000000n;
    const streams = [
      {
        stream: { job: 'os-logs', node: 'server-docker', syslog_identifier: 'systemd-networkd' },
        values: [
          [String(baseNs), 'Interface "vethf43fb1d5" not found.'],
          [String(baseNs + 1000n), 'New session \'59\' of user \'doz\' with class \'manager\' and type \'unspecified\'.'],
          [String(baseNs + 2000n), 'Removed session 59.'],
        ],
      },
      {
        stream: { job: 'os-logs', node: 'server-docker', syslog_identifier: 'sudo' },
        values: [
          [String(baseNs + 3000n), 'doz :  PWD=/home/doz ; USER=root ; COMMAND=/usr/bin/bash /home/doz/gl-web/scripts/auto_deploy_k3s.sh --force'],
          [String(baseNs + 4000n), 'doz :  PWD=/home/doz ; USER=root ; COMMAND=/usr/local/bin/k3s kubectl logs -n tj-apps -l app=gl-web --tail=40'],
        ],
      },
      {
        stream: { job: 'os-logs', node: 'server-docker', syslog_identifier: 'sshd' },
        values: [
          [String(baseNs + 5000n), 'Accepted password for doz from 192.168.1.69 port 1898 ssh2'],
          // 6 failed logins within 5 minutes -> brute force alert
          ...Array.from({ length: 6 }, (_, i) => [
            String(baseNs + BigInt((10 + i) * 1_000_000_000)),
            'Failed password for invalid user admin from 203.0.113.50 port 5555 ssh2',
          ]),
        ],
      },
      {
        stream: { job: 'os-logs', node: 'server-docker', level: 'err', unit: 'docker.service' },
        values: [
          [String(baseNs + 20_000_000_000n), 'Out of memory: Killed process 1234 (node)'],
        ],
      },
      {
        stream: { job: 'os-logs', node: 'server-docker', syslog_identifier: 'kernel' },
        values: [
          [String(baseNs + 30_000_000_000n), 'kauditd_printk_skb: 26 callbacks suppressed'],
        ],
      },
    ];

    const { display, ai_context } = analyzeOsLokiLogs(streams);
    assert.equal(display.total_raw_lines, 14);
    assert.equal(display.noise_filtered_lines, 3);
    assert.equal(display.sudo_change_count, 1);
    assert.equal(display.sudo_readonly_count, 1);
    assert.equal(display.ssh_success_count, 1);
    assert.equal(display.ssh_password_count, 1);
    assert.equal(display.ssh_failed_count, 6);
    assert.equal(display.ssh_max_fails_5m, 6);
    assert.equal(ai_context.security_ssh.brute_force_alert, true);
    assert.equal(display.critical_error_count, 1);
    assert.equal(display.kauditd_suppressed_callbacks, 26);

    const msg = buildOsLokiMessage('2026-12-10', display, '🟢 server-docker พบจุดเฝ้าระวัง SSH');
    assert.match(msg, /🚨 \[พบจุดเฝ้าระวัง\]/);
    assert.match(msg, /auto_deploy_k3s\.sh --force/);
  });

  it('runs daily OS Loki summary end-to-end with mocked Loki and AI client', async () => {
    const mockFetch = async () => ({
      status: 200,
      json: async () => ({
        data: {
          result: [
            {
              stream: { job: 'os-logs', node: 'server-docker', syslog_identifier: 'sudo' },
              values: [
                ['1796870788195000000', 'doz : PWD=/home/doz ; USER=root ; COMMAND=/usr/bin/bash /home/doz/gl-web/scripts/auto_deploy_k3s.sh --force'],
              ],
            },
          ],
        },
      }),
    });

    const mockAiClient = {
      models: {
        generateContent: async () => ({
          modelVersion: 'gemini-mock',
          text: '🟢 server-docker ปกติ • Deploy 1 ครั้ง • ไม่พบ Error',
          usageMetadata: { promptTokenCount: 100, candidatesTokenCount: 30, totalTokenCount: 130 },
        }),
      },
    };

    const res = await runDailyOsLokiSummary({
      date: '2026-12-10',
      sendFcm: false,
      aiClient: mockAiClient,
      fetchImpl: mockFetch,
    });

    assert.equal(res.status, true);
    assert.equal(res.stats.sudo_change_count, 1);
    assert.ok(res.notification.id > 0);
    assert.equal(res.notification.type, 'os_loki_daily');
  });
});

import { GoogleGenAI } from '@google/genai';
import { env } from '../config/env.js';
import { recordAiUsage } from './aiUsageService.js';
import {
  getBangkokDateIso,
  getBangkokDateTime,
  getBangkokDayRangeNs,
} from './eqmLokiSummaryService.js';
import {
  createAppNotification,
  isChannelEnabled,
  sendFcmPush,
} from './notificationService.js';

const DEFAULT_OS_LOKI_QUERY = '{job="os-logs"}';
const CRITICAL_LEVELS = new Set(['err', 'crit', 'alert', 'emerg']);

const NOISE_PATTERNS = [
  /^Interface "veth[0-9a-f]+" not found\.$/i,
  /^New session '\d+' of user '[^']+' with class/i,
  /^Removed session \d+\.$/i,
  /^Session \d+ logged out\. Waiting for processes to exit\.$/i,
  /^pam_unix\((?:sshd|sudo):session\): session (?:opened|closed) for user/i,
  /^Client information is recent, not refreshing\.$/i,
];

const CHANGE_CMD_RE =
  /(?:^|\/|\s)(?:systemctl\s+(?:start|stop|restart|reload|enable|disable|mask)|apt(?:-get)?\s+(?:install|upgrade|dist-upgrade|remove|purge)|dpkg\s+-[ipr]|chmod|chown|usermod|useradd|userdel|groupmod|passwd|visudo|ufw|iptables|nft|vi|vim|nano|tee|sed\s+-i|cp\s|mv\s|rm\s|mkdir|ln\s|kubectl\s+(?:apply|delete|patch|edit|replace|scale|rollout|create|set)|k3s\s+kubectl\s+(?:apply|delete|patch|edit|replace|scale|rollout|create|set)|docker\s+(?:run|stop|rm|compose|build|restart|up|down)|helm\s+(?:install|upgrade|uninstall)|auto_deploy[^\s]*)/i;

const READONLY_CMD_RE =
  /(?:^|\/|\s)(?:kubectl\s+(?:logs|get|describe|top|explain)|k3s\s+kubectl\s+(?:logs|get|describe|top|explain)|journalctl|systemctl\s+status|cat\s|tail\s|head\s|less\s|ls\s|ps\s|df\s|free\s|uptime|whoami|id\s)/i;

const AI_SYSTEM_INSTRUCTION = `คุณคือ Senior Linux SRE & Security Auditor
หน้าที่ของคุณคือวิเคราะห์สถิติและสรุปเหตุการณ์ประจำวันจาก OS Logs (journald) เพื่อส่งแจ้งเตือนให้ผู้ดูแลระบบ

กฎการตอบ:
1. ตอบเป็นภาษาไทย กระชับ ตรงประเด็น ความยาวรวมไม่เกิน 900 ตัวอักษร
2. ห้ามใช้ตาราง Markdown และห้ามใช้เครื่องหมาย ** หรือ ### ให้ใช้แค่ Bullet (•) และ Emoji เท่านั้น
3. บรรทัดแรกต้องเป็นสรุปสถานะรวมสั้นๆ ไม่เกิน 140 ตัวอักษร (เพื่อใช้แสดงบนแจ้งเตือนมือถือ FCM) เช่น "🟢 server-docker ปกติ • แก้ไข/Deploy 2 ครั้ง • SSH สำเร็จ 4 ครั้ง • ไม่พบ Error วิกฤต"
4. แบ่งรายละเอียดต่อจากบรรทัดแรกเป็น 4 หัวข้อสั้นๆ:
   • การเปลี่ยนแปลงและ Deploy: สรุปคำสั่ง sudo ที่แก้ไขระบบ/deploy, การ restart service หรือติดตั้ง package (แยกออกจากคำสั่งดู log)
   • ความปลอดภัย (SSH & Sudo): สรุปการ login (IP/User/วิธี auth), การใช้รหัสผ่านผิด หรือสัญญาณ brute-force
   • สุขภาพระบบและ Pipeline: สรุป Error ระดับ err ขึ้นไป, OOM/Disk/Service crash และสถานะ kauditd suppressed (ถ้ามี)
   • ข้อเสนอแนะเชิงรุก: แนะนำสิ่งที่ควรตรวจสอบหรือปรับปรุงตามมาตรฐาน (เช่น เปลี่ยนจาก password auth เป็น SSH key หากพบ Accepted password)`;

function isNoiseLine(line) {
  const trimmed = String(line || '').trim();
  if (!trimmed) return true;
  return NOISE_PATTERNS.some((re) => re.test(trimmed));
}

export function sanitizeCommand(cmd) {
  return String(cmd || '')
    .replace(/(--?(?:token|password|passwd|secret|api[-_]?key|auth)=)([^\s'"]+)/gi, '$1***')
    .replace(/(--?(?:token|password|passwd|secret|api[-_]?key)\s+)([^\s'"]+)/gi, '$1***')
    .replace(/([A-Z0-9_]*(?:PASSWORD|SECRET|TOKEN|API_KEY)=)([^\s'"]+)/g, '$1***')
    .trim();
}

export function classifySudoCommand(cmd) {
  const clean = String(cmd || '').trim();
  if (CHANGE_CMD_RE.test(clean)) return 'change';
  if (READONLY_CMD_RE.test(clean)) return 'read_only';
  // Scripts executed with sudo (e.g. /usr/bin/bash /path/to/script.sh) are treated as change/action
  if (/(?:bash|sh|python3?)\s+\S+\.(?:sh|py)/i.test(clean)) return 'change';
  return 'other';
}

function normalizeErrorText(line) {
  return String(line || '')
    .replace(/\b\d{1,3}(?:\.\d{1,3}){3}\b/g, '<IP>')
    .replace(/\bport \d+\b/gi, 'port <PORT>')
    .replace(/\bpid[= ]\d+\b/gi, 'pid=<PID>')
    .replace(/\b0x[0-9a-f]+\b/gi, '<HEX>')
    .replace(/\b\d{4,}\b/g, '<NUM>')
    .trim()
    .slice(0, 180);
}

function formatTimeBangkokFromNs(nsStr) {
  const ms = Number(BigInt(nsStr) / 1_000_000n);
  if (!Number.isFinite(ms)) return '';
  return getBangkokDateTime(new Date(ms)).slice(11, 19);
}

function incrementMap(map, key, amount = 1) {
  map.set(key, (map.get(key) || 0) + amount);
}

function topEntries(map, limit = 10) {
  return Array.from(map.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, limit);
}

/**
 * Analyze raw Loki streams from `{job="os-logs"}` (journald) into structured stats + AI context.
 */
export function analyzeOsLokiLogs(streams) {
  const nodes = new Set();
  let totalRawLines = 0;
  let noiseFilteredLines = 0;

  const sudoMap = new Map();
  let sudoChangeCount = 0;
  let sudoReadOnlyCount = 0;
  let sudoOtherCount = 0;
  let sudoAuthFailures = 0;

  const sshSuccessMap = new Map();
  const sshFailMap = new Map();
  const sshFailTimestampsMs = [];
  let sshAcceptedPasswordCount = 0;
  let sshAcceptedKeyCount = 0;
  let sshFailedCount = 0;
  let sshConnectionResetCount = 0;

  const serviceEventsMap = new Map();
  const packageEvents = [];
  const criticalErrorsMap = new Map();
  let criticalErrorCount = 0;

  let kauditdSuppressedEvents = 0;
  let kauditdSuppressedCallbacks = 0;

  for (const streamObj of streams || []) {
    const labels = streamObj?.stream || {};
    const node = labels.node || labels.host || 'unknown-node';
    const syslogId = String(labels.syslog_identifier || '').toLowerCase();
    const unit = labels.unit || '';
    const level = String(labels.level || '').toLowerCase();
    nodes.add(node);

    for (const entry of streamObj?.values || []) {
      const [tsNs, rawLine] = entry;
      totalRawLines += 1;
      const line = String(rawLine || '').trim();

      if (isNoiseLine(line)) {
        noiseFilteredLines += 1;
        continue;
      }

      // 1. Pipeline health: kauditd suppressed callbacks
      const kauditMatch = line.match(/kauditd_printk_skb:\s*(\d+)\s+callbacks suppressed/i);
      if (kauditMatch) {
        kauditdSuppressedEvents += 1;
        kauditdSuppressedCallbacks += Number(kauditMatch[1]) || 0;
        continue;
      }

      // 2. Sudo commands & auth failures
      const sudoCmdMatch = line.match(
        /^([a-zA-Z0-9._-]+)\s*:\s*PWD=([^\s;]+)\s*;\s*USER=([^\s;]+)\s*;\s*COMMAND=(.+)$/
      );
      if (sudoCmdMatch || syslogId === 'sudo') {
        if (/authentication failure|incorrect password attempts/i.test(line)) {
          sudoAuthFailures += 1;
          criticalErrorCount += 1;
          incrementMap(criticalErrorsMap, `${node} | sudo | ${normalizeErrorText(line)}`);
          continue;
        }
        if (sudoCmdMatch) {
          const [, actor, , targetUser, rawCmd] = sudoCmdMatch;
          const sanitized = sanitizeCommand(rawCmd);
          const category = classifySudoCommand(sanitized);
          if (category === 'change') sudoChangeCount += 1;
          else if (category === 'read_only') sudoReadOnlyCount += 1;
          else sudoOtherCount += 1;

          const key = `${node}||${actor}->${targetUser}||${category}||${sanitized}`;
          const existing = sudoMap.get(key) || {
            node,
            actor,
            target_user: targetUser,
            category,
            command: sanitized,
            count: 0,
            last_time: '',
          };
          existing.count += 1;
          existing.last_time = formatTimeBangkokFromNs(tsNs) || existing.last_time;
          sudoMap.set(key, existing);
          continue;
        }
      }

      // 3. SSH events (sshd / sshd-session / ssh)
      const isSshLine =
        syslogId === 'sshd' ||
        syslogId === 'sshd-session' ||
        syslogId === 'ssh' ||
        /\bssh2?\b/i.test(line);

      if (isSshLine) {
        const acceptedMatch = line.match(
          /Accepted\s+(password|publickey|keyboard-interactive[^\s]*)\s+for\s+(?:invalid user\s+)?([^\s]+)\s+from\s+([^\s]+)/i
        );
        if (acceptedMatch) {
          const [, method, user, ip] = acceptedMatch;
          if (method.toLowerCase() === 'password') sshAcceptedPasswordCount += 1;
          else sshAcceptedKeyCount += 1;
          incrementMap(sshSuccessMap, `${node} | ${user}@${ip} (${method})`);
          continue;
        }

        const failedMatch = line.match(
          /(?:Failed password|Invalid user|authentication failure).*?(?:for\s+(?:invalid user\s+)?([^\s]+)\s+from\s+([^\s]+)|rhost=([^\s]+))/i
        );
        if (failedMatch || /Failed password|Invalid user|authentication failure/i.test(line)) {
          sshFailedCount += 1;
          const ms = Number(BigInt(tsNs) / 1_000_000n);
          if (Number.isFinite(ms)) sshFailTimestampsMs.push(ms);
          const user = failedMatch?.[1] || 'unknown';
          const ip = failedMatch?.[2] || failedMatch?.[3] || 'unknown';
          incrementMap(sshFailMap, `${node} | ${user}@${ip}`);
          continue;
        }

        if (/Connection reset by peer|Disconnected from/i.test(line)) {
          sshConnectionResetCount += 1;
          continue;
        }
      }

      // 4. Package & Systemd lifecycle changes
      if (/^(?:Started|Stopped|Reloaded|Restarted)\s+.+\.$/i.test(line)) {
        incrementMap(serviceEventsMap, `${node} | ${line.slice(0, 100)}`);
        continue;
      }

      if (syslogId === 'apt' || syslogId === 'dpkg' || /\b(?:install|upgrade|remove|purge)\b/i.test(unit)) {
        if (packageEvents.length < 20) {
          packageEvents.push(`${node}: ${line.slice(0, 140)}`);
        }
        continue;
      }

      // 5. Critical Kernel / System / Unit Errors (level err+ or critical patterns)
      const isCriticalLevel = CRITICAL_LEVELS.has(level);
      const isCriticalKeyword =
        /Out of memory|Killed process|I\/O error|Read-only file system|segfault|Kernel panic|Main process exited|Failed with result/i.test(
          line
        );

      if (isCriticalLevel || isCriticalKeyword) {
        criticalErrorCount += 1;
        const source = unit || syslogId || 'kernel';
        incrementMap(criticalErrorsMap, `${node} | ${source} | ${normalizeErrorText(line)}`);
      }
    }
  }

  // Detect brute-force burst (> 5 failed logins within any 5-minute window)
  sshFailTimestampsMs.sort((a, b) => a - b);
  let maxFailsIn5Min = 0;
  let left = 0;
  for (let right = 0; right < sshFailTimestampsMs.length; right++) {
    while (sshFailTimestampsMs[right] - sshFailTimestampsMs[left] > 5 * 60 * 1000) {
      left += 1;
    }
    const windowCount = right - left + 1;
    if (windowCount > maxFailsIn5Min) maxFailsIn5Min = windowCount;
  }

  const sudoCommands = Array.from(sudoMap.values()).sort((a, b) => {
    if (a.category === 'change' && b.category !== 'change') return -1;
    if (a.category !== 'change' && b.category === 'change') return 1;
    return b.count - a.count;
  });

  const display = {
    nodes: Array.from(nodes),
    total_raw_lines: totalRawLines,
    noise_filtered_lines: noiseFilteredLines,
    sudo_change_count: sudoChangeCount,
    sudo_readonly_count: sudoReadOnlyCount,
    sudo_other_count: sudoOtherCount,
    sudo_auth_failures: sudoAuthFailures,
    sudo_commands: sudoCommands.slice(0, 15),
    ssh_success_count: sshAcceptedPasswordCount + sshAcceptedKeyCount,
    ssh_password_count: sshAcceptedPasswordCount,
    ssh_key_count: sshAcceptedKeyCount,
    ssh_failed_count: sshFailedCount,
    ssh_max_fails_5m: maxFailsIn5Min,
    ssh_connection_resets: sshConnectionResetCount,
    ssh_success_top: topEntries(sshSuccessMap, 5),
    ssh_fail_top: topEntries(sshFailMap, 5),
    service_events_top: topEntries(serviceEventsMap, 10),
    package_events: packageEvents,
    critical_error_count: criticalErrorCount,
    critical_errors_top: topEntries(criticalErrorsMap, 10),
    kauditd_suppressed_events: kauditdSuppressedEvents,
    kauditd_suppressed_callbacks: kauditdSuppressedCallbacks,
  };

  const ai_context = {
    nodes: display.nodes,
    volume: {
      total_raw_lines: totalRawLines,
      noise_filtered_lines: noiseFilteredLines,
      signal_lines: totalRawLines - noiseFilteredLines,
    },
    changes_and_sudo: {
      change_commands: sudoCommands.filter((c) => c.category === 'change').slice(0, 15),
      readonly_commands_count: sudoReadOnlyCount,
      other_commands: sudoCommands.filter((c) => c.category === 'other').slice(0, 10),
      sudo_auth_failures: sudoAuthFailures,
      service_events: display.service_events_top.map(([event, count]) => ({ event, count })),
      package_events: packageEvents,
    },
    security_ssh: {
      success_total: display.ssh_success_count,
      by_password: sshAcceptedPasswordCount,
      by_publickey: sshAcceptedKeyCount,
      failed_total: sshFailedCount,
      max_fails_in_5m_window: maxFailsIn5Min,
      brute_force_alert: maxFailsIn5Min > 5,
      top_success_sources: display.ssh_success_top.map(([source, count]) => ({ source, count })),
      top_failed_sources: display.ssh_fail_top.map(([source, count]) => ({ source, count })),
    },
    system_health: {
      critical_error_count: criticalErrorCount,
      top_critical_errors: display.critical_errors_top.map(([error, count]) => ({ error, count })),
    },
    pipeline_health: {
      kauditd_suppressed_events: kauditdSuppressedEvents,
      kauditd_suppressed_callbacks: kauditdSuppressedCallbacks,
    },
  };

  return { display, ai_context };
}

async function generateOsLokiAiInsight(date, aiContext, { aiClient = null } = {}) {
  const client = aiClient || (env.geminiApiKey ? new GoogleGenAI({ apiKey: env.geminiApiKey }) : null);
  if (!client) {
    console.warn('[OS Loki AI] ไม่พบ GEMINI_API_KEY จะส่งรายงานสถิติโดยไม่มีบทวิเคราะห์ AI');
    return { insight: null, modelUsed: null, usage: null };
  }

  const timeoutMs = env.geminiTimeoutMs || 60000;
  const candidateModels = aiClient
    ? [env.lokiAiModel || 'gemini-3.8-flash']
    : Array.from(
        new Set(
          [
            env.lokiAiModel || 'gemini-3.8-flash',
            'gemini-3.6-flash',
            'gemini-3.5-flash-lite',
          ].filter(Boolean)
        )
      );

  const inputText = `ข้อมูลสรุป OS Logs (journald) ประจำวัน:\n${JSON.stringify({
    date,
    summary: aiContext,
  })}`;

  for (let i = 0; i < candidateModels.length; i++) {
    const model = candidateModels[i];
    const started = Date.now();
    console.log(
      `[OS Loki AI] กำลังส่งข้อมูลวิเคราะห์ไปยังโมเดล: ${model} (${i + 1}/${candidateModels.length})...`
    );

    try {
      let timer;
      const timeoutPromise = new Promise((_, reject) => {
        timer = setTimeout(() => {
          const timeoutErr = new Error(`Request timed out after ${timeoutMs / 1000}s on model ${model}`);
          timeoutErr.name = 'TimeoutError';
          reject(timeoutErr);
        }, timeoutMs);
      });

      const response = await Promise.race([
        client.models.generateContent({
          model,
          contents: inputText,
          config: {
            systemInstruction: AI_SYSTEM_INSTRUCTION,
            maxOutputTokens: 4096,
            thinkingConfig: {
              thinkingLevel: 'LOW',
            },
          },
        }),
        timeoutPromise,
      ]).finally(() => {
        clearTimeout(timer);
      });

      const modelUsed = response?.modelVersion || model;
      const output = String(response?.text || '').trim();

      if (!output) {
        recordAiUsage({
          feature: 'os_loki_daily',
          step: 'daily_summary',
          model: modelUsed,
          status: 'error',
          duration_ms: Date.now() - started,
          response,
          error_message: 'Empty AI response text',
        });
        continue;
      }

      const usage = recordAiUsage({
        feature: 'os_loki_daily',
        step: 'daily_summary',
        model: modelUsed,
        status: 'success',
        duration_ms: Date.now() - started,
        response,
      });

      console.log(
        `[OS Loki AI] โมเดล ${modelUsed} วิเคราะห์สำเร็จ (tokens: ${usage.total_tokens}, cost: $${usage.estimated_cost_usd})`
      );
      return { insight: output, modelUsed, usage };
    } catch (err) {
      recordAiUsage({
        feature: 'os_loki_daily',
        step: 'daily_summary',
        model,
        status: err?.name === 'TimeoutError' ? 'timeout' : 'error',
        duration_ms: Date.now() - started,
        error_message: err?.message || 'OS Loki AI request failed',
      });
      console.warn(`[OS Loki AI] โมเดล ${model} ล้มเหลว (${err?.message || err})`);
    }
  }

  return { insight: null, modelUsed: null, usage: null };
}

export function buildOsLokiMessage(
  date,
  stats,
  aiInsight = null,
  generatedAt = getBangkokDateTime()
) {
  const hasAlert =
    stats.critical_error_count > 0 ||
    stats.sudo_auth_failures > 0 ||
    stats.ssh_max_fails_5m > 5;
  const statusEmoji = hasAlert ? '🚨 [พบจุดเฝ้าระวัง]' : '🟢 [ระบบปกติ]';
  const nodeLabel = stats.nodes?.length ? stats.nodes.join(', ') : 'unknown';

  const msg = [];
  // Line 1 is used directly as a concise preview for FCM push
  msg.push(
    `${statusEmoji} ${nodeLabel} • แก้ไข/Deploy ${stats.sudo_change_count} • SSH สำเร็จ ${stats.ssh_success_count} (พลาด ${stats.ssh_failed_count}) • Error ${stats.critical_error_count}`
  );
  msg.push(`🗓 วันที่: ${date} | Log รวม ${stats.total_raw_lines.toLocaleString('en-US')} บรรทัด (กรอง noise ${stats.noise_filtered_lines.toLocaleString('en-US')})`);
  msg.push('─────────────────────');

  if (aiInsight && String(aiInsight).trim()) {
    msg.push('🤖 บทวิเคราะห์จาก AI:');
    msg.push(String(aiInsight).trim());
    msg.push('');
  }

  msg.push('🛠 สรุปสถิติระบบปฏิบัติการ:');
  msg.push(
    `• คำสั่ง sudo: แก้ไข/Deploy ${stats.sudo_change_count} | อ่านอย่างเดียว ${stats.sudo_readonly_count} | ผิดพลาด ${stats.sudo_auth_failures}`
  );
  if (stats.sudo_commands?.length > 0) {
    for (const cmd of stats.sudo_commands.filter((c) => c.category === 'change').slice(0, 5)) {
      msg.push(`  - [${cmd.last_time}] ${cmd.actor}: ${cmd.command} (${cmd.count}x)`);
    }
  }

  msg.push(
    `• SSH Login: สำเร็จ ${stats.ssh_success_count} (Password: ${stats.ssh_password_count}, Key: ${stats.ssh_key_count}) | ล้มเหลว ${stats.ssh_failed_count} (สูงสุด ${stats.ssh_max_fails_5m}/5 นาที)`
  );

  if (stats.critical_error_count > 0) {
    msg.push(`• Error ระดับ err+: ${stats.critical_error_count} รายการ`);
    for (const [errText, count] of stats.critical_errors_top.slice(0, 3)) {
      msg.push(`  - ${errText} (${count}x)`);
    }
  } else {
    msg.push('• Error ระดับ err+: ไม่พบ');
  }

  if (stats.kauditd_suppressed_events > 0) {
    msg.push(
      `• Pipeline (kauditd): ถูก suppress ${stats.kauditd_suppressed_callbacks} callbacks (${stats.kauditd_suppressed_events} ครั้ง)`
    );
  }

  msg.push('─────────────────────');
  msg.push(`⏰ สร้างสรุปเมื่อ: ${generatedAt}`);
  return msg.join('\n');
}

export async function getDailyOsLokiSummary(
  date = null,
  {
    lokiUrl = env.lokiUrl,
    lokiQuery = process.env.OS_LOKI_QUERY || DEFAULT_OS_LOKI_QUERY,
    lokiLimit = env.lokiLimit,
    lokiTimeoutMs = env.lokiTimeoutMs,
    aiClient = null,
    fetchImpl = fetch,
  } = {}
) {
  const targetDate = date || getBangkokDateIso();

  try {
    const { startNs, endNs } = getBangkokDayRangeNs(targetDate);
    const baseUrl = String(lokiUrl || 'http://loki:3100').replace(/\/+$/, '');
    const url = new URL(`${baseUrl}/loki/api/v1/query_range`);
    url.searchParams.set('query', lokiQuery);
    url.searchParams.set('start', startNs);
    url.searchParams.set('end', endNs);
    url.searchParams.set('limit', String(lokiLimit || 50000));

    const res = await fetchImpl(url.toString(), {
      method: 'GET',
      signal: AbortSignal.timeout(lokiTimeoutMs || 30000),
    });

    if (res.status !== 200) {
      return {
        status: false,
        date: targetDate,
        message: `❌ ไม่สามารถเชื่อมต่อ Grafana Loki ได้ (HTTP ${res.status})`,
        stats: {},
      };
    }

    const body = await res.json();
    const results = body?.data?.result || [];

    if (!Array.isArray(results) || results.length === 0) {
      return {
        status: true,
        date: targetDate,
        message: `ℹ️ สรุป OS Logs ประจำวันที่ ${targetDate}\nไม่พบข้อมูล Log ({job="os-logs"}) สำหรับวันนี้`,
        stats: {},
      };
    }

    const { display, ai_context } = analyzeOsLokiLogs(results);
    const { insight: aiInsight, modelUsed, usage } = await generateOsLokiAiInsight(
      targetDate,
      ai_context,
      { aiClient }
    );

    const message = buildOsLokiMessage(targetDate, display, aiInsight);

    return {
      status: true,
      date: targetDate,
      stats: display,
      ai_context,
      ai_insight: aiInsight,
      model_used: modelUsed,
      usage,
      message,
    };
  } catch (err) {
    const baseMsg = err instanceof Error ? err.message : String(err);
    const causeMsg = err?.cause?.code || err?.cause?.message || '';
    const errMsg = causeMsg ? `${baseMsg} (${causeMsg})` : baseMsg;
    return {
      status: false,
      date: targetDate,
      message: `❌ เกิดข้อผิดพลาดขณะดึง OS Logs: ${errMsg}`,
      stats: {},
    };
  }
}

export async function runDailyOsLokiSummary({
  date = null,
  sendFcm = true,
  aiClient = null,
  fetchImpl = fetch,
} = {}) {
  const targetDate = date || getBangkokDateIso();
  console.log(`[OS Loki] Summarizing daily OS logs from Loki for date ${targetDate}...`);

  const result = await getDailyOsLokiSummary(targetDate, { aiClient, fetchImpl });

  console.log('==================== สรุป OS Logs ประจำวัน ====================');
  console.log(result.message);
  console.log('===============================================================');

  const notif = createAppNotification({
    type: 'os_loki_daily',
    title: '🛡️ สรุป OS Logs ประจำวัน',
    full_content: result.message,
    ref_type: 'os-cron',
  });

  const allowFcm = sendFcm && isChannelEnabled('fcm');
  let fcm = { sent_count: 0, failed_count: 0, skipped: true };
  if (allowFcm) {
    fcm = await sendFcmPush({
      title: notif.title,
      body: notif.body_preview,
      data: {
        type: 'os_loki_daily',
        source: 'os-cron',
        notification_id: String(notif.id),
        url: `./?notification=${notif.id}`,
      },
    });
    console.log(
      `[FCM] แจ้งเตือนสรุป OS Logs ประจำวัน: สำเร็จ ${fcm.sent_count}, ล้มเหลว ${fcm.failed_count}${
        fcm.error ? ` (${fcm.error})` : ''
      }`
    );
  }

  return {
    ...result,
    notification: notif,
    fcm,
  };
}

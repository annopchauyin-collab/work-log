import crypto from 'node:crypto';
import { env } from '../config/env.js';
import { query, queryOne } from '../db/index.js';
import { getPrimaryAdminUser, getUserByUsername, getUserGeminiClient } from './userService.js';
import { recordAiUsage } from './aiUsageService.js';
//import { sendToTelegram } from './weeklyDigestService.js';
import {
  createAppNotification,
  isChannelEnabled,
  sendFcmPush,
} from './notificationService.js';

const BANGKOK_TZ = 'Asia/Bangkok';
const SYSTEM_ERROR_LEVELS = new Set(['ERROR', 'CRITICAL', 'ALERT', 'EMERGENCY']);

const AI_SYSTEM_INSTRUCTION = `คุณคือ Senior SRE / Backend Engineer ผู้เชี่ยวชาญ PHP 8, CodeIgniter 4 และ FrankenPHP Worker Mode
หน้าที่ของคุณคือวิเคราะห์สถิติและข้อมูล Diagnostic Log ประจำวันของระบบ Equipment Management แล้วสรุปคำแนะนำสั้นๆ กระชับ สำหรับส่งเข้า Telegram ของทีมผู้ดูแลระบบ

กฎการตอบ:
1. ตอบเป็นภาษาไทย กระชับ ตรงประเด็น ความยาวรวมไม่เกิน 600 ตัวอักษร
2. ห้ามใช้ตาราง Markdown และห้ามใช้เครื่องหมาย ** หรือ ### ให้ใช้แค่ Bullet (•) และ Emoji เท่านั้น
3. แบ่งการวิเคราะห์เป็น 3 หัวข้อสั้นๆ:
   • ภาพรวมสุขภาพระบบ: ประเมินจากอัตราความสำเร็จ, 5xx, System Error และ 4xx ที่ผิดปกติ
   • ประสิทธิภาพ (Performance): ประเมินจากความเร็วเฉลี่ย, Slow Requests (>1s) และการใช้ Memory ใน FrankenPHP
   • ข้อเสนอแนะ/จุดที่ควรตรวจสอบ: ระบุ Controller::action หรือ Endpoint ที่ควรเข้าไปตรวจสอบหรือปรับจูนโดยอิงจากข้อมูล Diagnostic (ถ้าระบบปกติทุกอย่าง ให้ชมเชยและแนะนำการเฝ้าระวังเชิงรุกสั้นๆ)
4. หากมีข้อมูล admin_notes (บันทึกการตรวจสอบ/แก้ไขของทีมงาน) ระบุว่าแก้ไขข้อผิดพลาดใดแล้ว ให้รับทราบและสรุปเชิงบวกว่าจุดนั้นได้รับการแก้ไขแล้ว โดยไม่ต้องเสนอแนะให้เข้าไปตรวจสอบจุดนั้นซ้ำอีก`;

function round2(value) {
  return Math.round((Number(value) || 0) * 100) / 100;
}

function formatInt(value) {
  return Math.trunc(Number(value) || 0).toLocaleString('en-US');
}

function pad2(n) {
  return String(n).padStart(2, '0');
}

export function getBangkokDateIso(date = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: BANGKOK_TZ,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  const map = Object.fromEntries(parts.map((p) => [p.type, p.value]));
  return `${map.year}-${map.month}-${map.day}`;
}

export function getBangkokDateTime(date = new Date()) {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: BANGKOK_TZ,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).formatToParts(date);
  const map = Object.fromEntries(parts.map((p) => [p.type, p.value]));
  const hour = map.hour === '24' ? '00' : map.hour;
  return `${map.year}-${map.month}-${map.day} ${hour}:${map.minute}:${map.second}`;
}

export function getBangkokDayRangeNs(dateStr) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(dateStr || ''))) {
    throw new Error(`Invalid date format "${dateStr}". Expected YYYY-MM-DD.`);
  }
  const startMs = Date.parse(`${dateStr}T00:00:00+07:00`);
  const endMs = Date.parse(`${dateStr}T23:59:59+07:00`);
  if (Number.isNaN(startMs) || Number.isNaN(endMs)) {
    throw new Error(`Invalid calendar date "${dateStr}".`);
  }
  return {
    startNs: (BigInt(startMs) * 1_000_000n).toString(),
    endNs: (BigInt(endMs) * 1_000_000n).toString(),
  };
}

function extractHourBangkok(dt) {
  if (!dt) return null;
  const raw = String(dt).trim();
  // Local datetime without timezone (e.g. "2026-11-28 14:25:01")
  const localMatch = raw.match(/^\d{4}-\d{2}-\d{2}[ T](\d{2}):\d{2}/);
  if (localMatch && !/(Z|[+-]\d{2}:?\d{2})$/i.test(raw)) {
    const h = Number(localMatch[1]);
    return h >= 0 && h <= 23 ? h : null;
  }
  const parsed = new Date(raw);
  if (Number.isNaN(parsed.getTime())) return null;
  const hStr = new Intl.DateTimeFormat('en-GB', {
    timeZone: BANGKOK_TZ,
    hour: '2-digit',
    hour12: false,
  }).format(parsed);
  const h = Number(hStr);
  if (h === 24) return 0;
  return h >= 0 && h <= 23 ? h : null;
}

function extractTimePart(dt) {
  if (!dt) return '';
  const raw = String(dt);
  if (raw.length >= 19 && raw[10] && (raw[10] === ' ' || raw[10] === 'T')) {
    return raw.slice(11, 19);
  }
  return raw.slice(11, 19);
}

function sortObjectDesc(obj) {
  return Object.entries(obj).sort((a, b) => b[1] - a[1]);
}

function sliceSortedEntriesToObject(entries, limit) {
  const out = {};
  for (const [k, v] of entries.slice(0, limit)) {
    out[k] = v;
  }
  return out;
}

export async function resolveEqmTargetUserId(explicitUserId = null) {
  if (explicitUserId !== null && explicitUserId !== undefined && Number(explicitUserId) > 0) {
    return Number(explicitUserId);
  }
  const configuredUsernames =
    Array.isArray(env.lokiTargetUsernames) && env.lokiTargetUsernames.length > 0
      ? env.lokiTargetUsernames
      : env.lokiTargetUsername
      ? [env.lokiTargetUsername]
      : [];

  for (const uname of configuredUsernames) {
    const found = await getUserByUsername(uname);
    if (found && found.is_active) {
      return Number(found.id);
    }
  }

  const admin = await getPrimaryAdminUser();
  if (!admin) {
    throw new Error('No active admin user found for EQM Loki summary.');
  }
  return Number(admin.id);
}

export async function resolveEqmTargetUserIds(explicitUserId = null) {
  if (explicitUserId !== null && explicitUserId !== undefined && Number(explicitUserId) > 0) {
    return [Number(explicitUserId)];
  }
  const configuredUsernames =
    Array.isArray(env.lokiTargetUsernames) && env.lokiTargetUsernames.length > 0
      ? env.lokiTargetUsernames
      : env.lokiTargetUsername
      ? [env.lokiTargetUsername]
      : [];

  const resolvedIds = [];
  for (const uname of configuredUsernames) {
    const found = await getUserByUsername(uname);
    if (found && found.is_active && !resolvedIds.includes(Number(found.id))) {
      resolvedIds.push(Number(found.id));
    }
  }
  if (resolvedIds.length > 0) {
    return resolvedIds;
  }

  const primaryId = await resolveEqmTargetUserId(null);
  return [primaryId];
}

export async function listDailyLogNotes(date, { user_id = null } = {}) {
  try {
    const targetUserId = await resolveEqmTargetUserId(user_id);
    const { rows } = await query(
      `SELECT id, user_id, log_date, message, created_by, status, created_at
       FROM daily_log_notes
       WHERE user_id = $1 AND log_date = $2
       ORDER BY id ASC`,
      [targetUserId, date]
    );
    return rows;
  } catch (err) {
    console.warn(`[EQM Loki] Failed to fetch admin notes for ${date}: ${err.message}`);
    return [];
  }
}

export async function addDailyLogNote({
  user_id = null,
  log_date = getBangkokDateIso(),
  message,
  created_by = 'Developer',
  status = 'resolved',
}) {
  const cleanMsg = String(message || '').trim();
  if (!cleanMsg) {
    throw new Error('Note message is required.');
  }
  const cleanAuthor = created_by !== null && created_by !== undefined && String(created_by).trim() !== ''
    ? String(created_by).trim()
    : null;
  const targetUserId = await resolveEqmTargetUserId(user_id);
  return queryOne(
    `INSERT INTO daily_log_notes (user_id, log_date, message, created_by, status)
     VALUES ($1, $2, $3, $4, $5)
     RETURNING id, user_id, log_date, message, created_by, status, created_at`,
    [targetUserId, log_date, cleanMsg, cleanAuthor, status || 'resolved']
  );
}

/**
 * วิเคราะห์ Log แต่ละรายการจาก Loki และแยกออกเป็น:
 * 1. display: สถิติกระชับสำหรับแสดงผลบน Telegram / Worklog
 * 2. ai_context: ข้อมูลเชิงลึก (Diagnostic) สำหรับส่งให้ Gemini AI วิเคราะห์ Root cause
 */
export function analyzeLokiLogs(results, date = '') {
  let totalRequests = 0;
  const statusCounts = { '2xx': 0, '3xx': 0, '4xx': 0, '5xx': 0, other: 0 };
  const hourlyCounts = new Array(24).fill(0);
  const hourlyLatencySum = new Array(24).fill(0);
  const hourlyErrors5xx = new Array(24).fill(0);
  const responseTimes = [];
  const memoryUsages = [];
  let totalBytes = 0;
  const uniqueUsers = new Set();
  const uniqueIps = new Set();
  const endpointCounts = {};
  const userCounts = {};
  const slowRequests = [];
  const slowByTarget = new Map();
  const serverErrors = [];
  const clientErrors = {};
  const clientErrorPaths = {};
  let systemErrorLogs = 0;
  const systemErrorSamples = new Map();

  for (const stream of Array.isArray(results) ? results : []) {
    if (!Array.isArray(stream?.values)) continue;

    for (const val of stream.values) {
      const line = val?.[1] ?? '';
      let decoded;
      try {
        decoded = JSON.parse(line);
      } catch {
        continue;
      }
      if (!decoded || typeof decoded !== 'object' || Array.isArray(decoded)) {
        continue;
      }

      // 1. System Error Log
      const level = String(decoded.level || '').toUpperCase();
      if (SYSTEM_ERROR_LEVELS.has(level)) {
        systemErrorLogs++;
        const errMsg = String(decoded.message ?? '').trim();
        if (errMsg !== '') {
          const shortMsg = errMsg.replace(/\s+/g, ' ').slice(0, 500);
          const errKey = crypto
            .createHash('md5')
            .update(`${level}|${shortMsg}`)
            .digest('hex');
          const existing = systemErrorSamples.get(errKey);
          if (!existing) {
            systemErrorSamples.set(errKey, {
              level,
              message: shortMsg,
              path: decoded.path ?? '',
              controller_action: decoded.controller_action ?? '',
              trace_id: decoded.trace_id ?? '',
              count: 1,
            });
          } else {
            existing.count++;
          }
        }
      }

      // 2. Request Log (from LogRequest filter)
      const hasMethod = decoded.method !== undefined && decoded.method !== null;
      const hasPath = decoded.path !== undefined && decoded.path !== null;
      const hasMessage = decoded.message !== undefined && decoded.message !== null;
      if (hasMethod && hasPath && !hasMessage) {
        totalRequests++;

        const statusCode = Number.parseInt(decoded.status_code ?? 200, 10) || 200;
        const responseTime = Number.parseFloat(decoded.response_time_ms ?? 0) || 0;
        const memoryUsage = Number.parseFloat(decoded.memory_usage_mb ?? 0) || 0;
        const bytes = Number.parseInt(decoded.response_size_byte ?? 0, 10) || 0;
        const userId = String(decoded.user_id ?? '').trim();
        const clientIp = String(decoded.client_ip ?? '').trim();
        const reqPath = String(decoded.path ?? '');
        const method = String(decoded.method ?? 'GET');
        const controllerAction = String(decoded.controller_action ?? '');
        const traceId = String(decoded.trace_id ?? '');
        const dt = String(decoded.datetime ?? '');

        if (statusCode >= 200 && statusCode < 300) {
          statusCounts['2xx']++;
        } else if (statusCode >= 300 && statusCode < 400) {
          statusCounts['3xx']++;
        } else if (statusCode >= 400 && statusCode < 500) {
          statusCounts['4xx']++;
          clientErrors[statusCode] = (clientErrors[statusCode] || 0) + 1;
          const clientErrKey = `[${statusCode}] ${method} ${reqPath}`;
          clientErrorPaths[clientErrKey] = (clientErrorPaths[clientErrKey] || 0) + 1;
        } else if (statusCode >= 500) {
          statusCounts['5xx']++;
          serverErrors.push({
            time: extractTimePart(dt),
            path: `[${method}] ${reqPath}`,
            controller_action: controllerAction,
            status: statusCode,
            trace_id: traceId,
            user_id: userId || 'guest',
          });
        } else {
          statusCounts.other++;
        }

        responseTimes.push(responseTime);
        if (memoryUsage > 0) {
          memoryUsages.push(memoryUsage);
        }
        totalBytes += bytes;

        if (responseTime >= 1000) {
          slowRequests.push({
            path: `[${method}] ${reqPath}`,
            controller_action: controllerAction,
            ms: responseTime,
            trace_id: traceId,
            time: extractTimePart(dt),
          });

          const slowTarget = controllerAction !== '' ? controllerAction : `[${method}] ${reqPath}`;
          const targetEntry = slowByTarget.get(slowTarget);
          if (!targetEntry) {
            slowByTarget.set(slowTarget, {
              target: slowTarget,
              count: 1,
              total_ms: responseTime,
              max_ms: responseTime,
            });
          } else {
            targetEntry.count++;
            targetEntry.total_ms += responseTime;
            if (responseTime > targetEntry.max_ms) {
              targetEntry.max_ms = responseTime;
            }
          }
        }

        if (dt) {
          const hour = extractHourBangkok(dt);
          if (hour !== null) {
            hourlyCounts[hour]++;
            hourlyLatencySum[hour] += responseTime;
            if (statusCode >= 500) {
              hourlyErrors5xx[hour]++;
            }
          }
        }

        if (userId !== '') {
          uniqueUsers.add(userId);
          userCounts[userId] = (userCounts[userId] || 0) + 1;
        }
        if (clientIp !== '') {
          uniqueIps.add(clientIp);
        }

        const endpointKey = `[${method}] ${reqPath}`;
        endpointCounts[endpointKey] = (endpointCounts[endpointKey] || 0) + 1;
      }
    }
  }

  let sumResponseTime = 0;
  let maxResponseTime = 0;
  for (const t of responseTimes) {
    sumResponseTime += t;
    if (t > maxResponseTime) maxResponseTime = t;
  }
  const avgResponseTime = responseTimes.length ? round2(sumResponseTime / responseTimes.length) : 0;

  let sumMemory = 0;
  let peakMemory = 0;
  for (const m of memoryUsages) {
    sumMemory += m;
    if (m > peakMemory) peakMemory = m;
  }
  const avgMemory = memoryUsages.length ? round2(sumMemory / memoryUsages.length) : 0;

  let peakHour = 0;
  let peakHourHits = hourlyCounts[0];
  for (let h = 1; h < 24; h++) {
    if (hourlyCounts[h] > peakHourHits) {
      peakHour = h;
      peakHourHits = hourlyCounts[h];
    }
  }

  const sortedEndpoints = sortObjectDesc(endpointCounts);
  const sortedUsers = sortObjectDesc(userCounts);
  const sortedClientErrorPaths = sortObjectDesc(clientErrorPaths);
  slowRequests.sort((a, b) => b.ms - a.ms);

  const errorSampleList = Array.from(systemErrorSamples.values()).sort((a, b) => b.count - a.count);

  const slowByTargetFormatted = Array.from(slowByTarget.values())
    .map((item) => ({
      target: item.target,
      count: item.count,
      avg_ms: round2(item.total_ms / item.count),
      max_ms: item.max_ms,
    }))
    .sort((a, b) => b.count - a.count || b.avg_ms - a.avg_ms);

  const hourlyTrends = {};
  for (let h = 0; h < 24; h++) {
    if (hourlyCounts[h] > 0) {
      hourlyTrends[`${pad2(h)}:00`] = {
        requests: hourlyCounts[h],
        avg_ms: round2(hourlyLatencySum[h] / hourlyCounts[h]),
        errors_5xx: hourlyErrors5xx[h],
      };
    }
  }

  const successRate =
    totalRequests > 0
      ? round2(((statusCounts['2xx'] + statusCounts['3xx']) / totalRequests) * 100)
      : 100;
  const slow2sCount = slowRequests.filter((r) => r.ms >= 2000).length;
  const peakHourStr = `${pad2(peakHour)}:00 - ${pad2(peakHour)}:59`;

  const display = {
    total_requests: totalRequests,
    status_counts: statusCounts,
    success_rate: successRate,
    unique_users_count: uniqueUsers.size,
    unique_ips_count: uniqueIps.size,
    avg_response_ms: avgResponseTime,
    max_response_ms: maxResponseTime,
    slow_requests_1s: slowRequests.length,
    slow_requests_2s: slow2sCount,
    top_slow_requests: slowRequests.slice(0, 3),
    avg_memory_mb: avgMemory,
    peak_memory_mb: peakMemory,
    total_mb: round2(totalBytes / 1024 / 1024),
    peak_hour: peakHourStr,
    peak_hour_requests: peakHourHits,
    top_endpoints: sliceSortedEntriesToObject(sortedEndpoints, 5),
    top_users: sliceSortedEntriesToObject(sortedUsers, 3),
    server_errors: serverErrors.slice(0, 5),
    server_error_count: serverErrors.length,
    client_errors: clientErrors,
    top_client_err_paths: sliceSortedEntriesToObject(sortedClientErrorPaths, 5),
    system_error_logs: systemErrorLogs,
    system_error_samples: errorSampleList.slice(0, 5),
  };

  const ai_context = {
    overview: {
      date,
      total_requests: totalRequests,
      success_rate_pct: successRate,
      status_distribution: statusCounts,
      avg_latency_ms: avgResponseTime,
      max_latency_ms: maxResponseTime,
      slow_requests_1s: slowRequests.length,
      slow_requests_2s: slow2sCount,
      avg_memory_mb: avgMemory,
      peak_memory_mb: peakMemory,
      peak_hour: peakHourStr,
      peak_hour_requests: peakHourHits,
      server_error_count: serverErrors.length,
      system_error_count: systemErrorLogs,
    },
    hourly_trends: hourlyTrends,
    slow_endpoints_grouped: slowByTargetFormatted.slice(0, 10),
    slow_request_samples: slowRequests.slice(0, 8),
    server_errors_5xx: serverErrors.slice(0, 10),
    top_client_errors_4xx: sliceSortedEntriesToObject(sortedClientErrorPaths, 10),
    system_error_samples: errorSampleList.slice(0, 15),
  };

  return { display, ai_context };
}

export async function generateDailyLokiAiInsight(
  date,
  aiContext,
  adminNotes = [],
  {
    userId = null,
    aiClient = null,
    models = null,
    timeoutMs = env.geminiTimeoutMs,
  } = {}
) {
  const targetUserId = await resolveEqmTargetUserId(userId);
  let client = null;
  try {
    client = await getUserGeminiClient(targetUserId, aiClient);
  } catch (err) {
    console.warn(`[EQM Loki AI] User #${targetUserId} has no Gemini API Key configured; skipping AI insight (${err.message})`);
    return { insight: null, modelUsed: null, usage: null };
  }

  const candidateModels =
    models && models.length > 0
      ? models
      : Array.from(
          new Set(
            [
              env.lokiAiModel || 'gemini-3.8-flash',
              'gemini-3.6-flash',
              'gemini-3.5-flash-lite',
            ].filter(Boolean)
          )
        );

  const promptContext = {
    date,
    diagnostic: aiContext,
  };
  if (Array.isArray(adminNotes) && adminNotes.length > 0) {
    promptContext.admin_notes = adminNotes.map((n) => ({
      message: n.message ?? '',
      created_by: n.created_by ?? '',
      status: n.status ?? 'resolved',
    }));
  }

  const inputText = `ข้อมูล Diagnostic Log ประจำวัน:\n${JSON.stringify(promptContext)}`;

  for (let i = 0; i < candidateModels.length; i++) {
    const model = candidateModels[i];
    const started = Date.now();
    console.log(
      `[EQM Loki AI] กำลังส่งข้อมูล Diagnostic ไปยังโมเดล: ${model} (${i + 1}/${candidateModels.length})...`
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
            maxOutputTokens: 8192,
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
        await recordAiUsage({
        userId: targetUserId,
          feature: 'eqm_loki_daily',
          step: 'daily_summary',
          model: modelUsed,
          status: 'error',
          duration_ms: Date.now() - started,
          response,
          error_message: 'Empty AI response text',
        });
        console.warn(`[EQM Loki AI] โมเดล ${modelUsed} ตอบกลับว่างเปล่า กำลังลองโมเดลถัดไป...`);
        continue;
      }

      const usage = await recordAiUsage({
        userId: targetUserId,
        feature: 'eqm_loki_daily',
        step: 'daily_summary',
        model: modelUsed,
        status: 'success',
        duration_ms: Date.now() - started,
        response,
      });

      console.log(
        `[EQM Loki AI] โมเดล ${modelUsed} วิเคราะห์สำเร็จ (tokens: ${usage.total_tokens}, cost: $${usage.estimated_cost_usd})`
      );
      return { insight: output, modelUsed, usage };
    } catch (err) {
      await recordAiUsage({
        userId: targetUserId,
        feature: 'eqm_loki_daily',
        step: 'daily_summary',
        model,
        status: err?.name === 'TimeoutError' ? 'timeout' : 'error',
        duration_ms: Date.now() - started,
        error_message: err?.message || 'EQM Loki AI request failed',
      });
      console.warn(
        `[EQM Loki AI] โมเดล ${model} ล้มเหลว (${err?.name || 'Error'}: ${err?.message || err})`
      );
    }
  }

  console.warn('[EQM Loki AI] ทุกโมเดลใน fallback list ล้มเหลว จะส่งรายงานสถิติโดยไม่มีบทวิเคราะห์ AI');
  return { insight: null, modelUsed: null, usage: null };
}

export function buildDailyLokiMessage(
  date,
  stats,
  aiInsight = null,
  adminNotes = [],
  generatedAt = getBangkokDateTime()
) {
  const hasErrors = stats.server_error_count > 0 || stats.system_error_logs > 0;
  const statusEmoji = hasErrors ? '⚠️ [พบข้อผิดพลาด]' : '✅ [ระบบปกติ]';

  const msg = [];
  msg.push(`📊 สรุปการทำงานของระบบประจำวัน ${statusEmoji}`);
  msg.push(`🗓 วันที่: ${date}`);
  msg.push('─────────────────────');

  // 1. Workload
  msg.push('📈 ภาระงานและทราฟฟิก (Traffic):');
  msg.push(`• คำขอทั้งหมด: ${formatInt(stats.total_requests)} requests`);
  msg.push(`• ความสำเร็จ: ${stats.success_rate}%`);
  msg.push(`• ผู้ใช้งานเข้าระบบ: ${stats.unique_users_count} คน | IP รวม: ${stats.unique_ips_count}`);
  msg.push(`• ช่วงชุกที่สุด: ${stats.peak_hour} (${formatInt(stats.peak_hour_requests)} reqs)`);
  msg.push(`• ปริมาณข้อมูลส่งออก: ${stats.total_mb} MB`);
  msg.push('');

  // 2. Health & Errors
  msg.push('🛡 สถานะและข้อผิดพลาด (Health):');
  msg.push(`• สำเร็จ (2xx): ${formatInt(stats.status_counts['2xx'])}`);
  msg.push(`• ส่งต่อ (3xx): ${formatInt(stats.status_counts['3xx'])}`);
  msg.push(`• Client Error (4xx): ${formatInt(stats.status_counts['4xx'])}`);
  msg.push(
    `• Server Error (5xx): ${formatInt(stats.status_counts['5xx'])}${
      stats.status_counts['5xx'] > 0 ? ' ❌' : ' ✅'
    }`
  );
  if (stats.system_error_logs > 0) {
    msg.push(`• System Error Logs: ${stats.system_error_logs} รายการ ⚠️`);
  }

  if (Array.isArray(stats.server_errors) && stats.server_errors.length > 0) {
    msg.push('\n🔴 รายการ Server Error ล่าสุด (5xx):');
    for (const err of stats.server_errors) {
      msg.push(`  [${err.time}] ${err.path} (HTTP ${err.status})`);
      msg.push(`  └ Trace ID: \`${err.trace_id}\` (User: ${err.user_id})`);
    }
  }

  // 2.1 Admin Notes
  if (Array.isArray(adminNotes) && adminNotes.length > 0) {
    msg.push('\n📌 บันทึกการแก้ไข/ตรวจสอบจากทีมงาน:');
    for (const note of adminNotes) {
      const author = note.created_by ? ` (โดย: ${note.created_by})` : '';
      msg.push(`  • ${note.message}${author}`);
    }
  }

  // 3. Performance
  msg.push('\n⚡ ประสิทธิภาพระบบ (Performance):');
  msg.push(`• ความเร็วตอบสนองเฉลี่ย: ${stats.avg_response_ms} ms`);
  msg.push(`• ช้าที่สุด: ${stats.max_response_ms} ms`);
  msg.push(
    `• Request ช้าเกิน 1s: ${stats.slow_requests_1s} ครั้ง (เกิน 2s: ${stats.slow_requests_2s})`
  );
  msg.push(`• Memory เฉลี่ย: ${stats.avg_memory_mb} MB (Peak: ${stats.peak_memory_mb} MB)`);

  if (Array.isArray(stats.top_slow_requests) && stats.top_slow_requests.length > 0) {
    msg.push('🐢 ช้าที่สุด 3 อันดับแรก:');
    for (const slow of stats.top_slow_requests.slice(0, 3)) {
      msg.push(`  • ${slow.path} - ${slow.ms}ms (\`${slow.trace_id}\`)`);
    }
  }

  // 4. Top Endpoints
  const topEndpoints = Object.entries(stats.top_endpoints || {});
  if (topEndpoints.length > 0) {
    msg.push('\n🔥 หน้า/API ที่ถูกเรียกใช้บ่อยที่สุด:');
    topEndpoints.forEach(([ep, count], idx) => {
      msg.push(`  ${idx + 1}. ${ep} (${formatInt(count)} ครั้ง)`);
    });
  }

  // 5. Top Users
  const topUsers = Object.entries(stats.top_users || {}).slice(0, 3);
  if (topUsers.length > 0) {
    msg.push('\n👤 ผู้ใช้งานระบบสูงสุด 3 อันดับแรก:');
    topUsers.forEach(([uid, count], idx) => {
      msg.push(`  ${idx + 1}. User: ${uid} (${formatInt(count)} requests)`);
    });
  }

  // 6. AI Insight
  if (aiInsight !== null && aiInsight !== undefined && String(aiInsight).trim() !== '') {
    msg.push('\n🤖 วิเคราะห์และคำแนะนำจาก AI:');
    msg.push(String(aiInsight).trim());
  }

  msg.push('─────────────────────');
  msg.push(`⏰ สร้างสรุปเมื่อ: ${generatedAt}`);

  return msg.join('\n');
}

export async function getDailyLokiSummary(
  date = null,
  {
    userId = null,
    lokiUrl = env.lokiUrl,
    lokiQuery = env.lokiQuery,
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
        message: `ℹ️ รายงานระบบประจำวันที่ ${targetDate}\nไม่พบข้อมูล Log ในระบบสำหรับวันนี้`,
        stats: {},
      };
    }

    const targetUserId = await resolveEqmTargetUserId(userId);
    const adminNotes = await listDailyLogNotes(targetDate, { user_id: targetUserId });
    const analysis = analyzeLokiLogs(results, targetDate);
    const displayStats = analysis.display;
    const aiContext = analysis.ai_context;

    const { insight: aiInsight, modelUsed, usage } = await generateDailyLokiAiInsight(
      targetDate,
      aiContext,
      adminNotes,
      { userId: targetUserId, aiClient }
    );
    displayStats.ai_note = aiInsight;

    const message = buildDailyLokiMessage(targetDate, displayStats, aiInsight, adminNotes);

    return {
      status: true,
      date: targetDate,
      stats: displayStats,
      ai_context: aiContext,
      admin_notes: adminNotes,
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
      message: `❌ เกิดข้อผิดพลาดขณะดึง Log: ${errMsg}`,
      stats: {},
    };
  }
}

export async function runDailyEqmLokiSummary({
  userId = null,
  date = null,
  sendTelegram = true,
  sendFcm = true,
  aiClient = null,
  fetchImpl = fetch,
} = {}) {
  const targetUserIds = await resolveEqmTargetUserIds(userId);
  const primaryTargetUserId = targetUserIds[0];
  const targetDate = date || getBangkokDateIso();
  console.log(
    `[EQM Loki] Summarizing daily log from Loki for date ${targetDate} (recipients: ${targetUserIds.join(', ')})...`
  );

  const result = await getDailyLokiSummary(targetDate, {
    userId: primaryTargetUserId,
    aiClient,
    fetchImpl,
  });

  console.log('==================== สรุปประสิทธิภาพระบบ EQM ประจำวัน ====================');
  console.log(result.message);
  console.log('=========================================================================');

  // ปิดการส่งแจ้งเตือนเข้า Telegram ไว้ชั่วคราว (ส่งเฉพาะ App Notification + FCM)
  const allowFcm = sendFcm && isChannelEnabled('fcm');
  const telegram = { sent: false, error: null, chunks: 0, skipped: true };

  const notifications = [];
  let totalFcmSent = 0;
  let totalFcmFailed = 0;

  for (const recipientUserId of targetUserIds) {
    const notif = await createAppNotification(recipientUserId, {
      type: 'eqm_loki_daily',
      title: '📊 สรุปประสิทธิภาพระบบ EQM ประจำวัน',
      full_content: result.message,
      ref_type: 'eqm-cron',
    });
    notifications.push(notif);

    if (allowFcm) {
      const fcmRes = await sendFcmPush(recipientUserId, {
        title: notif.title,
        body: notif.body_preview,
        data: {
          type: 'eqm_loki_daily',
          source: 'eqm-cron',
          notification_id: String(notif.id),
          url: `./?notification=${notif.id}`,
        },
      });
      totalFcmSent += fcmRes.sent_count || 0;
      totalFcmFailed += fcmRes.failed_count || 0;
      console.log(
        `[FCM] แจ้งเตือนสรุป EQM ประจำวัน (user #${recipientUserId}): สำเร็จ ${fcmRes.sent_count}, ล้มเหลว ${fcmRes.failed_count}${
          fcmRes.error ? ` (${fcmRes.error})` : ''
        }`
      );
    }
  }

  const fcm = allowFcm
    ? { sent_count: totalFcmSent, failed_count: totalFcmFailed, skipped: false }
    : { sent_count: 0, failed_count: 0, skipped: true };

  console.log(
    `[EQM Loki] เสร็จสิ้น (status=${result.status}, recipients=${targetUserIds.length}, telegram=${telegram.sent})`
  );

  return {
    ...result,
    telegram,
    notification: notifications[0] || null,
    notifications,
    fcm,
  };
}

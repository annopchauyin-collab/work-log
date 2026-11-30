import crypto from 'node:crypto';
import { getDb } from '../db/index.js';
import { env } from '../config/env.js';
import { recordAiUsage } from './aiUsageService.js';

const GEMINI_UPSTREAM_BASE = 'https://generativelanguage.googleapis.com';

export function hashGatewayKey(rawKey) {
  return crypto.createHash('sha256').update(String(rawKey || '')).digest('hex');
}

function generateRawKey() {
  return `wl_gw_${crypto.randomBytes(24).toString('base64url')}`;
}

function getCurrentMonthPrefix() {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
}

function getMonthSpendUsd(keyId, monthPrefix = getCurrentMonthPrefix()) {
  const db = getDb();
  const row = db
    .prepare(
      `SELECT COALESCE(SUM(estimated_cost_usd), 0) AS spend_usd,
              COALESCE(SUM(total_tokens), 0) AS total_tokens,
              COUNT(*) AS requests
       FROM ai_usage_logs
       WHERE ref_type = 'gateway_key' AND ref_id = ? AND substr(created_at, 1, 7) = ?`
    )
    .get(Number(keyId), monthPrefix);
  return {
    month_spend_usd: Number((row?.spend_usd || 0).toFixed(6)),
    month_tokens: row?.total_tokens || 0,
    month_requests: row?.requests || 0,
  };
}

function mapKeyRow(row) {
  if (!row) return null;
  const stats = getMonthSpendUsd(row.id);
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    key_prefix: row.key_prefix,
    is_active: Boolean(row.is_active),
    monthly_budget_usd: row.monthly_budget_usd !== null ? Number(row.monthly_budget_usd) : null,
    last_used_at: row.last_used_at,
    created_at: row.created_at,
    ...stats,
  };
}

export function listGatewayKeys() {
  const db = getDb();
  const rows = db
    .prepare('SELECT * FROM ai_gateway_keys ORDER BY is_active DESC, id DESC')
    .all();
  return rows.map(mapKeyRow);
}

export function createGatewayKey({ name, description = null, monthly_budget_usd = null }) {
  const db = getDb();
  const rawKey = generateRawKey();
  const keyHash = hashGatewayKey(rawKey);
  const keyPrefix = `${rawKey.slice(0, 12)}...${rawKey.slice(-4)}`;
  const nowIso = new Date().toISOString();

  const info = db
    .prepare(
      `INSERT INTO ai_gateway_keys (name, description, key_prefix, key_hash, is_active, monthly_budget_usd, created_at)
       VALUES (?, ?, ?, ?, 1, ?, ?)`
    )
    .run(
      name.trim(),
      description ? description.trim() : null,
      keyPrefix,
      keyHash,
      monthly_budget_usd !== null && monthly_budget_usd !== undefined ? Number(monthly_budget_usd) : null,
      nowIso
    );

  const created = mapKeyRow(
    db.prepare('SELECT * FROM ai_gateway_keys WHERE id = ?').get(Number(info.lastInsertRowid))
  );
  return { ...created, raw_key: rawKey };
}

export function updateGatewayKey(id, data) {
  const db = getDb();
  const existing = db.prepare('SELECT * FROM ai_gateway_keys WHERE id = ?').get(Number(id));
  if (!existing) return null;

  const nextName = data.name !== undefined ? data.name.trim() : existing.name;
  const nextDesc = data.description !== undefined ? (data.description ? data.description.trim() : null) : existing.description;
  const nextActive = data.is_active !== undefined ? (data.is_active ? 1 : 0) : existing.is_active;
  const nextBudget =
    data.monthly_budget_usd !== undefined
      ? data.monthly_budget_usd !== null
        ? Number(data.monthly_budget_usd)
        : null
      : existing.monthly_budget_usd;

  db.prepare(
    `UPDATE ai_gateway_keys
     SET name = ?, description = ?, is_active = ?, monthly_budget_usd = ?
     WHERE id = ?`
  ).run(nextName, nextDesc, nextActive, nextBudget, Number(id));

  return mapKeyRow(db.prepare('SELECT * FROM ai_gateway_keys WHERE id = ?').get(Number(id)));
}

export function deleteGatewayKey(id) {
  const db = getDb();
  const res = db.prepare('DELETE FROM ai_gateway_keys WHERE id = ?').run(Number(id));
  return res.changes > 0;
}

export function extractGatewayKeyFromRequest(request) {
  const headerKey = request.headers['x-goog-api-key'] || request.headers['x-api-key'];
  if (headerKey) return String(headerKey).trim();

  const auth = String(request.headers.authorization || '').trim();
  if (/^Bearer\s+/i.test(auth)) {
    return auth.replace(/^Bearer\s+/i, '').trim();
  }

  const queryKey = request.query?.key;
  if (queryKey) return String(queryKey).trim();
  return '';
}

export function authenticateGatewayKey(rawKey) {
  if (!rawKey) return null;
  const db = getDb();
  const keyHash = hashGatewayKey(rawKey);
  const row = db
    .prepare('SELECT * FROM ai_gateway_keys WHERE key_hash = ?')
    .get(keyHash);
  if (!row || !row.is_active) return null;

  const stats = getMonthSpendUsd(row.id);
  const budget = row.monthly_budget_usd !== null ? Number(row.monthly_budget_usd) : null;
  const budgetExceeded = budget !== null && stats.month_spend_usd >= budget;

  return { keyRow: row, budgetExceeded, monthSpendUsd: stats.month_spend_usd, budget };
}

function extractModelAndAction(modelAction) {
  const raw = String(modelAction || '');
  const colonIdx = raw.indexOf(':');
  if (colonIdx === -1) return { model: raw, action: '' };
  return {
    model: raw.slice(0, colonIdx),
    action: raw.slice(colonIdx + 1),
  };
}

export async function forwardGeminiProxyRequest({
  version = 'v1beta',
  modelAction,
  query = {},
  body,
  keyRow,
  abortSignal,
  fetchImpl = fetch,
}) {
  if (!env.geminiApiKey || env.geminiApiKey === 'your-gemini-api-key') {
    return {
      statusCode: 503,
      payload: {
        error: {
          code: 503,
          message: 'Upstream GEMINI_API_KEY is not configured on Worklog Hub.',
          status: 'UNAVAILABLE',
        },
      },
    };
  }

  const safeVersion = version === 'v1' ? 'v1' : 'v1beta';
  const { model, action } = extractModelAndAction(modelAction);

  // Strip gateway key from query string before forwarding
  const upstreamParams = new URLSearchParams();
  for (const [k, v] of Object.entries(query || {})) {
    if (k === 'key' || v === undefined || v === null) continue;
    upstreamParams.set(k, String(v));
  }
  const qs = upstreamParams.toString();
  const upstreamUrl = `${GEMINI_UPSTREAM_BASE}/${safeVersion}/models/${encodeURIComponent(model)}${
    action ? `:${action}` : ''
  }${qs ? `?${qs}` : ''}`;

  const started = Date.now();
  const timeoutMs = Math.max(5000, Number(env.geminiTimeoutMs) || 60000);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error('Gateway upstream timeout')), timeoutMs);

  const onCallerAbort = () => controller.abort(new Error('Client disconnected'));
  if (abortSignal) {
    if (abortSignal.aborted) onCallerAbort();
    else abortSignal.addEventListener('abort', onCallerAbort, { once: true });
  }

  try {
    const res = await fetchImpl(upstreamUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': env.geminiApiKey,
      },
      body: JSON.stringify(body || {}),
      signal: controller.signal,
    });

    const text = await res.text();
    let jsonPayload = null;
    try {
      jsonPayload = JSON.parse(text);
    } catch {
      jsonPayload = { raw: text };
    }

    const durationMs = Date.now() - started;
    const db = getDb();
    db.prepare('UPDATE ai_gateway_keys SET last_used_at = ? WHERE id = ?').run(
      new Date().toISOString(),
      keyRow.id
    );

    if (res.ok) {
      recordAiUsage({
        feature: 'ai_gateway',
        step: keyRow.name,
        model: jsonPayload?.modelVersion || model || 'unknown',
        status: 'success',
        duration_ms: durationMs,
        response: jsonPayload,
        ref_type: 'gateway_key',
        ref_id: keyRow.id,
      });
    } else {
      const errMsg = jsonPayload?.error?.message || `Upstream HTTP ${res.status}`;
      recordAiUsage({
        feature: 'ai_gateway',
        step: keyRow.name,
        model: model || 'unknown',
        status: 'error',
        duration_ms: durationMs,
        ref_type: 'gateway_key',
        ref_id: keyRow.id,
        error_message: errMsg,
      });
    }

    return {
      statusCode: res.status,
      payload: jsonPayload,
    };
  } catch (err) {
    const isTimeout =
      String(err?.message || '').includes('timeout') || err?.name === 'AbortError';
    recordAiUsage({
      feature: 'ai_gateway',
      step: keyRow.name,
      model: model || 'unknown',
      status: isTimeout ? 'timeout' : 'error',
      duration_ms: Date.now() - started,
      ref_type: 'gateway_key',
      ref_id: keyRow.id,
      error_message: err?.message || 'Gateway proxy failed',
    });

    return {
      statusCode: 504,
      payload: {
        error: {
          code: 504,
          message: err?.message || 'Upstream Gemini request timed out or aborted.',
          status: 'DEADLINE_EXCEEDED',
        },
      },
    };
  } finally {
    clearTimeout(timer);
    if (abortSignal) {
      abortSignal.removeEventListener('abort', onCallerAbort);
    }
  }
}

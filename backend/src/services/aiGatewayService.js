import crypto from 'node:crypto';
import { query, queryOne } from '../db/index.js';
import { env } from '../config/env.js';
import { recordAiUsage } from './aiUsageService.js';
import { getUserGeminiApiKey } from './userService.js';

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

async function getMonthSpendUsd(userId, keyId, monthPrefix = getCurrentMonthPrefix()) {
  const row = await queryOne(
    `SELECT COALESCE(SUM(estimated_cost_usd), 0)::double precision AS spend_usd,
            COALESCE(SUM(total_tokens), 0)::bigint AS total_tokens,
            COUNT(*)::int AS requests
     FROM ai_usage_logs
     WHERE user_id = $1 AND ref_type = 'gateway_key' AND ref_id = $2
       AND to_char(created_at AT TIME ZONE 'Asia/Bangkok', 'YYYY-MM') = $3`,
    [Number(userId), Number(keyId), monthPrefix]
  );
  return {
    month_spend_usd: Number(Number(row?.spend_usd || 0).toFixed(6)),
    month_tokens: Number(row?.total_tokens || 0),
    month_requests: Number(row?.requests || 0),
  };
}

async function mapKeyRow(row) {
  if (!row) return null;
  const stats = await getMonthSpendUsd(row.user_id, row.id);
  return {
    id: row.id,
    user_id: row.user_id,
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

export async function listGatewayKeys(userId) {
  const { rows } = await query(
    'SELECT * FROM ai_gateway_keys WHERE user_id = $1 ORDER BY is_active DESC, id DESC',
    [Number(userId)]
  );
  return Promise.all(rows.map(mapKeyRow));
}

export async function createGatewayKey(userId, { name, description = null, monthly_budget_usd = null }) {
  const rawKey = generateRawKey();
  const keyHash = hashGatewayKey(rawKey);
  const keyPrefix = `${rawKey.slice(0, 12)}...${rawKey.slice(-4)}`;

  const row = await queryOne(
    `INSERT INTO ai_gateway_keys (user_id, name, description, key_prefix, key_hash, is_active, monthly_budget_usd)
     VALUES ($1, $2, $3, $4, $5, TRUE, $6)
     RETURNING *`,
    [
      Number(userId),
      name.trim(),
      description ? description.trim() : null,
      keyPrefix,
      keyHash,
      monthly_budget_usd !== null && monthly_budget_usd !== undefined ? Number(monthly_budget_usd) : null,
    ]
  );

  return { ...(await mapKeyRow(row)), raw_key: rawKey };
}

export async function updateGatewayKey(userId, id, data) {
  const existing = await queryOne(
    'SELECT * FROM ai_gateway_keys WHERE id = $1 AND user_id = $2',
    [Number(id), Number(userId)]
  );
  if (!existing) return null;

  const nextName = data.name !== undefined ? data.name.trim() : existing.name;
  const nextDesc =
    data.description !== undefined ? (data.description ? data.description.trim() : null) : existing.description;
  const nextActive = data.is_active !== undefined ? Boolean(data.is_active) : existing.is_active;
  const nextBudget =
    data.monthly_budget_usd !== undefined
      ? data.monthly_budget_usd !== null
        ? Number(data.monthly_budget_usd)
        : null
      : existing.monthly_budget_usd;

  const row = await queryOne(
    `UPDATE ai_gateway_keys
     SET name = $1, description = $2, is_active = $3, monthly_budget_usd = $4
     WHERE id = $5 AND user_id = $6
     RETURNING *`,
    [nextName, nextDesc, nextActive, nextBudget, Number(id), Number(userId)]
  );
  return mapKeyRow(row);
}

export async function deleteGatewayKey(userId, id) {
  const res = await query('DELETE FROM ai_gateway_keys WHERE id = $1 AND user_id = $2', [
    Number(id),
    Number(userId),
  ]);
  return res.rowCount > 0;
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

export async function authenticateGatewayKey(rawKey) {
  if (!rawKey) return null;
  const keyHash = hashGatewayKey(rawKey);
  const row = await queryOne(
    `SELECT gk.*, u.is_active AS user_active
     FROM ai_gateway_keys gk
     JOIN users u ON u.id = gk.user_id
     WHERE gk.key_hash = $1`,
    [keyHash]
  );
  if (!row || !row.is_active || !row.user_active) return null;

  const stats = await getMonthSpendUsd(row.user_id, row.id);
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
  query: reqQuery = {},
  body,
  keyRow,
  abortSignal,
  fetchImpl = fetch,
}) {
  // v2 BYOK: use the gateway key owner's personal Gemini API Key
  const userGeminiKey = await getUserGeminiApiKey(keyRow.user_id);
  if (!userGeminiKey) {
    return {
      statusCode: 400,
      payload: {
        error: {
          code: 400,
          message: 'Owner of this AI Gateway key has not configured a personal Gemini API Key in Worklog Hub.',
          status: 'FAILED_PRECONDITION',
        },
      },
    };
  }

  const safeVersion = version === 'v1' ? 'v1' : 'v1beta';
  const { model, action } = extractModelAndAction(modelAction);

  const upstreamParams = new URLSearchParams();
  for (const [k, v] of Object.entries(reqQuery || {})) {
    if (k === 'key' || v === undefined || v === null) continue;
    upstreamParams.set(k, String(v));
  }
  const qs = upstreamParams.toString();
  const upstreamUrl = `${GEMINI_UPSTREAM_BASE}/${safeVersion}/models/${encodeURIComponent(model)}${
    action ? `:${action}` : ''
  }${qs ? `?${qs}` : ''}`;

  const started = Date.now();
  const timeoutMs = Math.max(5000, Number(env.geminiTimeoutMs) || 120000);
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
        'x-goog-api-key': userGeminiKey,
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
    await query('UPDATE ai_gateway_keys SET last_used_at = NOW() WHERE id = $1', [keyRow.id]);

    if (res.ok) {
      await recordAiUsage({
        userId: keyRow.user_id,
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
      await recordAiUsage({
        userId: keyRow.user_id,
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

    return { statusCode: res.status, payload: jsonPayload };
  } catch (err) {
    const isTimeout = String(err?.message || '').includes('timeout') || err?.name === 'AbortError';
    await recordAiUsage({
      userId: keyRow.user_id,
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

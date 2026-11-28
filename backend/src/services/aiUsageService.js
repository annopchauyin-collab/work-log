import { getDb } from '../db/index.js';
import { env } from '../config/env.js';

// Official Google AI Studio Paid Tier pricing per 1M tokens (USD)
// Output pricing in Gemini API includes thinking tokens.
export const MODEL_PRICING_PER_1M_USD = [
  { prefix: 'gemini-4-hydrogen', label: 'Gemini 4 Hydrogen', input: 1.5, output: 7.5, cached: 0.075 },
  { prefix: 'gemini-3.8-flash', label: 'Gemini 3.8 Flash', input: 1.5, output: 7.5, cached: 0.15 },
  { prefix: 'gemini-3.6-flash', label: 'Gemini 3.6 Flash', input: 1.5, output: 7.5, cached: 0.15 },
  { prefix: 'gemini-3.5-flash-lite', label: 'Gemini 3.5 Flash-Lite', input: 0.3, output: 2.5, cached: 0.03 },
  { prefix: 'gemini-3.5-flash', label: 'Gemini 3.5 Flash', input: 1.5, output: 9.0, cached: 0.15 },
  { prefix: 'gemini-3.1-flash-lite', label: 'Gemini 3.1 Flash-Lite', input: 0.25, output: 1.5, cached: 0.025 },
  { prefix: 'gemini-3.1-pro', label: 'Gemini 3.1 Pro', input: 2.0, output: 12.0, cached: 0.2 },
  { prefix: 'gemini-2.5-flash-lite', label: 'Gemini 2.5 Flash-Lite', input: 0.1, output: 0.4, cached: 0.01 },
  { prefix: 'gemini-2.5-flash', label: 'Gemini 2.5 Flash', input: 0.3, output: 2.5, cached: 0.03 },
  { prefix: 'gemini-2.5-pro', label: 'Gemini 2.5 Pro', input: 1.25, output: 10.0, cached: 0.125 },
];

const FALLBACK_RATE = { input: 0.3, output: 2.5, cached: 0.03 };

export function getModelPricing(modelName) {
  const m = String(modelName || '').toLowerCase();
  for (const entry of MODEL_PRICING_PER_1M_USD) {
    if (m.startsWith(entry.prefix)) return entry;
  }
  return FALLBACK_RATE;
}

export function extractUsageMetadata(response) {
  const meta = response?.usageMetadata || {};
  const prompt_tokens = Number(meta.promptTokenCount || 0);
  const output_tokens = Number(meta.candidatesTokenCount || 0);
  const thoughts_tokens = Number(meta.thoughtsTokenCount || 0);
  const cached_tokens = Number(meta.cachedContentTokenCount || 0);
  const rawTotal = Number(meta.totalTokenCount || 0);
  const total_tokens = rawTotal > 0 ? rawTotal : prompt_tokens + output_tokens + thoughts_tokens;
  return {
    prompt_tokens,
    output_tokens,
    thoughts_tokens,
    cached_tokens,
    total_tokens,
  };
}

export function calculateCostUsd(modelName, usage) {
  const rate = getModelPricing(modelName);
  const nonCachedInput = Math.max(0, (usage.prompt_tokens || 0) - (usage.cached_tokens || 0));
  const cachedInput = Math.max(0, usage.cached_tokens || 0);
  // Gemini bills output tokens + thinking tokens at the output token rate
  const billableOutput = Math.max(0, (usage.output_tokens || 0) + (usage.thoughts_tokens || 0));
  const usd =
    (nonCachedInput * rate.input +
      cachedInput * (rate.cached ?? rate.input * 0.1) +
      billableOutput * rate.output) /
    1_000_000;
  return Number(usd.toFixed(8));
}

export function recordAiUsage({
  feature,
  step = null,
  model = 'unknown',
  status = 'success',
  duration_ms = 0,
  response = null,
  ref_type = null,
  ref_id = null,
  error_message = null,
}) {
  const usage = response ? extractUsageMetadata(response) : {
    prompt_tokens: 0,
    output_tokens: 0,
    thoughts_tokens: 0,
    cached_tokens: 0,
    total_tokens: 0,
  };
  const estimated_cost_usd = status === 'success' ? calculateCostUsd(model, usage) : 0;
  const created_at = new Date().toISOString();

  try {
    const db = getDb();
    db.prepare(
      `INSERT INTO ai_usage_logs
         (feature, step, model, status, duration_ms, prompt_tokens, output_tokens, thoughts_tokens, cached_tokens, total_tokens, estimated_cost_usd, ref_type, ref_id, error_message, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      feature,
      step,
      String(model || 'unknown'),
      status,
      Math.max(0, Math.round(Number(duration_ms) || 0)),
      usage.prompt_tokens,
      usage.output_tokens,
      usage.thoughts_tokens,
      usage.cached_tokens,
      usage.total_tokens,
      estimated_cost_usd,
      ref_type,
      ref_id !== null && ref_id !== undefined ? Number(ref_id) : null,
      error_message ? String(error_message).slice(0, 500) : null,
      created_at
    );
  } catch {
    // Never block primary AI flow if logging fails
  }

  return {
    model: String(model || 'unknown'),
    ...usage,
    estimated_cost_usd,
    estimated_cost_thb: Number((estimated_cost_usd * env.usdToThbRate).toFixed(6)),
    duration_ms: Math.max(0, Math.round(Number(duration_ms) || 0)),
  };
}

export function aggregateUsageSummaries(list = []) {
  const valid = list.filter(Boolean);
  if (valid.length === 0) return null;
  const agg = {
    models: Array.from(new Set(valid.map((u) => u.model).filter(Boolean))),
    model: valid[valid.length - 1].model,
    calls: valid.length,
    prompt_tokens: 0,
    output_tokens: 0,
    thoughts_tokens: 0,
    cached_tokens: 0,
    total_tokens: 0,
    estimated_cost_usd: 0,
    duration_ms: 0,
  };
  for (const u of valid) {
    agg.prompt_tokens += u.prompt_tokens || 0;
    agg.output_tokens += u.output_tokens || 0;
    agg.thoughts_tokens += u.thoughts_tokens || 0;
    agg.cached_tokens += u.cached_tokens || 0;
    agg.total_tokens += u.total_tokens || 0;
    agg.estimated_cost_usd += u.estimated_cost_usd || 0;
    agg.duration_ms += u.duration_ms || 0;
  }
  agg.estimated_cost_usd = Number(agg.estimated_cost_usd.toFixed(8));
  agg.estimated_cost_thb = Number((agg.estimated_cost_usd * env.usdToThbRate).toFixed(6));
  return agg;
}

export function getLatestUsageForRef(refType, refId) {
  const db = getDb();
  const row = db
    .prepare(
      `SELECT model, prompt_tokens, output_tokens, thoughts_tokens, cached_tokens, total_tokens, estimated_cost_usd, duration_ms
       FROM ai_usage_logs
       WHERE ref_type = ? AND ref_id = ? AND status = 'success'
       ORDER BY id DESC
       LIMIT 1`
    )
    .get(refType, Number(refId));
  if (!row) return null;
  return {
    ...row,
    estimated_cost_thb: Number((row.estimated_cost_usd * env.usdToThbRate).toFixed(6)),
  };
}

export function getAiUsageSummary({
  days = 30,
  start_date = null,
  end_date = null,
  feature = null,
  model = null,
  limit = 100,
} = {}) {
  const db = getDb();
  const where = [];
  const params = [];

  let periodDays = Number(days) || 30;
  if (start_date) {
    where.push('substr(created_at, 1, 10) >= ?');
    params.push(start_date);
  } else if (days && Number(days) > 0) {
    const d = new Date();
    d.setDate(d.getDate() - (Number(days) - 1));
    const iso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    where.push('substr(created_at, 1, 10) >= ?');
    params.push(iso);
  }
  if (end_date) {
    where.push('substr(created_at, 1, 10) <= ?');
    params.push(end_date);
  }
  if (feature) {
    where.push('feature = ?');
    params.push(feature);
  }
  if (model) {
    where.push('model = ?');
    params.push(model);
  }

  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';

  const totals = db
    .prepare(
      `SELECT
         COUNT(*) AS total_requests,
         SUM(CASE WHEN status = 'success' THEN 1 ELSE 0 END) AS success_requests,
         SUM(CASE WHEN status != 'success' THEN 1 ELSE 0 END) AS error_requests,
         COALESCE(SUM(prompt_tokens), 0) AS prompt_tokens,
         COALESCE(SUM(output_tokens), 0) AS output_tokens,
         COALESCE(SUM(thoughts_tokens), 0) AS thoughts_tokens,
         COALESCE(SUM(cached_tokens), 0) AS cached_tokens,
         COALESCE(SUM(total_tokens), 0) AS total_tokens,
         COALESCE(SUM(estimated_cost_usd), 0) AS estimated_cost_usd,
         COALESCE(AVG(CASE WHEN status = 'success' THEN duration_ms END), 0) AS avg_duration_ms,
         COUNT(DISTINCT substr(created_at, 1, 10)) AS active_days
       FROM ai_usage_logs
       ${whereSql}`
    )
    .get(...params);

  const byFeature = db
    .prepare(
      `SELECT
         feature,
         COUNT(*) AS requests,
         COALESCE(SUM(total_tokens), 0) AS total_tokens,
         COALESCE(SUM(estimated_cost_usd), 0) AS estimated_cost_usd
       FROM ai_usage_logs
       ${whereSql}
       GROUP BY feature
       ORDER BY estimated_cost_usd DESC, total_tokens DESC`
    )
    .all(...params);

  const byModel = db
    .prepare(
      `SELECT
         model,
         COUNT(*) AS requests,
         COALESCE(SUM(prompt_tokens), 0) AS prompt_tokens,
         COALESCE(SUM(output_tokens + thoughts_tokens), 0) AS output_tokens,
         COALESCE(SUM(total_tokens), 0) AS total_tokens,
         COALESCE(SUM(estimated_cost_usd), 0) AS estimated_cost_usd
       FROM ai_usage_logs
       ${whereSql}
       GROUP BY model
       ORDER BY estimated_cost_usd DESC, total_tokens DESC`
    )
    .all(...params);

  const byDay = db
    .prepare(
      `SELECT
         substr(created_at, 1, 10) AS date,
         COUNT(*) AS requests,
         COALESCE(SUM(total_tokens), 0) AS total_tokens,
         COALESCE(SUM(estimated_cost_usd), 0) AS estimated_cost_usd
       FROM ai_usage_logs
       ${whereSql}
       GROUP BY substr(created_at, 1, 10)
       ORDER BY date DESC
       LIMIT 31`
    )
    .all(...params)
    .reverse();

  const safeLimit = Math.min(Math.max(1, Number(limit) || 100), 300);
  const logs = db
    .prepare(
      `SELECT *
       FROM ai_usage_logs
       ${whereSql}
       ORDER BY id DESC
       LIMIT ?`
    )
    .all(...params, safeLimit);

  // Project monthly cost based on active days (at least 1 day) or periodDays
  const denomDays = Math.max(1, Math.min(periodDays, totals.active_days > 0 ? periodDays : 30));
  const projectedMonthlyUsd =
    totals.active_days > 0 ? Number(((totals.estimated_cost_usd / denomDays) * 30).toFixed(6)) : 0;

  return {
    usd_to_thb_rate: env.usdToThbRate,
    kpis: {
      total_requests: totals.total_requests || 0,
      success_requests: totals.success_requests || 0,
      error_requests: totals.error_requests || 0,
      prompt_tokens: totals.prompt_tokens || 0,
      output_tokens: totals.output_tokens || 0,
      thoughts_tokens: totals.thoughts_tokens || 0,
      cached_tokens: totals.cached_tokens || 0,
      total_tokens: totals.total_tokens || 0,
      estimated_cost_usd: Number((totals.estimated_cost_usd || 0).toFixed(6)),
      projected_monthly_usd: projectedMonthlyUsd,
      avg_duration_ms: Math.round(totals.avg_duration_ms || 0),
      active_days: totals.active_days || 0,
    },
    by_feature: byFeature,
    by_model: byModel,
    by_day: byDay,
    logs,
    pricing_table: MODEL_PRICING_PER_1M_USD,
  };
}

export function clearAiUsageLogs() {
  const db = getDb();
  db.prepare('DELETE FROM ai_usage_logs').run();
}

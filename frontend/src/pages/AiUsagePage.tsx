import React, { useCallback, useEffect, useState } from 'react';
import {
  ChevronDown,
  ChevronUp,
  Clock,
  Coins,
  Cpu,
  KeyRound,
  Loader2,
  RefreshCw,
  Trash2,
  TrendingUp,
  Zap,
} from 'lucide-react';
import { api } from '../api/client';
import type { AiUsageSummaryResponse } from '../types';
import { GatewayKeysModal } from '../components/GatewayKeysModal';
import {
  formatThb,
  formatUsd,
  getSavedThbRate,
  THB_RATE_STORAGE_KEY,
} from '../components/AiUsageBadge';

const FEATURE_META: Record<string, { label: string; cls: string }> = {
  ai_chat: { label: 'AI Chat', cls: 'bg-indigo-50 text-indigo-700 border-indigo-200' },
  summarize: { label: 'สรุปงาน', cls: 'bg-sky-50 text-sky-700 border-sky-200' },
  commit_risk: { label: 'ตรวจ Commit', cls: 'bg-amber-50 text-amber-800 border-amber-200' },
  weekly_digest: { label: 'Weekly Digest', cls: 'bg-emerald-50 text-emerald-700 border-emerald-200' },
  eqm_loki_daily: { label: 'EQM Loki Daily', cls: 'bg-violet-50 text-violet-700 border-violet-200' },
  grafana_webhook: { label: 'Grafana Webhook', cls: 'bg-rose-50 text-rose-700 border-rose-200' },
  ai_gateway: { label: 'AI Gateway', cls: 'bg-violet-50 text-violet-700 border-violet-200' },
};

function formatDateTimeTh(iso: string) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('th-TH', {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export const AiUsagePage: React.FC = () => {
  const [days, setDays] = useState<number>(30);
  const [feature, setFeature] = useState('');
  const [thbRate, setThbRate] = useState<number>(() => getSavedThbRate(35));
  const [rateInput, setRateInput] = useState<string>(() => String(getSavedThbRate(35)));
  const [data, setData] = useState<AiUsageSummaryResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [showPricing, setShowPricing] = useState(false);
  const [keysModalOpen, setKeysModalOpen] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.getAiUsage({
        days: days > 0 ? days : 0,
        feature: feature || undefined,
        limit: 120,
      });
      setData(res);
      if (!localStorage.getItem(THB_RATE_STORAGE_KEY) && res.usd_to_thb_rate > 0) {
        setThbRate(res.usd_to_thb_rate);
        setRateInput(String(res.usd_to_thb_rate));
      }
    } finally {
      setLoading(false);
    }
  }, [days, feature]);

  useEffect(() => {
    load();
  }, [load]);

  const handleRateChange = (val: string) => {
    setRateInput(val);
    const n = Number(val);
    if (Number.isFinite(n) && n > 0 && n < 200) {
      setThbRate(n);
      try {
        localStorage.setItem(THB_RATE_STORAGE_KEY, String(n));
      } catch {
        // Ignore storage error
      }
    }
  };

  const handleClear = async () => {
    if (!window.confirm('ต้องการล้างประวัติ AI Usage Logs ทั้งหมดใช่หรือไม่?')) return;
    await api.clearAiUsage();
    await load();
  };

  const kpis = data?.kpis;
  const maxFeatureTokens = Math.max(
    1,
    ...(data?.by_feature.map((f) => f.total_tokens) || [1])
  );

  return (
    <div className="space-y-4 sm:space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-lg font-bold text-slate-900 flex items-center gap-2">
            <Zap className="w-5 h-5 text-amber-500" />
            AI Usage &amp; ประเมินค่าใช้จ่าย
          </h1>
          <p className="text-xs text-slate-500">
            ติดตามปริมาณ Token และประมาณการค่าใช้จ่าย Paid Tier (USD / บาท) แยกตามฟีเจอร์และโมเดล
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setKeysModalOpen(true)}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-medium shadow-sm"
          >
            <KeyRound className="w-3.5 h-3.5" />
            <span>Gateway Keys</span>
          </button>
          <button
            type="button"
            onClick={load}
            className="p-2 rounded-lg border border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
            title="รีเฟรช"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
          </button>
          <button
            type="button"
            onClick={handleClear}
            className="inline-flex items-center gap-1 px-3 py-2 rounded-lg border border-slate-200 bg-white text-xs font-medium text-slate-600 hover:text-rose-600 hover:bg-rose-50"
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">ล้าง Log</span>
          </button>
        </div>
      </div>

      {/* iPhone-friendly Controls */}
      <div className="bg-white border border-slate-200 rounded-xl p-3 sm:p-4 shadow-sm flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
          {(
            [
              [7, '7 วัน'],
              [30, '30 วัน'],
              [90, '90 วัน'],
              [0, 'ทั้งหมด'],
            ] as const
          ).map(([d, label]) => (
            <button
              key={d}
              type="button"
              onClick={() => setDays(d)}
              className={`px-3 py-2 sm:py-1.5 rounded-lg text-xs font-medium whitespace-nowrap transition ${
                days === d
                  ? 'bg-indigo-600 text-white shadow-sm'
                  : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="grid grid-cols-2 sm:flex sm:items-center gap-2">
          <select
            value={feature}
            onChange={(e) => setFeature(e.target.value)}
            className="rounded-lg border border-slate-200 bg-white px-2.5 py-2 sm:py-1.5 text-base sm:text-xs text-slate-700"
          >
            <option value="">ทุกฟีเจอร์</option>
            <option value="ai_chat">AI Chat</option>
            <option value="summarize">สรุปงาน</option>
            <option value="commit_risk">ตรวจ Commit</option>
            <option value="weekly_digest">Weekly Digest</option>
            <option value="eqm_loki_daily">EQM Loki Daily</option>
            <option value="grafana_webhook">Grafana Webhook</option>
            <option value="ai_gateway">AI Gateway (แอปอื่น)</option>
          </select>

          <label className="inline-flex items-center justify-between sm:justify-start gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-200 bg-slate-50 text-xs text-slate-600">
            <span className="whitespace-nowrap">1 USD =</span>
            <input
              type="number"
              step="0.5"
              min="1"
              max="200"
              value={rateInput}
              onChange={(e) => handleRateChange(e.target.value)}
              className="w-16 rounded border border-slate-200 bg-white px-1.5 py-0.5 text-base sm:text-xs font-mono text-right text-slate-900"
            />
            <span>฿</span>
          </label>
        </div>
      </div>

      {/* KPI Cards (2x2 on iPhone, 4 cols on Desktop) */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="bg-white border border-slate-200 rounded-xl p-3.5 sm:p-4 shadow-sm">
          <div className="flex items-center justify-between text-[11px] sm:text-xs text-slate-500">
            <span>ค่าใช้จ่ายช่วงนี้</span>
            <Coins className="w-4 h-4 text-emerald-500 shrink-0" />
          </div>
          <p className="mt-1 text-xl sm:text-2xl font-bold text-slate-900">
            {loading && !kpis ? '...' : formatThb(kpis?.estimated_cost_usd || 0, thbRate)}
          </p>
          <p className="text-[11px] font-mono text-slate-500 mt-0.5">
            {formatUsd(kpis?.estimated_cost_usd || 0)} USD
          </p>
        </div>

        <div className="bg-indigo-50/60 border border-indigo-200 rounded-xl p-3.5 sm:p-4 shadow-sm">
          <div className="flex items-center justify-between text-[11px] sm:text-xs text-indigo-700 font-medium">
            <span>คาดการณ์ / เดือน</span>
            <TrendingUp className="w-4 h-4 text-indigo-600 shrink-0" />
          </div>
          <p className="mt-1 text-xl sm:text-2xl font-bold text-indigo-900">
            {loading && !kpis ? '...' : formatThb(kpis?.projected_monthly_usd || 0, thbRate)}
          </p>
          <p className="text-[11px] font-mono text-indigo-600/80 mt-0.5">
            ~{formatUsd(kpis?.projected_monthly_usd || 0)} / 30 วัน
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-3.5 sm:p-4 shadow-sm">
          <div className="flex items-center justify-between text-[11px] sm:text-xs text-slate-500">
            <span>Token รวมทั้งหมด</span>
            <Cpu className="w-4 h-4 text-amber-500 shrink-0" />
          </div>
          <p className="mt-1 text-xl sm:text-2xl font-bold text-slate-900">
            {loading && !kpis ? '...' : (kpis?.total_tokens || 0).toLocaleString()}
          </p>
          <p className="text-[10px] sm:text-[11px] text-slate-500 mt-0.5 truncate">
            In {(kpis?.prompt_tokens || 0).toLocaleString()} • Out{' '}
            {((kpis?.output_tokens || 0) + (kpis?.thoughts_tokens || 0)).toLocaleString()}
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-3.5 sm:p-4 shadow-sm">
          <div className="flex items-center justify-between text-[11px] sm:text-xs text-slate-500">
            <span>Requests / ความเร็ว</span>
            <Clock className="w-4 h-4 text-sky-500 shrink-0" />
          </div>
          <p className="mt-1 text-xl sm:text-2xl font-bold text-slate-900">
            {loading && !kpis ? '...' : kpis?.total_requests ?? 0}
          </p>
          <p className="text-[10px] sm:text-[11px] text-slate-500 mt-0.5">
            เฉลี่ย {((kpis?.avg_duration_ms || 0) / 1000).toFixed(1)}s
            {kpis && kpis.error_requests > 0 ? ` • พลาด ${kpis.error_requests}` : ''}
          </p>
        </div>
      </div>

      {/* Breakdown by Feature & Model */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-4 shadow-sm space-y-3">
          <h2 className="text-sm font-semibold text-slate-900">แยกตามฟีเจอร์</h2>
          {!data || data.by_feature.length === 0 ? (
            <p className="text-xs text-slate-500 py-4 text-center">ยังไม่มีประวัติการใช้งาน AI</p>
          ) : (
            <div className="space-y-3">
              {data.by_feature.map((f) => {
                const meta = FEATURE_META[f.feature] || {
                  label: f.feature,
                  cls: 'bg-slate-100 text-slate-700 border-slate-200',
                };
                const pct = Math.max(4, Math.round((f.total_tokens / maxFeatureTokens) * 100));
                return (
                  <div key={f.feature} className="space-y-1">
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className={`px-2 py-0.5 rounded-full border font-medium ${meta.cls}`}>
                        {meta.label} ({f.requests})
                      </span>
                      <span className="font-mono text-slate-700 text-right">
                        {f.total_tokens.toLocaleString()} tok &bull;{' '}
                        <strong>{formatThb(f.estimated_cost_usd, thbRate)}</strong>
                      </span>
                    </div>
                    <div className="w-full h-2 rounded-full bg-slate-100 overflow-hidden">
                      <div
                        className="h-full rounded-full bg-indigo-500"
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4 shadow-sm space-y-3">
          <h2 className="text-sm font-semibold text-slate-900">แยกตามโมเดล</h2>
          {!data || data.by_model.length === 0 ? (
            <p className="text-xs text-slate-500 py-4 text-center">ยังไม่มีข้อมูลโมเดล</p>
          ) : (
            <div className="space-y-2.5">
              {data.by_model.map((m) => (
                <div
                  key={m.model}
                  className="p-2.5 rounded-lg bg-slate-50 border border-slate-200/80 flex flex-wrap items-center justify-between gap-2 text-xs"
                >
                  <div>
                    <p className="font-mono font-semibold text-slate-800">{m.model}</p>
                    <p className="text-[11px] text-slate-500">
                      {m.requests} ครั้ง &bull; In {m.prompt_tokens.toLocaleString()} / Out{' '}
                      {m.output_tokens.toLocaleString()}
                    </p>
                  </div>
                  <div className="text-right font-mono">
                    <p className="font-semibold text-slate-900">
                      {formatThb(m.estimated_cost_usd, thbRate)}
                    </p>
                    <p className="text-[10px] text-slate-500">
                      {formatUsd(m.estimated_cost_usd)}
                    </p>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Pricing Reference Accordion */}
      {data && data.pricing_table && (
        <div className="bg-white border border-slate-200 rounded-xl shadow-sm overflow-hidden">
          <button
            type="button"
            onClick={() => setShowPricing((v) => !v)}
            className="w-full px-4 py-3 flex items-center justify-between text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            <span>ตารางราคาอ้างอิง Gemini Paid Tier (USD ต่อ 1M Tokens)</span>
            {showPricing ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
          </button>
          {showPricing && (
            <div className="px-4 pb-3 overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="text-slate-500 border-b border-slate-200">
                  <tr>
                    <th className="py-1.5 pr-3">Model</th>
                    <th className="py-1.5 px-2 text-right">Input / 1M</th>
                    <th className="py-1.5 pl-2 text-right">Output+Think / 1M</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 font-mono">
                  {data.pricing_table.map((p) => (
                    <tr key={p.prefix}>
                      <td className="py-1.5 pr-3 text-slate-700">{p.prefix}</td>
                      <td className="py-1.5 px-2 text-right">${p.input.toFixed(2)}</td>
                      <td className="py-1.5 pl-2 text-right">${p.output.toFixed(2)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Logs Section: Mobile Cards (< md) + Desktop Table (>= md) */}
      <div className="bg-white border border-slate-200 rounded-xl shadow-sm overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between">
          <h2 className="text-sm font-semibold text-slate-900">
            ประวัติการเรียก AI ล่าสุด ({data?.logs.length ?? 0})
          </h2>
        </div>

        {loading && !data ? (
          <div className="p-8 flex justify-center text-slate-400">
            <Loader2 className="w-5 h-5 animate-spin" />
          </div>
        ) : !data || data.logs.length === 0 ? (
          <div className="p-8 text-center text-xs text-slate-500">
            ยังไม่มีประวัติการเรียกใช้งาน AI ในช่วงเวลานี้
          </div>
        ) : (
          <>
            {/* iPhone / Mobile Card List */}
            <div className="md:hidden divide-y divide-slate-100">
              {data.logs.map((log) => {
                const meta = FEATURE_META[log.feature] || {
                  label: log.feature,
                  cls: 'bg-slate-100 text-slate-700 border-slate-200',
                };
                return (
                  <div key={log.id} className="p-3.5 space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span
                          className={`px-2 py-0.5 rounded-full border text-[10px] font-semibold shrink-0 ${meta.cls}`}
                        >
                          {meta.label}
                        </span>
                        {log.step && (
                          <span className="text-[10px] text-slate-400 truncate">{log.step}</span>
                        )}
                      </div>
                      <span className="text-[11px] text-slate-400 shrink-0">
                        {formatDateTimeTh(log.created_at)}
                      </span>
                    </div>

                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="font-mono text-slate-700 truncate">{log.model}</span>
                      <span className="font-mono font-semibold text-slate-900 shrink-0">
                        {log.status === 'success'
                          ? `${log.total_tokens.toLocaleString()} tok • ${formatThb(log.estimated_cost_usd, thbRate)}`
                          : log.status.toUpperCase()}
                      </span>
                    </div>

                    <div className="flex items-center justify-between text-[11px] text-slate-500">
                      <span className="font-mono">
                        In {log.prompt_tokens.toLocaleString()} / Out{' '}
                        {log.output_tokens.toLocaleString()}
                        {log.thoughts_tokens > 0 ? ` / Think ${log.thoughts_tokens.toLocaleString()}` : ''}
                      </span>
                      <span>{(log.duration_ms / 1000).toFixed(1)}s</span>
                    </div>

                    {log.error_message && (
                      <p className="text-[11px] text-rose-600 break-words">{log.error_message}</p>
                    )}
                  </div>
                );
              })}
            </div>

            {/* Desktop Table */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                  <tr>
                    <th className="px-4 py-2.5">เวลา</th>
                    <th className="px-4 py-2.5">ฟีเจอร์</th>
                    <th className="px-4 py-2.5">โมเดล</th>
                    <th className="px-4 py-2.5 text-right">Input</th>
                    <th className="px-4 py-2.5 text-right">Output / Think</th>
                    <th className="px-4 py-2.5 text-right">รวม Token</th>
                    <th className="px-4 py-2.5 text-right">ค่าใช้จ่าย</th>
                    <th className="px-4 py-2.5 text-right">เวลาตอบ</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {data.logs.map((log) => {
                    const meta = FEATURE_META[log.feature] || {
                      label: log.feature,
                      cls: 'bg-slate-100 text-slate-700 border-slate-200',
                    };
                    return (
                      <tr key={log.id} className="hover:bg-slate-50/70">
                        <td className="px-4 py-2.5 whitespace-nowrap text-slate-500">
                          {formatDateTimeTh(log.created_at)}
                        </td>
                        <td className="px-4 py-2.5 whitespace-nowrap">
                          <span className={`px-2 py-0.5 rounded-full border text-[11px] font-medium ${meta.cls}`}>
                            {meta.label}
                          </span>
                          {log.step && <span className="ml-1.5 text-[11px] text-slate-400">{log.step}</span>}
                        </td>
                        <td className="px-4 py-2.5 font-mono text-slate-700">{log.model}</td>
                        <td className="px-4 py-2.5 text-right font-mono text-slate-600">
                          {log.prompt_tokens.toLocaleString()}
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono text-slate-600">
                          {log.output_tokens.toLocaleString()}
                          {log.thoughts_tokens > 0 ? ` (+${log.thoughts_tokens.toLocaleString()})` : ''}
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono font-semibold text-slate-900">
                          {log.status === 'success' ? (
                            log.total_tokens.toLocaleString()
                          ) : (
                            <span className="text-rose-600">{log.status}</span>
                          )}
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono">
                          <span className="font-medium text-slate-900">
                            {formatThb(log.estimated_cost_usd, thbRate)}
                          </span>
                          <span className="block text-[10px] text-slate-400">
                            {formatUsd(log.estimated_cost_usd)}
                          </span>
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono text-slate-500">
                          {(log.duration_ms / 1000).toFixed(1)}s
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>
      <GatewayKeysModal open={keysModalOpen} onClose={() => setKeysModalOpen(false)} />
    </div>
  );
};

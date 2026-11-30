import React, { useCallback, useEffect, useState } from 'react';
import {
  Check,
  Copy,
  KeyRound,
  Loader2,
  Plus,
  Power,
  Trash2,
  X,
} from 'lucide-react';
import { api } from '../api/client';
import type { AiGatewayKey } from '../types';
import { formatThb, formatUsd, getSavedThbRate } from './AiUsageBadge';

interface GatewayKeysModalProps {
  open: boolean;
  onClose: () => void;
}

export const GatewayKeysModal: React.FC<GatewayKeysModalProps> = ({ open, onClose }) => {
  const [keys, setKeys] = useState<AiGatewayKey[]>([]);
  const [loading, setLoading] = useState(true);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [budgetUsd, setBudgetUsd] = useState('');
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState('');

  const [newRawKey, setNewRawKey] = useState<{ name: string; raw_key: string } | null>(null);
  const [copiedKey, setCopiedKey] = useState(false);
  const [copiedSnippet, setCopiedSnippet] = useState(false);

  const thbRate = getSavedThbRate(35);
  const proxyBaseUrl =
    typeof window !== 'undefined' ? `${window.location.origin}/api/ai-proxy` : 'https://your-domain/api/ai-proxy';

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.listGatewayKeys();
      setKeys(res.items);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'โหลดรายการ Key ไม่สำเร็จ');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    setError('');
    setNewRawKey(null);
    load();
  }, [open, load]);

  if (!open) return null;

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    setCreating(true);
    setError('');
    try {
      const created = await api.createGatewayKey({
        name: name.trim(),
        description: description.trim() || null,
        monthly_budget_usd: budgetUsd.trim() ? Number(budgetUsd) : null,
      });
      setNewRawKey({ name: created.name, raw_key: created.raw_key });
      setName('');
      setDescription('');
      setBudgetUsd('');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'สร้าง Key ไม่สำเร็จ');
    } finally {
      setCreating(false);
    }
  };

  const handleToggleActive = async (k: AiGatewayKey) => {
    await api.updateGatewayKey(k.id, { is_active: !k.is_active });
    await load();
  };

  const handleEditBudget = async (k: AiGatewayKey) => {
    const val = window.prompt(
      `ตั้งวงเงินสูงสุดต่อเดือน (USD) สำหรับ "${k.name}" (เว้นว่าง = ไม่จำกัด):`,
      k.monthly_budget_usd !== null ? String(k.monthly_budget_usd) : ''
    );
    if (val === null) return;
    const trimmed = val.trim();
    const nextBudget = trimmed === '' ? null : Number(trimmed);
    if (nextBudget !== null && (!Number.isFinite(nextBudget) || nextBudget <= 0)) {
      setError('วงเงินต้องเป็นตัวเลขมากกว่า 0');
      return;
    }
    await api.updateGatewayKey(k.id, { monthly_budget_usd: nextBudget });
    await load();
  };

  const handleDelete = async (k: AiGatewayKey) => {
    if (!window.confirm(`ต้องการลบคีย์ "${k.name}" ใช่หรือไม่? แอปที่ใช้งานอยู่จะเชื่อมไม่ได้ทันที`)) {
      return;
    }
    await api.deleteGatewayKey(k.id);
    await load();
  };

  const sdkSnippet = newRawKey
    ? `import { GoogleGenAI } from '@google/genai';

const ai = new GoogleGenAI({
  apiKey: '${newRawKey.raw_key}',
  httpOptions: { baseUrl: '${proxyBaseUrl}' },
});`
    : '';

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-3 sm:p-4">
      <div className="bg-white rounded-2xl shadow-xl w-full max-w-2xl max-h-[90dvh] flex flex-col overflow-hidden">
        <div className="flex items-center justify-between px-4 sm:px-5 py-3.5 border-b border-slate-200 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <KeyRound className="w-5 h-5 text-indigo-600 shrink-0" />
            <div className="min-w-0">
              <h2 className="text-sm sm:text-base font-semibold text-slate-900 truncate">
                AI Gateway Keys (ตัวกลางเรียก Gemini)
              </h2>
              <p className="text-[11px] text-slate-500 truncate">
                Endpoint: <span className="font-mono">{proxyBaseUrl}</span>
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-4 sm:p-5 overflow-y-auto flex-1 space-y-4">
          {error && (
            <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs">
              {error}
            </div>
          )}

          {newRawKey && (
            <div className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 space-y-2.5">
              <p className="text-xs font-semibold text-emerald-900">
                สร้างคีย์ &quot;{newRawKey.name}&quot; สำเร็จ (คัดลอกเก็บไว้ตอนนี้ ระบบแสดงครั้งเดียว)
              </p>
              <div className="flex items-center gap-2">
                <code className="flex-1 px-2.5 py-1.5 rounded-lg bg-white border border-emerald-200 text-xs font-mono text-slate-900 break-all">
                  {newRawKey.raw_key}
                </code>
                <button
                  type="button"
                  onClick={async () => {
                    await navigator.clipboard.writeText(newRawKey.raw_key);
                    setCopiedKey(true);
                    setTimeout(() => setCopiedKey(false), 1800);
                  }}
                  className="px-2.5 py-1.5 rounded-lg bg-emerald-600 text-white text-xs font-medium inline-flex items-center gap-1 shrink-0"
                >
                  {copiedKey ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                  {copiedKey ? 'คัดลอกแล้ว' : 'คัดลอก'}
                </button>
              </div>
              <div className="space-y-1">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-medium text-emerald-800">
                    ตัวอย่างการเชื่อมต่อใน `@google/genai`:
                  </span>
                  <button
                    type="button"
                    onClick={async () => {
                      await navigator.clipboard.writeText(sdkSnippet);
                      setCopiedSnippet(true);
                      setTimeout(() => setCopiedSnippet(false), 1800);
                    }}
                    className="text-[11px] text-emerald-700 hover:underline font-medium"
                  >
                    {copiedSnippet ? 'คัดลอกโค้ดแล้ว' : 'คัดลอกโค้ด'}
                  </button>
                </div>
                <pre className="p-2.5 rounded-lg bg-slate-900 text-slate-100 text-[11px] overflow-x-auto">
                  {sdkSnippet}
                </pre>
              </div>
            </div>
          )}

          <form
            onSubmit={handleCreate}
            className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-2.5"
          >
            <h3 className="text-xs font-semibold text-slate-800 flex items-center gap-1.5">
              <Plus className="w-3.5 h-3.5 text-indigo-600" /> สร้าง Gateway Key ใหม่
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <input
                type="text"
                required
                placeholder="ชื่อแอป เช่น eqm-cron, red-plate"
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-base sm:text-xs"
              />
              <input
                type="text"
                placeholder="หมายเหตุ (ไม่บังคับ)"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-base sm:text-xs"
              />
              <input
                type="number"
                step="0.5"
                min="0.1"
                placeholder="งบ/เดือน USD (ไม่จำกัด)"
                value={budgetUsd}
                onChange={(e) => setBudgetUsd(e.target.value)}
                className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-base sm:text-xs"
              />
            </div>
            <div className="flex justify-end">
              <button
                type="submit"
                disabled={creating || !name.trim()}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white text-xs font-medium"
              >
                {creating && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                สร้าง Key
              </button>
            </div>
          </form>

          <div className="space-y-2">
            <h3 className="text-xs font-semibold text-slate-700">
              คีย์ทั้งหมด ({keys.length})
            </h3>
            {loading ? (
              <div className="py-6 flex justify-center text-slate-400">
                <Loader2 className="w-5 h-5 animate-spin" />
              </div>
            ) : keys.length === 0 ? (
              <p className="text-xs text-slate-500 text-center py-6">
                ยังไม่มี Gateway Key — สร้างคีย์เพื่อให้แอปอื่นเรียก Gemini ผ่าน Worklog Hub
              </p>
            ) : (
              <div className="space-y-2">
                {keys.map((k) => {
                  const overBudget =
                    k.monthly_budget_usd !== null && k.month_spend_usd >= k.monthly_budget_usd;
                  return (
                    <div
                      key={k.id}
                      className={`p-3 rounded-xl border space-y-2 ${
                        k.is_active ? 'bg-white border-slate-200' : 'bg-slate-50 border-slate-200 opacity-65'
                      }`}
                    >
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="min-w-0 space-y-0.5">
                          <div className="flex items-center gap-2">
                            <span className="text-sm font-semibold text-slate-900">{k.name}</span>
                            <code className="px-1.5 py-0.5 rounded bg-slate-100 text-[10px] font-mono text-slate-600">
                              {k.key_prefix}
                            </code>
                            {!k.is_active && (
                              <span className="px-1.5 py-0.5 rounded bg-rose-100 text-rose-700 text-[10px] font-medium">
                                ปิดใช้งาน
                              </span>
                            )}
                          </div>
                          {k.description && (
                            <p className="text-[11px] text-slate-500">{k.description}</p>
                          )}
                        </div>

                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            onClick={() => handleEditBudget(k)}
                            className="px-2 py-1 rounded-lg border border-slate-200 text-[11px] font-medium text-slate-600 hover:bg-slate-50"
                          >
                            ตั้งงบ
                          </button>
                          <button
                            type="button"
                            onClick={() => handleToggleActive(k)}
                            title={k.is_active ? 'ปิดการใช้งาน' : 'เปิดใช้งาน'}
                            className={`p-1.5 rounded-lg border ${
                              k.is_active
                                ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                                : 'border-slate-200 bg-white text-slate-400'
                            }`}
                          >
                            <Power className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDelete(k)}
                            className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50"
                            title="ลบ Key"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500 pt-1 border-t border-slate-100">
                        <span>
                          เดือนนี้: <strong className="text-slate-800">{k.month_requests}</strong> ครั้ง &bull;{' '}
                          <span className="font-mono">{k.month_tokens.toLocaleString()}</span> tok
                        </span>
                        <span className={`font-mono ${overBudget ? 'text-rose-600 font-semibold' : 'text-slate-700'}`}>
                          {formatThb(k.month_spend_usd, thbRate)} ({formatUsd(k.month_spend_usd)})
                          {k.monthly_budget_usd !== null
                            ? ` / งบ $${k.monthly_budget_usd}`
                            : ' • ไม่จำกัดงบ'}
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

import React, { useState } from 'react';
import { Check, Copy, Loader2, Sparkles, X } from 'lucide-react';
import { api } from '../api/client';
import type { AiSummarizeResponse, WorkItemFilters } from '../types';
import { AiUsageBadge } from './AiUsageBadge';

interface AiSummaryModalProps {
  open: boolean;
  filters: WorkItemFilters;
  onClose: () => void;
}

type Tone = 'executive' | 'technical' | 'line';

export const AiSummaryModal: React.FC<AiSummaryModalProps> = ({ open, filters, onClose }) => {
  const [tone, setTone] = useState<Tone>('executive');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState<AiSummarizeResponse | null>(null);
  const [copied, setCopied] = useState(false);

  if (!open) return null;

  const runSummary = async (selectedTone: Tone = tone) => {
    setLoading(true);
    setError('');
    try {
      const data = await api.summarize({
        start_date: filters.start_date || undefined,
        end_date: filters.end_date || undefined,
        project_id: filters.project_id ? Number(filters.project_id) : undefined,
        source_type: (filters.source_type as 'git' | 'manual') || undefined,
        category_id: filters.category_id ? Number(filters.category_id) : undefined,
        status: (filters.status as 'done' | 'in_progress' | 'blocker') || undefined,
        is_pinned: filters.is_pinned || undefined,
        q: filters.q || undefined,
        tone: selectedTone,
      });
      setResult(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'ไม่สามารถสร้างสรุปได้');
    } finally {
      setLoading(false);
    }
  };

  const handleCopy = async () => {
    if (!result?.summary_markdown) return;
    await navigator.clipboard.writeText(result.summary_markdown);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
      <div className="bg-white rounded-2xl shadow-xl w-full max-w-2xl max-h-[85vh] flex flex-col overflow-hidden">
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200">
          <div className="flex items-center gap-2">
            <Sparkles className="w-5 h-5 text-indigo-600" />
            <h2 className="text-base font-semibold text-slate-900">AI สรุปรายงานตามตัวกรองปัจจุบัน</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-5 space-y-4 overflow-y-auto flex-1">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              {(
                [
                  ['executive', 'Executive'],
                  ['technical', 'Technical'],
                  ['line', 'LINE'],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setTone(key)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-medium border transition ${
                    tone === key
                      ? 'bg-indigo-600 text-white border-indigo-600'
                      : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            <button
              type="button"
              disabled={loading}
              onClick={() => runSummary(tone)}
              className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white text-sm font-medium"
            >
              {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Sparkles className="w-4 h-4" />}
              {loading ? 'กำลังสรุป...' : 'สร้างสรุป'}
            </button>
          </div>

          {error && (
            <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-rose-700 text-sm">
              {error}
            </div>
          )}

          {result && (
            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
                <div className="flex flex-wrap items-center gap-2">
                  <span>
                    วิเคราะห์จาก {result.item_count} รายการ
                    {result.date_range.start_date || result.date_range.end_date
                      ? ` (${result.date_range.start_date || '...'} ถึง ${result.date_range.end_date || '...'})`
                      : ''}
                  </span>
                  {result.usage && <AiUsageBadge usage={result.usage} />}
                </div>
                <button
                  type="button"
                  onClick={handleCopy}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-slate-200 text-slate-700 hover:bg-slate-100 font-medium"
                >
                  {copied ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                  {copied ? 'คัดลอกแล้ว' : 'คัดลอก'}
                </button>
              </div>

              <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 text-sm text-slate-800 whitespace-pre-wrap leading-relaxed">
                {result.summary_markdown}
              </div>
            </div>
          )}

          {!result && !loading && !error && (
            <p className="text-sm text-slate-500 text-center py-8">
              เลือกโทนข้อความที่ต้องการแล้วกดปุ่ม <strong>สร้างสรุป</strong> เพื่อให้ Gemini เรียบเรียงรายงานจากรายการงานที่คุณกรองอยู่
            </p>
          )}
        </div>
      </div>
    </div>
  );
};

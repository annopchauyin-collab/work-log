import React, { useState } from 'react';
import { Zap } from 'lucide-react';
import type { AiUsageMeta } from '../types';

export const THB_RATE_STORAGE_KEY = 'worklog_usd_to_thb_rate';

export function getSavedThbRate(fallback = 35): number {
  try {
    const raw = localStorage.getItem(THB_RATE_STORAGE_KEY);
    const num = Number(raw);
    if (Number.isFinite(num) && num > 0) return num;
  } catch {
    // Ignore storage errors
  }
  return fallback;
}

export function formatThb(usd: number, rate = getSavedThbRate()): string {
  const thb = usd * rate;
  if (thb === 0) return '฿0.00';
  if (thb < 0.01) return `฿${thb.toFixed(4)}`;
  if (thb < 1) return `฿${thb.toFixed(3)}`;
  return `฿${thb.toFixed(2)}`;
}

export function formatUsd(usd: number): string {
  if (usd === 0) return '$0.00';
  if (usd < 0.001) return `$${usd.toFixed(5)}`;
  if (usd < 0.1) return `$${usd.toFixed(4)}`;
  return `$${usd.toFixed(3)}`;
}

interface AiUsageBadgeProps {
  usage?: AiUsageMeta | null;
  className?: string;
}

export const AiUsageBadge: React.FC<AiUsageBadgeProps> = ({ usage, className = '' }) => {
  const [expanded, setExpanded] = useState(false);

  if (!usage || (!usage.total_tokens && !usage.duration_ms)) return null;

  const rate = getSavedThbRate();
  const thbText = formatThb(usage.estimated_cost_usd || 0, rate);

  return (
    <div className={`inline-flex flex-col items-start gap-1 ${className}`}>
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        title="แตะเพื่อดูรายละเอียด Token และค่าใช้จ่าย"
        className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[10px] font-medium text-slate-400 hover:text-indigo-600 hover:bg-indigo-50/70 transition select-none"
      >
        <Zap className="w-2.5 h-2.5 shrink-0 text-amber-500" />
        <span>
          {usage.total_tokens.toLocaleString()} tok (~{thbText})
        </span>
      </button>

      {expanded && (
        <div className="px-2.5 py-1.5 rounded-lg bg-slate-800 text-slate-100 text-[10px] leading-relaxed shadow-sm max-w-[280px] space-y-0.5">
          <div className="font-mono text-slate-300">
            In {usage.prompt_tokens.toLocaleString()} &bull; Out {usage.output_tokens.toLocaleString()}
            {usage.thoughts_tokens > 0 ? ` • Think ${usage.thoughts_tokens.toLocaleString()}` : ''}
          </div>
          <div className="flex flex-wrap items-center gap-x-2 text-slate-300">
            <span>
              {formatUsd(usage.estimated_cost_usd || 0)} ({thbText})
            </span>
            {usage.duration_ms > 0 && <span>{(usage.duration_ms / 1000).toFixed(1)}s</span>}
            {usage.model && <span className="text-indigo-300">{usage.model}</span>}
          </div>
        </div>
      )}
    </div>
  );
};

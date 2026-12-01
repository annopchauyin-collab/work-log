import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  FileCode2,
  Loader2,
  RefreshCw,
  Send,
  ShieldAlert,
  ShieldCheck,
  X,
} from 'lucide-react';
import { api } from '../api/client';
import type { CommitRiskLevel, CommitRiskReview, WorkItem } from '../types';
import { AiUsageBadge } from './AiUsageBadge';

interface CommitRiskModalProps {
  open: boolean;
  item: WorkItem | null;
  onClose: () => void;
  onReviewed: (workItemId: number, riskLevel: CommitRiskLevel) => void;
}

const RISK_STYLE: Record<
  CommitRiskLevel,
  { label: string; banner: string; badge: string }
> = {
  LOW: {
    label: 'ความเสี่ยงต่ำ (LOW)',
    banner: 'bg-emerald-50 border-emerald-200 text-emerald-900',
    badge: 'bg-emerald-100 text-emerald-800 border-emerald-200',
  },
  MEDIUM: {
    label: 'ความเสี่ยงปานกลาง (MEDIUM)',
    banner: 'bg-amber-50 border-amber-200 text-amber-900',
    badge: 'bg-amber-100 text-amber-800 border-amber-200',
  },
  HIGH: {
    label: 'ความเสี่ยงสูง (HIGH)',
    banner: 'bg-orange-50 border-orange-200 text-orange-900',
    badge: 'bg-orange-100 text-orange-800 border-orange-200',
  },
  CRITICAL: {
    label: 'ความเสี่ยงวิกฤต (CRITICAL)',
    banner: 'bg-rose-50 border-rose-200 text-rose-900',
    badge: 'bg-rose-100 text-rose-800 border-rose-200',
  },
};

const CATEGORY_LABEL: Record<string, string> = {
  breaking_change: 'Breaking Change',
  security: 'Security',
  performance: 'Performance',
  edge_case: 'Edge Case',
  config_deploy: 'Config / Deploy',
};

function buildMarkdownReport(item: WorkItem, review: CommitRiskReview) {
  const lines = [
    `## วิเคราะห์ความเสี่ยง Commit [${review.risk_level}]`,
    `- **โปรเจกต์:** ${item.project_name || 'งานทั่วไป'}`,
    `- **Commit:** \`${review.commit_hash.slice(0, 8)}\` — ${item.title}`,
    '',
    `### สรุปภาพรวม`,
    review.summary,
  ];

  if (review.findings.length > 0) {
    lines.push('', `### จุดเสี่ยงที่พบ (${review.findings.length} รายการ)`);
    review.findings.forEach((f, idx) => {
      const cert = f.certainty === 'confirmed_from_diff' ? 'ยืนยันจาก Diff' : 'ควรตรวจสอบเพิ่ม';
      lines.push(
        `${idx + 1}. **[${f.severity}] ${f.title}** (${CATEGORY_LABEL[f.category] || f.category} • ${cert})`,
        `   - ไฟล์: \`${f.file_path}\``,
        `   - รายละเอียด: ${f.detail}`,
        `   - คำแนะนำ: ${f.suggestion}`
      );
    });
  } else {
    lines.push('', 'ไม่พบจุดเสี่ยงสำคัญใน Commit นี้');
  }

  if (review.deploy_checklist.length > 0) {
    lines.push('', '### เช็กลิสต์ก่อน/หลัง Deploy');
    review.deploy_checklist.forEach((c) => lines.push(`- [ ] ${c}`));
  }

  return lines.join('\n');
}

export const CommitRiskModal: React.FC<CommitRiskModalProps> = ({
  open,
  item,
  onClose,
  onReviewed,
}) => {
  const [review, setReview] = useState<CommitRiskReview | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [copied, setCopied] = useState(false);
  const [sendingTg, setSendingTg] = useState(false);
  const [tgNotice, setTgNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const [checkedSteps, setCheckedSteps] = useState<Set<number>>(new Set());
  const [savingChecklist, setSavingChecklist] = useState(false);

  const runAnalysis = async (workItemId: number, force = false) => {
    setLoading(true);
    setError('');
    setTgNotice(null);
    try {
      const res = await api.analyzeCommitRisk(workItemId, force);
      setReview(res);
      setCheckedSteps(new Set(res.checked_checklist || []));
      onReviewed(workItemId, res.risk_level);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'ไม่สามารถวิเคราะห์ความเสี่ยงได้');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (!open || !item) return;
    setReview(null);
    setError('');
    setTgNotice(null);
    setCheckedSteps(new Set());
    // Backend returns cached review immediately if already analyzed; otherwise runs Gemini once and saves
    runAnalysis(item.id, false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, item?.id]);

  if (!open || !item) return null;

  const handleCopy = async () => {
    if (!review) return;
    await navigator.clipboard.writeText(buildMarkdownReport(item, review));
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  const handleSendTelegram = async () => {
    if (!review) return;
    setSendingTg(true);
    setTgNotice(null);
    try {
      await api.sendCommitRiskToTelegram(item.id);
      setTgNotice({ ok: true, text: 'ส่งผลวิเคราะห์เข้า Telegram เรียบร้อยแล้ว' });
    } catch (err) {
      setTgNotice({
        ok: false,
        text: err instanceof Error ? err.message : 'ส่งเข้า Telegram ไม่สำเร็จ',
      });
    } finally {
      setSendingTg(false);
    }
  };

  const toggleStep = async (idx: number) => {
    const prevSnapshot = new Set(checkedSteps);
    const next = new Set(checkedSteps);
    if (next.has(idx)) next.delete(idx);
    else next.add(idx);
    setCheckedSteps(next);

    setSavingChecklist(true);
    try {
      const updated = await api.updateCommitRiskChecklist(
        item.id,
        Array.from(next).sort((a, b) => a - b)
      );
      setReview(updated);
      setCheckedSteps(new Set(updated.checked_checklist || []));
    } catch {
      setCheckedSteps(prevSnapshot);
    } finally {
      setSavingChecklist(false);
    }
  };

  const style = review ? RISK_STYLE[review.risk_level] || RISK_STYLE.LOW : null;

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
      <div className="bg-white rounded-2xl shadow-xl w-full max-w-3xl max-h-[88dvh] flex flex-col overflow-hidden">
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <ShieldAlert className="w-5 h-5 text-indigo-600 shrink-0" />
            <div className="min-w-0">
              <h2 className="text-base font-semibold text-slate-900 truncate">
                วิเคราะห์ความเสี่ยง Commit ด้วย AI
              </h2>
              <p className="text-xs text-slate-500 truncate">{item.title}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-5 overflow-y-auto flex-1 space-y-4">
          {loading && (
            <div className="py-14 flex flex-col items-center justify-center gap-3 text-slate-600">
              <Loader2 className="w-7 h-7 animate-spin text-indigo-600" />
              <div className="text-center space-y-1">
                <p className="text-sm font-medium">กำลังอ่าน git diff และวิเคราะห์ความเสี่ยงด้วย Gemini...</p>
                <p className="text-xs text-slate-400">
                  ระบบกำลังตรวจเช็ก Logic, Security, Breaking Changes และ Config Impact
                </p>
              </div>
            </div>
          )}

          {error && !loading && (
            <div className="p-4 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-sm space-y-3">
              <p>{error}</p>
              <button
                type="button"
                onClick={() => runAnalysis(item.id, true)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-rose-600 text-white text-xs font-medium hover:bg-rose-700"
              >
                <RefreshCw className="w-3.5 h-3.5" /> ลองใหม่อีกครั้ง
              </button>
            </div>
          )}

          {review && !loading && style && (
            <>
              <div className={`rounded-xl border p-4 space-y-2 ${style.banner}`}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className={`px-2.5 py-0.5 rounded-full text-xs font-bold border ${style.badge}`}>
                      {style.label}
                    </span>
                    <span className="text-xs font-mono opacity-80">
                      #{review.commit_hash.slice(0, 8)}
                    </span>
                    {review.cached && (
                      <span className="px-2 py-0.5 rounded-full bg-white/70 text-[11px] font-medium">
                        บันทึกไว้แล้ว (ไม่เสียโควต้าซ้ำ)
                      </span>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-[11px] opacity-75">
                      {review.model_used || 'Gemini'} &bull; ตรวจ {review.diff_stats?.reviewed_files ?? 0}/
                      {review.diff_stats?.total_files ?? 0} ไฟล์
                    </span>
                    {review.usage && <AiUsageBadge usage={review.usage} />}
                  </div>
                </div>
                <p className="text-sm leading-relaxed">{review.summary}</p>
                {review.diff_stats?.truncated && (
                  <p className="text-[11px] opacity-80">
                    * หมายเหตุ: Diff มีขนาดใหญ่ ระบบจัดลำดับไฟล์สำคัญขึ้นก่อนและตัดทอนบางส่วนที่เกินเพดาน
                  </p>
                )}
              </div>

              {tgNotice && (
                <div
                  className={`p-3 rounded-xl border text-xs ${
                    tgNotice.ok
                      ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                      : 'bg-rose-50 border-rose-200 text-rose-700'
                  }`}
                >
                  {tgNotice.text}
                </div>
              )}

              <div className="space-y-2.5">
                <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-1.5">
                  {review.findings.length > 0 ? (
                    <AlertTriangle className="w-4 h-4 text-amber-500" />
                  ) : (
                    <ShieldCheck className="w-4 h-4 text-emerald-600" />
                  )}
                  จุดเสี่ยงที่พบ ({review.findings.length})
                </h3>

                {review.findings.length === 0 ? (
                  <div className="p-4 rounded-xl bg-emerald-50/60 border border-emerald-200 text-emerald-800 text-sm">
                    ไม่พบความเสี่ยงหรือบั๊กที่ชัดเจนจากโค้ดใน Commit นี้ครับ
                  </div>
                ) : (
                  <div className="space-y-2.5">
                    {review.findings.map((f, idx) => {
                      const sevStyle = RISK_STYLE[f.severity] || RISK_STYLE.LOW;
                      return (
                        <div
                          key={idx}
                          className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 space-y-2"
                        >
                          <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                            <span className={`px-2 py-0.5 rounded-full font-bold border ${sevStyle.badge}`}>
                              {f.severity}
                            </span>
                            <span className="px-2 py-0.5 rounded-full bg-slate-200/80 text-slate-700 font-medium">
                              {CATEGORY_LABEL[f.category] || f.category}
                            </span>
                            <span
                              className={`px-2 py-0.5 rounded-full font-medium ${
                                f.certainty === 'confirmed_from_diff'
                                  ? 'bg-indigo-50 text-indigo-700 border border-indigo-200'
                                  : 'bg-slate-100 text-slate-600 border border-slate-200'
                              }`}
                            >
                              {f.certainty === 'confirmed_from_diff'
                                ? 'ยืนยันจาก Diff'
                                : 'ควรตรวจสอบเพิ่ม'}
                            </span>
                          </div>

                          <p className="text-sm font-semibold text-slate-900">{f.title}</p>

                          <div className="inline-flex items-center gap-1.5 text-xs font-mono text-slate-600 bg-white border border-slate-200 rounded-md px-2 py-0.5">
                            <FileCode2 className="w-3.5 h-3.5 text-indigo-500 shrink-0" />
                            <span className="break-all">{f.file_path}</span>
                          </div>

                          <p className="text-xs sm:text-sm text-slate-700 leading-relaxed">
                            {f.detail}
                          </p>

                          <div className="p-2.5 rounded-lg bg-white border border-slate-200 text-xs text-slate-700">
                            <span className="font-semibold text-indigo-700">คำแนะนำ: </span>
                            {f.suggestion}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {review.deploy_checklist.length > 0 && (
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-1.5">
                      <CheckCircle2 className="w-4 h-4 text-indigo-600" />
                      เช็กลิสต์ก่อน/หลัง Deploy ({checkedSteps.size}/{review.deploy_checklist.length})
                    </h3>
                    <span className="text-[11px] text-slate-400">
                      {savingChecklist ? 'กำลังบันทึก...' : 'บันทึกอัตโนมัติ'}
                    </span>
                  </div>
                  <div className="rounded-xl border border-slate-200 divide-y divide-slate-100 bg-white">
                    {review.deploy_checklist.map((step, idx) => (
                      <label
                        key={idx}
                        className="flex items-start gap-2.5 px-3.5 py-2.5 text-xs sm:text-sm text-slate-700 cursor-pointer hover:bg-slate-50"
                      >
                        <input
                          type="checkbox"
                          checked={checkedSteps.has(idx)}
                          onChange={() => toggleStep(idx)}
                          className="mt-0.5 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                        />
                        <span className={checkedSteps.has(idx) ? 'line-through text-slate-400' : ''}>
                          {step}
                        </span>
                      </label>
                    ))}
                  </div>
                </div>
              )}
            </>
          )}
        </div>

        {review && !loading && (
          <div className="px-5 py-3.5 border-t border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-2 shrink-0">
            <button
              type="button"
              onClick={() => runAnalysis(item.id, true)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 bg-white text-xs font-medium text-slate-700 hover:bg-slate-100"
            >
              <RefreshCw className="w-3.5 h-3.5" /> วิเคราะห์ใหม่
            </button>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleCopy}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 bg-white text-xs font-medium text-slate-700 hover:bg-slate-100"
              >
                {copied ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                {copied ? 'คัดลอกแล้ว' : 'Copy Markdown'}
              </button>

              <button
                type="button"
                disabled={sendingTg}
                onClick={handleSendTelegram}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white text-xs font-medium"
              >
                {sendingTg ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
                ส่งเข้า Telegram
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

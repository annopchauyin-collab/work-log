import React, { useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Edit3,
  GitCommit,
  PenLine,
  Pin,
  Trash2,
  ChevronDown,
  ChevronUp,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import type { CommitRiskLevel, WorkItem, WorkItemStatus } from '../types';

interface WorkItemCardProps {
  item: WorkItem;
  onTogglePin: (item: WorkItem) => void;
  onChangeStatus: (item: WorkItem, status: WorkItemStatus) => void;
  onEdit: (item: WorkItem) => void;
  onDelete: (item: WorkItem) => void;
  onAnalyzeRisk?: (item: WorkItem) => void;
}

const STATUS_BADGE: Record<WorkItemStatus, { label: string; cls: string; icon: React.ReactNode }> = {
  done: {
    label: 'เสร็จสิ้น',
    cls: 'bg-emerald-50 text-emerald-700 border-emerald-200',
    icon: <CheckCircle2 className="w-3.5 h-3.5" />,
  },
  in_progress: {
    label: 'กำลังทำ',
    cls: 'bg-sky-50 text-sky-700 border-sky-200',
    icon: <Clock className="w-3.5 h-3.5" />,
  },
  blocker: {
    label: 'ติดปัญหา',
    cls: 'bg-rose-50 text-rose-700 border-rose-200',
    icon: <AlertTriangle className="w-3.5 h-3.5" />,
  },
};

const RISK_BADGE_CLS: Record<CommitRiskLevel, string> = {
  LOW: 'bg-emerald-50 text-emerald-700 border-emerald-200 hover:bg-emerald-100',
  MEDIUM: 'bg-amber-50 text-amber-800 border-amber-200 hover:bg-amber-100',
  HIGH: 'bg-orange-50 text-orange-800 border-orange-200 hover:bg-orange-100',
  CRITICAL: 'bg-rose-50 text-rose-700 border-rose-200 hover:bg-rose-100',
};

const NEXT_STATUS: Record<WorkItemStatus, WorkItemStatus> = {
  done: 'in_progress',
  in_progress: 'blocker',
  blocker: 'done',
};

export const WorkItemCard: React.FC<WorkItemCardProps> = ({
  item,
  onTogglePin,
  onChangeStatus,
  onEdit,
  onDelete,
  onAnalyzeRisk,
}) => {
  const [expanded, setExpanded] = useState(false);
  const statusMeta = STATUS_BADGE[item.status] || STATUS_BADGE.done;

  return (
    <div
      className={`bg-white rounded-xl border p-4 shadow-sm transition ${
        item.is_pinned ? 'border-amber-300 ring-1 ring-amber-200/70' : 'border-slate-200 hover:border-slate-300'
      }`}
    >
      <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-2.5 sm:gap-3">
        <div className="min-w-0 w-full flex-1 space-y-1.5">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="font-mono font-medium text-slate-500">
              {item.work_date}
              {item.work_time ? ` ${item.work_time.slice(0, 5)}` : ''}
            </span>

            {item.project_name && (
              <span
                className="inline-flex items-center px-2 py-0.5 rounded-full font-medium text-white"
                style={{ backgroundColor: item.project_color || '#3B82F6' }}
              >
                {item.project_name}
              </span>
            )}

            <span className="inline-flex items-center px-2 py-0.5 rounded-full bg-slate-100 text-slate-700 font-medium">
              {item.category_name}
            </span>

            <span className="inline-flex items-center gap-1 text-slate-400">
              {item.source_type === 'git' ? (
                <>
                  <GitCommit className="w-3.5 h-3.5" /> Git
                </>
              ) : (
                <>
                  <PenLine className="w-3.5 h-3.5" /> Manual
                </>
              )}
            </span>

            <button
              type="button"
              title="คลิกเพื่อเปลี่ยนสถานะ"
              onClick={() => onChangeStatus(item, NEXT_STATUS[item.status])}
              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full border font-medium transition hover:opacity-80 ${statusMeta.cls}`}
            >
              {statusMeta.icon}
              {statusMeta.label}
            </button>

            {item.source_type === 'git' && onAnalyzeRisk && (
              <button
                type="button"
                onClick={() => onAnalyzeRisk(item)}
                title={
                  item.risk_level
                    ? 'เปิดดูผลวิเคราะห์ความเสี่ยงที่บันทึกไว้'
                    : 'ให้ AI วิเคราะห์ความเสี่ยงจาก git diff ของ Commit นี้'
                }
                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full border font-medium transition ${
                  item.risk_level
                    ? RISK_BADGE_CLS[item.risk_level]
                    : 'bg-indigo-50 text-indigo-700 border-indigo-200 hover:bg-indigo-100'
                }`}
              >
                {item.risk_level === 'LOW' ? (
                  <ShieldCheck className="w-3.5 h-3.5" />
                ) : (
                  <ShieldAlert className="w-3.5 h-3.5" />
                )}
                {item.risk_level ? `ความเสี่ยง: ${item.risk_level}` : 'วิเคราะห์ความเสี่ยง'}
              </button>
            )}
          </div>

          <h3 className="text-sm sm:text-base font-semibold text-slate-900 break-words">
            {item.title}
          </h3>

          {item.summary && (
            <p className="text-sm text-slate-600 whitespace-pre-line break-words">{item.summary}</p>
          )}

          {item.technical_detail && (
            <div className="pt-1">
              <button
                type="button"
                onClick={() => setExpanded((v) => !v)}
                className="inline-flex items-center gap-1 text-xs text-indigo-600 hover:text-indigo-800 font-medium"
              >
                {expanded ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                {expanded ? 'ซ่อนรายละเอียดเชิงเทคนิค' : 'ดูรายละเอียดเชิงเทคนิค / Diff Stat'}
              </button>
              {expanded && (
                <pre className="mt-1.5 p-2.5 rounded-lg bg-slate-900 text-slate-100 text-xs overflow-x-auto whitespace-pre-wrap">
                  {item.technical_detail}
                </pre>
              )}
            </div>
          )}
        </div>

        <div className="flex items-center justify-end gap-1 shrink-0 border-t border-slate-100 pt-2 sm:border-t-0 sm:pt-0">
          <button
            type="button"
            title={item.is_pinned ? 'เลิกปักหมุด' : 'ปักหมุดงานสำคัญ'}
            onClick={() => onTogglePin(item)}
            className={`p-2 sm:p-1.5 rounded-lg transition ${
              item.is_pinned
                ? 'bg-amber-100 text-amber-600'
                : 'text-slate-400 hover:text-amber-600 hover:bg-slate-100'
            }`}
          >
            <Pin className="w-4 h-4" />
          </button>
          <button
            type="button"
            title="แก้ไข"
            onClick={() => onEdit(item)}
            className="p-2 sm:p-1.5 rounded-lg text-slate-400 hover:text-indigo-600 hover:bg-slate-100 transition"
          >
            <Edit3 className="w-4 h-4" />
          </button>
          <button
            type="button"
            title="ลบ"
            onClick={() => onDelete(item)}
            className="p-2 sm:p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition"
          >
            <Trash2 className="w-4 h-4" />
          </button>
        </div>
      </div>
    </div>
  );
};

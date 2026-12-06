import React, { useEffect, useMemo, useState } from 'react';
import {
  CalendarRange,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Copy,
  Download,
  Eye,
  EyeOff,
  GitCommit,
  Layers,
  Loader2,
  PenLine,
  Pin,
  Plus,
  RotateCcw,
  Save,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  Wand2,
} from 'lucide-react';
import { api } from '../api/client';
import type {
  CalendarWorkItem,
  PolishedDay,
  WeeklyOverviewResponse,
  WeeklyPolishedReport,
} from '../types';
import { exportWeeklyReportPng } from '../utils/exportWeeklyReportPng';

interface WeeklyOverviewViewProps {
  data: WeeklyOverviewResponse | null;
  loading: boolean;
  error?: string | null;
  weekStart: string;
  includeSunday: boolean;
  autoSpan: boolean;
  projectId?: number | null;
  projectFilterName?: string | null;
  onChangeWeekStart: (nextWeekStart: string) => void;
  onToggleIncludeSunday: (enabled: boolean) => void;
  onToggleAutoSpan: (enabled: boolean) => void;
  onRetry?: () => void;
  onPolishedReportChange?: (report: WeeklyPolishedReport | null) => void;
}

const THAI_DAYS_FULL = [
  'วันอาทิตย์',
  'วันจันทร์',
  'วันอังคาร',
  'วันพุธ',
  'วันพฤหัสบดี',
  'วันศุกร์',
  'วันเสาร์',
];

const THAI_DAYS_SHORT = ['อา.', 'จ.', 'อ.', 'พ.', 'พฤ.', 'ศ.', 'ส.'];

const THAI_MONTHS_SHORT = [
  'ม.ค.',
  'ก.พ.',
  'มี.ค.',
  'เม.ย.',
  'พ.ค.',
  'มิ.ย.',
  'ก.ค.',
  'ส.ค.',
  'ก.ย.',
  'ต.ค.',
  'พ.ย.',
  'ธ.ค.',
];

const COMPACT_DAY_LIMIT = 4;

function parseIso(iso: string): Date {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, (m || 1) - 1, d || 1, 12, 0, 0);
}

function formatIso(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(
    d.getDate()
  ).padStart(2, '0')}`;
}

export function getMondayOfWeekIso(dateIso?: string | null): string {
  const d = dateIso && /^\d{4}-\d{2}-\d{2}$/.test(dateIso) ? parseIso(dateIso) : new Date();
  const local = new Date(d.getFullYear(), d.getMonth(), d.getDate(), 12, 0, 0);
  const dow = local.getDay();
  const diff = dow === 0 ? -6 : 1 - dow;
  local.setDate(local.getDate() + diff);
  return formatIso(local);
}

function shiftWeekIso(mondayIso: string, deltaWeeks: number): string {
  const d = parseIso(mondayIso);
  d.setDate(d.getDate() + deltaWeeks * 7);
  return formatIso(d);
}

function shiftDaysIso(dateIso: string, deltaDays: number): string {
  const d = parseIso(dateIso);
  d.setDate(d.getDate() + deltaDays);
  return formatIso(d);
}

function formatThaiShortDate(iso: string): string {
  const d = parseIso(iso);
  return `${d.getDate()} ${THAI_MONTHS_SHORT[d.getMonth()]}`;
}

function formatThaiRangeLabel(startIso: string, endIso: string): string {
  const s = parseIso(startIso);
  const e = parseIso(endIso);
  const sDay = THAI_DAYS_SHORT[s.getDay()];
  const eDay = THAI_DAYS_SHORT[e.getDay()];
  const sMonth = THAI_MONTHS_SHORT[s.getMonth()];
  const eMonth = THAI_MONTHS_SHORT[e.getMonth()];
  const sYear = s.getFullYear() + 543;
  const eYear = e.getFullYear() + 543;

  if (s.getFullYear() === e.getFullYear()) {
    if (s.getMonth() === e.getMonth()) {
      return `${sDay} ${s.getDate()} – ${eDay} ${e.getDate()} ${eMonth} ${eYear}`;
    }
    return `${sDay} ${s.getDate()} ${sMonth} – ${eDay} ${e.getDate()} ${eMonth} ${eYear}`;
  }
  return `${sDay} ${s.getDate()} ${sMonth} ${sYear} – ${eDay} ${e.getDate()} ${eMonth} ${eYear}`;
}

function prioritizeCompactItems(items: CalendarWorkItem[]): {
  shown: CalendarWorkItem[];
  collapsedCount: number;
  collapsedProjects: string[];
} {
  if (items.length <= COMPACT_DAY_LIMIT) {
    return { shown: items, collapsedCount: 0, collapsedProjects: [] };
  }
  const sorted = [...items].sort((a, b) => {
    if (a.is_pinned !== b.is_pinned) return a.is_pinned ? -1 : 1;
    if (a.source_type !== b.source_type) return a.source_type === 'manual' ? -1 : 1;
    return a.id - b.id;
  });
  const shown = sorted.slice(0, COMPACT_DAY_LIMIT);
  const hidden = sorted.slice(COMPACT_DAY_LIMIT);
  const collapsedProjects = Array.from(
    new Set(hidden.map((it) => it.project_name || 'ไม่ระบุโปรเจกต์'))
  );
  return {
    shown,
    collapsedCount: hidden.length,
    collapsedProjects,
  };
}

function formatPolishedReportAsText(
  data: WeeklyOverviewResponse,
  report: WeeklyPolishedReport
): string {
  const lines: string[] = [];
  lines.push(`📊 สรุปภาพรวมการทำงานประจำสัปดาห์ (${formatThaiRangeLabel(data.week_start, data.week_end)})`);
  if (report.headline) {
    lines.push(`✨ ${report.headline}`);
  }
  lines.push('');

  for (const d of report.days || []) {
    if (!d.bullets || d.bullets.length === 0) continue;
    const dt = parseIso(d.date);
    lines.push(`🗓 ${THAI_DAYS_FULL[dt.getDay()]} ${formatThaiShortDate(d.date)}`);
    for (const b of d.bullets) {
      lines.push(`• [${b.project_name || 'งานทั่วไป'}] ${b.text}`);
    }
    lines.push('');
  }

  if (report.overall_note) {
    lines.push(`📝 ${report.overall_note}`);
  }
  return lines.join('\n').trim();
}

function todayIso(): string {
  return formatIso(new Date());
}

export const WeeklyOverviewView: React.FC<WeeklyOverviewViewProps> = ({
  data,
  loading,
  error,
  weekStart,
  includeSunday,
  autoSpan,
  projectId,
  projectFilterName,
  onChangeWeekStart,
  onToggleIncludeSunday,
  onToggleAutoSpan,
  onRetry,
  onPolishedReportChange,
}) => {
  const [compactMode, setCompactMode] = useState(false);
  const [curateMode, setCurateMode] = useState(false);
  const [hiddenIds, setHiddenIds] = useState<Set<number>>(new Set());
  const [includeDigestInImage, setIncludeDigestInImage] = useState(false);
  const [digestExpanded, setDigestExpanded] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState('');
  const [copiedDigest, setCopiedDigest] = useState(false);
  const [copiedPolished, setCopiedPolished] = useState(false);
  const [optionsOpen, setOptionsOpen] = useState(false);

  // AI Polish state
  const [viewMode, setViewMode] = useState<'raw' | 'polished'>('raw');
  const [polishing, setPolishing] = useState(false);
  const [polishError, setPolishError] = useState('');
  const [editingPolished, setEditingPolished] = useState(false);
  const [draftHeadline, setDraftHeadline] = useState('');
  const [draftOverallNote, setDraftOverallNote] = useState('');
  const [draftDays, setDraftDays] = useState<PolishedDay[]>([]);
  const [savingDraft, setSavingDraft] = useState(false);
  const [savedNotice, setSavedNotice] = useState(false);

  const polishedReport = data?.polished_report || null;

  // Sync viewMode & restore hiddenIds from saved polished_report.selected_ids so isPolishedStale stays accurate
  useEffect(() => {
    setPolishError('');
    setEditingPolished(false);
    if (data?.polished_report) {
      setViewMode('polished');
      const selectedSet = new Set((data.polished_report.selected_ids || []).map(Number));
      if (selectedSet.size > 0 && Array.isArray(data.items)) {
        const restoredHidden = new Set<number>();
        for (const it of data.items) {
          if (!selectedSet.has(it.id)) restoredHidden.add(it.id);
        }
        setHiddenIds(restoredHidden);
      } else {
        setHiddenIds(new Set());
      }
    } else {
      setViewMode('raw');
      setHiddenIds(new Set());
    }
  }, [data?.week_start, data?.include_sunday, projectId, data?.polished_report?.id]);

  const today = todayIso();

  const toggleHideItem = (id: number) => {
    setHiddenIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const resetHiddenItems = () => setHiddenIds(new Set());

  const { visibleStats, byProjectVisible, dayRows, currentSelectedIdsKey } = useMemo(() => {
    if (!data) {
      return {
        visibleStats: { total: 0, activeDays: 0, projects: 0, hiddenCount: 0 },
        byProjectVisible: [] as Array<{ name: string; color: string; count: number; pct: number }>,
        dayRows: [] as Array<{
          date: string;
          isWeekend: boolean;
          allExact: CalendarWorkItem[];
          visibleExact: CalendarWorkItem[];
          shownExact: CalendarWorkItem[];
          collapsedCount: number;
          collapsedProjects: string[];
          spanVisible: CalendarWorkItem[];
        }>,
        currentSelectedIdsKey: '',
      };
    }

    const visibleAll: CalendarWorkItem[] = [];
    let hiddenCountInWeek = 0;

    const rows = data.days.map((day) => {
      const visibleExact = day.exact_items.filter((it) => {
        if (hiddenIds.has(it.id)) {
          hiddenCountInWeek += 1;
          return false;
        }
        return true;
      });
      const spanVisible = autoSpan
        ? day.span_items.filter((it) => !hiddenIds.has(it.id))
        : [];
      visibleAll.push(...visibleExact);

      const compactInfo =
        compactMode && !curateMode
          ? prioritizeCompactItems(visibleExact)
          : { shown: visibleExact, collapsedCount: 0, collapsedProjects: [] };

      return {
        date: day.date,
        isWeekend: day.is_weekend,
        allExact: day.exact_items,
        visibleExact,
        shownExact: compactInfo.shown,
        collapsedCount: compactInfo.collapsedCount,
        collapsedProjects: compactInfo.collapsedProjects,
        spanVisible,
      };
    });

    const pMap = new Map<string, { name: string; color: string; count: number }>();
    for (const it of visibleAll) {
      const key = it.project_id ? String(it.project_id) : 'unassigned';
      const cur = pMap.get(key) || {
        name: it.project_name || 'ไม่ระบุโปรเจกต์',
        color: it.project_color || '#64748B',
        count: 0,
      };
      cur.count += 1;
      pMap.set(key, cur);
    }
    const total = visibleAll.length;
    const byProject = Array.from(pMap.values())
      .sort((a, b) => b.count - a.count)
      .map((p) => ({
        ...p,
        pct: total > 0 ? Math.round((p.count / total) * 100) : 0,
      }));

    const currentSelectedIdsKey = visibleAll
      .map((it) => it.id)
      .sort((a, b) => a - b)
      .join(',');

    return {
      visibleStats: {
        total,
        activeDays: rows.filter((r) => r.visibleExact.length > 0).length,
        projects: byProject.length,
        hiddenCount: hiddenCountInWeek,
      },
      byProjectVisible: byProject,
      dayRows: rows,
      currentSelectedIdsKey,
    };
  }, [data, hiddenIds, compactMode, curateMode, autoSpan]);

  const isPolishedStale = useMemo(() => {
    if (!polishedReport) return false;
    const savedKey = [...(polishedReport.selected_ids || [])].sort((a, b) => a - b).join(',');
    return savedKey !== currentSelectedIdsKey;
  }, [polishedReport, currentSelectedIdsKey]);

  const handlePolishWithAi = async (force = false) => {
    if (!data) return;
    setPolishError('');
    setPolishing(true);
    try {
      const res = await api.polishWeeklyOverview({
        week_start: data.week_start,
        include_sunday: includeSunday,
        project_id: projectId ?? null,
        hidden_ids: Array.from(hiddenIds),
        force,
      });
      onPolishedReportChange?.(res.report);
      setViewMode('polished');
      setCurateMode(false);
      setEditingPolished(false);
    } catch (err) {
      setPolishError(err instanceof Error ? err.message : 'AI เกลาข้อความไม่สำเร็จ');
    } finally {
      setPolishing(false);
    }
  };

  const startEditingPolished = () => {
    if (!polishedReport) return;
    setDraftHeadline(polishedReport.headline || '');
    setDraftOverallNote(polishedReport.overall_note || '');
    setDraftDays(
      polishedReport.days.map((d) => ({
        date: d.date,
        bullets: d.bullets.map((b) => ({ ...b })),
      }))
    );
    setEditingPolished(true);
  };

  const handleSavePolishedEdits = async () => {
    if (!data || !polishedReport) return;
    setSavingDraft(true);
    setPolishError('');
    try {
      const res = await api.updateWeeklyPolishedReport({
        week_start: data.week_start,
        include_sunday: includeSunday,
        project_id: projectId ?? null,
        headline: draftHeadline,
        days: draftDays,
        overall_note: draftOverallNote,
      });
      onPolishedReportChange?.(res.report);
      setEditingPolished(false);
      setSavedNotice(true);
      setTimeout(() => setSavedNotice(false), 2500);
    } catch (err) {
      setPolishError(err instanceof Error ? err.message : 'บันทึกข้อความไม่สำเร็จ');
    } finally {
      setSavingDraft(false);
    }
  };

  const updateDraftBulletText = (dateIso: string, idx: number, nextText: string) => {
    setDraftDays((prev) =>
      prev.map((d) =>
        d.date === dateIso
          ? {
              ...d,
              bullets: d.bullets.map((b, i) => (i === idx ? { ...b, text: nextText } : b)),
            }
          : d
      )
    );
  };

  const removeDraftBullet = (dateIso: string, idx: number) => {
    setDraftDays((prev) =>
      prev.map((d) =>
        d.date === dateIso
          ? { ...d, bullets: d.bullets.filter((_, i) => i !== idx) }
          : d
      )
    );
  };

  const addDraftBullet = (dateIso: string) => {
    const defaultProj = byProjectVisible[0] || { name: 'งานทั่วไป', color: '#475569' };
    setDraftDays((prev) =>
      prev.map((d) =>
        d.date === dateIso
          ? {
              ...d,
              bullets: [
                ...d.bullets,
                { project_name: defaultProj.name, project_color: defaultProj.color, text: '' },
              ],
            }
          : d
      )
    );
  };

  const handleExportPng = async () => {
    if (!data) return;
    setExportError('');
    setExporting(true);
    try {
      await exportWeeklyReportPng({
        data,
        hiddenIds,
        compactMode,
        showSpanItems: autoSpan,
        includeDigestInImage,
        projectFilterName,
        polishedReport: viewMode === 'polished' ? polishedReport : null,
      });
    } catch (err) {
      setExportError(err instanceof Error ? err.message : 'ส่งออกรูปภาพไม่สำเร็จ');
    } finally {
      setExporting(false);
    }
  };

  const handleCopyDigest = async () => {
    const text = data?.weekly_digest?.summary_text;
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      setCopiedDigest(true);
      setTimeout(() => setCopiedDigest(false), 2500);
    } catch {
      // Fallback textarea copy for older mobile WebViews
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
      setCopiedDigest(true);
      setTimeout(() => setCopiedDigest(false), 2500);
    }
  };

  const handleCopyPolished = async () => {
    if (!data || !polishedReport) return;
    const text = formatPolishedReportAsText(data, polishedReport);
    try {
      await navigator.clipboard.writeText(text);
      setCopiedPolished(true);
      setTimeout(() => setCopiedPolished(false), 2500);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
      setCopiedPolished(true);
      setTimeout(() => setCopiedPolished(false), 2500);
    }
  };

  const rangeLabel = data
    ? formatThaiRangeLabel(data.week_start, data.week_end)
    : formatThaiRangeLabel(weekStart, shiftDaysIso(weekStart, includeSunday ? 6 : 5));

  const hasDigest = Boolean(data?.weekly_digest?.summary_text);

  return (
    <div className="bg-white border border-slate-200 rounded-xl shadow-sm overflow-hidden">
      {/* Top Toolbar (iPhone-First Streamlined Layout) */}
      <div className="p-3.5 sm:p-5 border-b border-slate-200 space-y-3">
        {/* Row 1: Title + Week Stepper */}
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <CalendarRange className="w-5 h-5 text-indigo-600 shrink-0" />
            <div className="min-w-0">
              <h2 className="text-sm sm:text-base font-bold text-slate-900 truncate">
                ภาพรวมรายสัปดาห์ ({includeSunday ? 'จ.–อา.' : 'จ.–ส.'})
              </h2>
              <p className="text-xs text-slate-500 truncate">
                {rangeLabel}
                {projectFilterName ? ` • ${projectFilterName}` : ''}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={() => onChangeWeekStart(shiftWeekIso(weekStart, -1))}
              className="p-2 sm:p-1.5 rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-100 active:bg-slate-200"
              title="สัปดาห์ก่อนหน้า"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => onChangeWeekStart(getMondayOfWeekIso())}
              className="px-2.5 py-2 sm:py-1.5 rounded-lg border border-slate-200 text-xs font-medium text-slate-700 hover:bg-slate-100 active:bg-slate-200"
            >
              สัปดาห์นี้
            </button>
            <button
              type="button"
              onClick={() => onChangeWeekStart(shiftWeekIso(weekStart, 1))}
              className="p-2 sm:p-1.5 rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-100 active:bg-slate-200"
              title="สัปดาห์ถัดไป"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Row 2: Primary Action Bar (2 Thumb-Friendly Actions + 1 Options Button) */}
        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={loading || !data || exporting || editingPolished}
            onClick={handleExportPng}
            className="flex-1 sm:flex-none inline-flex items-center justify-center gap-1.5 px-3.5 py-2.5 sm:py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 active:bg-indigo-800 disabled:opacity-50 text-white text-xs sm:text-sm font-semibold shadow-sm transition"
          >
            {exporting ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <Download className="w-4 h-4" />
            )}
            <span>
              {exporting
                ? 'กำลังสร้างรูป...'
                : viewMode === 'polished' && polishedReport
                ? 'บันทึกรูป (ฉบับ AI)'
                : 'บันทึกรูป PNG'}
            </span>
          </button>

          {polishedReport && viewMode === 'polished' ? (
            <button
              type="button"
              onClick={handleCopyPolished}
              className="flex-1 sm:flex-none inline-flex items-center justify-center gap-1.5 px-3.5 py-2.5 sm:py-2 rounded-xl border border-violet-200 bg-violet-50 hover:bg-violet-100 active:bg-violet-200 text-violet-700 text-xs sm:text-sm font-semibold transition"
            >
              {copiedPolished ? (
                <>
                  <Check className="w-4 h-4 text-emerald-600" /> คัดลอกแล้ว!
                </>
              ) : (
                <>
                  <Copy className="w-4 h-4" /> คัดลอกข้อความ
                </>
              )}
            </button>
          ) : (
            <button
              type="button"
              disabled={loading || !data || polishing || visibleStats.total === 0}
              onClick={() => handlePolishWithAi(Boolean(polishedReport))}
              className="flex-1 sm:flex-none inline-flex items-center justify-center gap-1.5 px-3.5 py-2.5 sm:py-2 rounded-xl bg-violet-600 hover:bg-violet-700 active:bg-violet-800 disabled:opacity-50 text-white text-xs sm:text-sm font-semibold shadow-sm transition"
            >
              {polishing ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Wand2 className="w-4 h-4" />
              )}
              <span>{polishing ? 'AI กำลังเกลา...' : 'เกลาด้วย AI'}</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => setOptionsOpen((v) => !v)}
            className={`relative inline-flex items-center justify-center gap-1.5 px-3 py-2.5 sm:py-2 rounded-xl border text-xs sm:text-sm font-medium transition shrink-0 ${
              optionsOpen || curateMode || visibleStats.hiddenCount > 0
                ? 'bg-slate-900 border-slate-900 text-white'
                : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
            }`}
            title="ตัวเลือกเพิ่มเติม"
          >
            <SlidersHorizontal className="w-4 h-4" />
            <span className="hidden sm:inline">ตัวเลือก</span>
            {((!includeSunday && data?.has_sunday_items) || visibleStats.hiddenCount > 0) && (
              <span className="absolute -top-1 -right-1 w-2.5 h-2.5 rounded-full bg-amber-500 ring-2 ring-white" />
            )}
          </button>
        </div>

        {/* Row 3: Clean iOS-Style Segmented Mode Switcher (only when polishedReport exists) */}
        {polishedReport && (
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div className="grid grid-cols-2 sm:inline-flex rounded-xl border border-slate-200 bg-slate-100/80 p-1">
              <button
                type="button"
                onClick={() => {
                  setViewMode('polished');
                  setCurateMode(false);
                }}
                className={`inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition ${
                  viewMode === 'polished'
                    ? 'bg-white text-violet-700 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Sparkles className="w-3.5 h-3.5" />
                ฉบับ AI เกลาแล้ว
              </button>
              <button
                type="button"
                onClick={() => {
                  setViewMode('raw');
                  setEditingPolished(false);
                }}
                className={`inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition ${
                  viewMode === 'raw'
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                รายการดิบ ({visibleStats.total})
              </button>
            </div>

            {viewMode === 'polished' && (
              <div className="flex items-center justify-end gap-2">
                {savedNotice && (
                  <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-600">
                    <Check className="w-3.5 h-3.5" /> บันทึกแล้ว
                  </span>
                )}
                {!editingPolished ? (
                  <button
                    type="button"
                    onClick={startEditingPolished}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700"
                  >
                    <PenLine className="w-3.5 h-3.5" /> แก้ไขข้อความ
                  </button>
                ) : (
                  <div className="flex items-center gap-1.5 w-full sm:w-auto">
                    <button
                      type="button"
                      disabled={savingDraft}
                      onClick={() => setEditingPolished(false)}
                      className="flex-1 sm:flex-none px-3 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-medium text-slate-600"
                    >
                      ยกเลิก
                    </button>
                    <button
                      type="button"
                      disabled={savingDraft}
                      onClick={handleSavePolishedEdits}
                      className="flex-1 sm:flex-none inline-flex items-center justify-center gap-1 px-3.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-semibold"
                    >
                      {savingDraft ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Save className="w-3.5 h-3.5" />
                      )}
                      บันทึกการแก้ไข
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {/* Collapsible Options Drawer (Keeps iPhone Screen Clean) */}
        {optionsOpen && (
          <div className="rounded-xl bg-slate-50 border border-slate-200 p-3 space-y-3">
            <div className="grid grid-cols-2 sm:flex sm:flex-wrap gap-2">
              <button
                type="button"
                onClick={() => onToggleIncludeSunday(!includeSunday)}
                className={`inline-flex items-center justify-center gap-1.5 px-2.5 py-2 sm:py-1.5 rounded-lg border text-xs font-medium transition ${
                  includeSunday
                    ? 'bg-indigo-50 border-indigo-300 text-indigo-700'
                    : 'bg-white border-slate-200 text-slate-600'
                }`}
              >
                <span>รวมวันอาทิตย์</span>
                {!includeSunday && data?.has_sunday_items && (
                  <span className="px-1.5 py-0.5 rounded-full bg-amber-100 text-amber-700 text-[10px] font-semibold">
                    มีงาน
                  </span>
                )}
              </button>

              <button
                type="button"
                onClick={() => onToggleAutoSpan(!autoSpan)}
                className={`inline-flex items-center justify-center gap-1.5 px-2.5 py-2 sm:py-1.5 rounded-lg border text-xs font-medium transition ${
                  autoSpan
                    ? 'bg-indigo-50 border-indigo-300 text-indigo-700'
                    : 'bg-white border-slate-200 text-slate-600'
                }`}
              >
                <Sparkles className="w-3.5 h-3.5" />
                <span>งานต่อเนื่อง</span>
              </button>

              {viewMode === 'raw' && (
                <>
                  <button
                    type="button"
                    onClick={() => setCompactMode((v) => !v)}
                    className={`inline-flex items-center justify-center gap-1.5 px-2.5 py-2 sm:py-1.5 rounded-lg border text-xs font-medium transition ${
                      compactMode
                        ? 'bg-indigo-50 border-indigo-300 text-indigo-700'
                        : 'bg-white border-slate-200 text-slate-600'
                    }`}
                  >
                    <Layers className="w-3.5 h-3.5" />
                    <span>โหมดกระชับ</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setCurateMode((v) => !v)}
                    className={`inline-flex items-center justify-center gap-1.5 px-2.5 py-2 sm:py-1.5 rounded-lg border text-xs font-medium transition ${
                      curateMode
                        ? 'bg-amber-50 border-amber-300 text-amber-800'
                        : 'bg-white border-slate-200 text-slate-600'
                    }`}
                  >
                    <EyeOff className="w-3.5 h-3.5" />
                    <span>เลือกซ่อน{visibleStats.hiddenCount > 0 ? ` (${visibleStats.hiddenCount})` : ''}</span>
                  </button>
                </>
              )}

              {polishedReport && (
                <button
                  type="button"
                  disabled={loading || !data || polishing || visibleStats.total === 0}
                  onClick={() => handlePolishWithAi(true)}
                  className="inline-flex items-center justify-center gap-1.5 px-2.5 py-2 sm:py-1.5 rounded-lg border border-violet-200 bg-violet-50 hover:bg-violet-100 disabled:opacity-50 text-violet-700 text-xs font-semibold transition"
                >
                  {polishing ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Wand2 className="w-3.5 h-3.5" />
                  )}
                  <span>เกลาใหม่ด้วย AI</span>
                </button>
              )}

              {hasDigest && (
                <button
                  type="button"
                  onClick={handleCopyDigest}
                  className="inline-flex items-center justify-center gap-1.5 px-2.5 py-2 sm:py-1.5 rounded-lg border border-indigo-200 bg-white hover:bg-indigo-50 text-indigo-700 text-xs font-medium transition"
                >
                  {copiedDigest ? (
                    <>
                      <Check className="w-3.5 h-3.5 text-emerald-600" /> คัดลอก Digest แล้ว
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5" /> คัดลอก Digest
                    </>
                  )}
                </button>
              )}
            </div>

            {visibleStats.hiddenCount > 0 && (
              <div className="flex items-center justify-between text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-1.5">
                <span>กำลังซ่อนอยู่ {visibleStats.hiddenCount} รายการ</span>
                <button
                  type="button"
                  onClick={resetHiddenItems}
                  className="inline-flex items-center gap-1 font-semibold underline"
                >
                  <RotateCcw className="w-3 h-3" /> แสดงทั้งหมด
                </button>
              </div>
            )}

            {hasDigest && (
              <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-200 text-xs">
                <label className="inline-flex items-center gap-2 text-slate-600 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={includeDigestInImage}
                    onChange={(e) => setIncludeDigestInImage(e.target.checked)}
                    className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                  />
                  <span>แนบ AI Weekly Digest ท้ายรูป PNG</span>
                </label>

                <button
                  type="button"
                  onClick={() => setDigestExpanded((v) => !v)}
                  className="inline-flex items-center gap-1 text-indigo-600 hover:text-indigo-800 font-medium"
                >
                  {digestExpanded ? (
                    <>
                      ซ่อน Digest <ChevronUp className="w-3.5 h-3.5" />
                    </>
                  ) : (
                    <>
                      ดู Digest ({data?.weekly_digest?.digest_date}){' '}
                      <ChevronDown className="w-3.5 h-3.5" />
                    </>
                  )}
                </button>
              </div>
            )}
          </div>
        )}

        {polishedReport && isPolishedStale && (
          <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-lg bg-amber-50 border border-amber-200 text-amber-800 text-xs">
            <span>รายการงานที่เลือกมีการเปลี่ยนแปลงหลังจากเกลาครั้งล่าสุด</span>
            <button
              type="button"
              disabled={polishing}
              onClick={() => handlePolishWithAi(true)}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-amber-600 hover:bg-amber-700 text-white font-semibold"
            >
              <Wand2 className="w-3 h-3" /> เกลาใหม่ตอนนี้
            </button>
          </div>
        )}

        {polishError && (
          <div className="p-2.5 rounded-lg bg-rose-50 border border-rose-200 text-rose-700 text-xs">
            {polishError}
          </div>
        )}

        {exportError && (
          <div className="p-2.5 rounded-lg bg-rose-50 border border-rose-200 text-rose-700 text-xs">
            {exportError}
          </div>
        )}
      </div>

      {/* Collapsible Weekly Digest Preview */}
      {hasDigest && digestExpanded && data?.weekly_digest && (
        <div className="px-4 sm:px-5 py-3.5 bg-indigo-50/70 border-b border-indigo-100 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-indigo-900">
              AI Weekly Digest ({data.weekly_digest.start_date} – {data.weekly_digest.end_date})
            </span>
            <button
              type="button"
              onClick={handleCopyDigest}
              className="inline-flex items-center gap-1 px-2 py-1 rounded bg-white border border-indigo-200 text-[11px] font-medium text-indigo-700 hover:bg-indigo-50"
            >
              {copiedDigest ? <Check className="w-3 h-3 text-emerald-600" /> : <Copy className="w-3 h-3" />}
              {copiedDigest ? 'คัดลอกแล้ว' : 'คัดลอก'}
            </button>
          </div>
          <pre className="whitespace-pre-wrap font-sans text-xs text-slate-800 bg-white border border-indigo-100 rounded-lg p-3 max-h-64 overflow-y-auto leading-relaxed">
            {data.weekly_digest.summary_text}
          </pre>
        </div>
      )}

      {/* Body: Summary Strip + Project Breakdown + Vertical Day-by-Day Rows */}
      <div className="p-4 sm:p-5 space-y-4 bg-slate-50/50">
        {loading ? (
          <div className="py-12 flex items-center justify-center gap-2 text-slate-400 text-sm">
            <Loader2 className="w-4 h-4 animate-spin" /> กำลังโหลดภาพรวมรายสัปดาห์...
          </div>
        ) : error ? (
          <div className="py-8 px-4 flex flex-col items-center justify-center gap-3 text-center">
            <p className="text-sm text-rose-600 font-medium">{error}</p>
            {onRetry && (
              <button
                type="button"
                onClick={onRetry}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700"
              >
                <RotateCcw className="w-3.5 h-3.5" /> ลองโหลดใหม่
              </button>
            )}
          </div>
        ) : (
          <>
            {/* Compact KPI Strip */}
            <div className="grid grid-cols-3 gap-2.5 sm:gap-3">
              <div className="bg-white border border-slate-200 rounded-xl px-3 py-2.5 text-center">
                <div className="text-lg sm:text-xl font-bold text-indigo-600">
                  {visibleStats.total}
                </div>
                <div className="text-[11px] text-slate-500">งานทั้งหมดในสัปดาห์</div>
              </div>
              <div className="bg-white border border-slate-200 rounded-xl px-3 py-2.5 text-center">
                <div className="text-lg sm:text-xl font-bold text-sky-600">
                  {visibleStats.activeDays}/{dayRows.length}
                </div>
                <div className="text-[11px] text-slate-500">วันที่ลงบันทึกงาน</div>
              </div>
              <div className="bg-white border border-slate-200 rounded-xl px-3 py-2.5 text-center">
                <div className="text-lg sm:text-xl font-bold text-emerald-600">
                  {visibleStats.projects}
                </div>
                <div className="text-[11px] text-slate-500">ระบบที่ดูแล</div>
              </div>
            </div>

            {/* Project Breakdown Bar + Legend */}
            {byProjectVisible.length > 0 && (
              <div className="bg-white border border-slate-200 rounded-xl p-3.5 space-y-2.5">
                <div className="h-2.5 w-full rounded-full overflow-hidden flex bg-slate-100">
                  {byProjectVisible.map((p) => (
                    <div
                      key={p.name}
                      style={{
                        width: `${Math.max(p.pct, 2)}%`,
                        backgroundColor: p.color,
                      }}
                      title={`${p.name}: ${p.count} รายการ (${p.pct}%)`}
                    />
                  ))}
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {byProjectVisible.map((p) => (
                    <span
                      key={p.name}
                      className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-slate-50 border border-slate-200 text-xs font-medium text-slate-700"
                    >
                      <span
                        className="w-2.5 h-2.5 rounded-full shrink-0"
                        style={{ backgroundColor: p.color }}
                      />
                      <span>{p.name}</span>
                      <span className="text-slate-400">
                        ({p.count} · {p.pct}%)
                      </span>
                    </span>
                  ))}
                </div>
              </div>
            )}

            {/* Polished Headline Banner (AI Mode) */}
            {viewMode === 'polished' && polishedReport && (polishedReport.headline || editingPolished) && (
              <div className="bg-violet-50/80 border border-violet-200 rounded-xl px-4 py-3">
                <div className="text-[11px] font-semibold text-violet-700 mb-1 flex items-center gap-1">
                  <Sparkles className="w-3.5 h-3.5" />
                  หัวข้อสรุปประจำสัปดาห์ (แสดงบนหัวรูป PNG)
                </div>
                {editingPolished ? (
                  <input
                    type="text"
                    value={draftHeadline}
                    onChange={(e) => setDraftHeadline(e.target.value)}
                    placeholder="สรุปหัวใจสำคัญของสัปดาห์นี้สั้นๆ 1 บรรทัด..."
                    className="w-full px-3 py-1.5 rounded-lg border border-violet-300 bg-white text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-violet-400"
                  />
                ) : (
                  <p className="text-sm font-semibold text-violet-950">{polishedReport.headline}</p>
                )}
              </div>
            )}

            {/* Vertical Day-by-Day Timeline */}
            {viewMode === 'polished' && polishedReport ? (
              <div className="space-y-2.5">
                {(editingPolished ? draftDays : polishedReport.days).map((pDay) => {
                  const dt = parseIso(pDay.date);
                  const dayName = THAI_DAYS_FULL[dt.getDay()];
                  const dateShort = formatThaiShortDate(pDay.date);
                  const isToday = pDay.date === today;
                  const matchingRawDay = dayRows.find((r) => r.date === pDay.date);
                  const spanLabels: string[] = [];
                  if (autoSpan && matchingRawDay && matchingRawDay.spanVisible.length > 0) {
                    const seen = new Set<string>();
                    for (const s of matchingRawDay.spanVisible) {
                      const pName = s.project_name || 'งานทั่วไป';
                      const targetDay = polishedReport.days.find((d) => d.date === s.work_date);
                      const matchedBullet =
                        targetDay?.bullets.find((b) => (b.project_name || 'งานทั่วไป') === pName) ||
                        targetDay?.bullets[0];
                      const label = `${pName}: ${matchedBullet?.text || s.title}`;
                      if (!seen.has(label)) {
                        seen.add(label);
                        spanLabels.push(label);
                      }
                    }
                  }
                  const hasAnyWork = pDay.bullets.length > 0 || spanLabels.length > 0;

                  return (
                    <div
                      key={pDay.date}
                      className={`rounded-xl border transition overflow-hidden ${
                        isToday
                          ? 'bg-white border-violet-300 ring-1 ring-violet-100'
                          : hasAnyWork
                          ? 'bg-white border-slate-200'
                          : 'bg-slate-50/70 border-slate-200/80'
                      }`}
                    >
                      <div className="flex flex-col sm:flex-row">
                        <div
                          className={`sm:w-40 shrink-0 px-3.5 py-2.5 sm:py-3.5 border-b sm:border-b-0 sm:border-r border-slate-100 flex sm:flex-col items-center sm:items-start justify-between sm:justify-start gap-1 ${
                            hasAnyWork
                              ? 'border-l-4 border-l-violet-500'
                              : 'border-l-4 border-l-slate-300'
                          }`}
                        >
                          <div className="flex items-center gap-2 sm:flex-col sm:items-start sm:gap-0.5">
                            <span
                              className={`text-sm font-bold ${
                                isToday
                                  ? 'text-violet-700'
                                  : hasAnyWork
                                  ? 'text-slate-900'
                                  : 'text-slate-400'
                              }`}
                            >
                              {dayName}
                              {isToday && (
                                <span className="ml-1.5 px-1.5 py-0.5 rounded bg-violet-100 text-violet-700 text-[10px] font-semibold">
                                  วันนี้
                                </span>
                              )}
                            </span>
                            <span className="text-xs text-slate-500">{dateShort}</span>
                          </div>
                          {pDay.bullets.length > 0 && (
                            <span className="px-2 py-0.5 rounded-full bg-violet-50 text-violet-700 text-[11px] font-semibold">
                              {pDay.bullets.length} ประเด็น
                            </span>
                          )}
                        </div>

                        <div className="flex-1 p-3 sm:p-3.5 space-y-2">
                          {!hasAnyWork && !editingPolished ? (
                            <p className="text-xs text-slate-400 py-1">
                              — ไม่มีรายการบันทึกงานในวันนี้ —
                            </p>
                          ) : (
                            <>
                              {pDay.bullets.map((b, idx) => (
                                <div
                                  key={`${pDay.date}-${idx}`}
                                  className="rounded-lg px-3 py-2 bg-slate-50/90 border border-slate-100 space-y-1.5"
                                >
                                  <div className="flex items-center justify-between gap-2">
                                    <span
                                      className="px-2 py-0.5 rounded text-[11px] font-semibold text-white"
                                      style={{ backgroundColor: b.project_color || '#475569' }}
                                    >
                                      {b.project_name || 'งานทั่วไป'}
                                    </span>
                                    {editingPolished && (
                                      <button
                                        type="button"
                                        onClick={() => removeDraftBullet(pDay.date, idx)}
                                        className="p-1 rounded text-slate-400 hover:text-rose-600 hover:bg-rose-50"
                                        title="ลบข้อย่อยนี้"
                                      >
                                        <Trash2 className="w-3.5 h-3.5" />
                                      </button>
                                    )}
                                  </div>
                                  {editingPolished ? (
                                    <input
                                      type="text"
                                      value={b.text}
                                      onChange={(e) =>
                                        updateDraftBulletText(pDay.date, idx, e.target.value)
                                      }
                                      className="w-full px-2.5 py-1.5 rounded-md border border-slate-300 bg-white text-xs sm:text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-violet-400"
                                    />
                                  ) : (
                                    <p className="text-xs sm:text-sm font-medium text-slate-900 leading-snug">
                                      {b.text}
                                    </p>
                                  )}
                                </div>
                              ))}
                              {editingPolished && (
                                <button
                                  type="button"
                                  onClick={() => addDraftBullet(pDay.date)}
                                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-dashed border-slate-300 text-xs text-slate-500 hover:text-violet-700 hover:border-violet-300"
                                >
                                  <Plus className="w-3.5 h-3.5" /> เพิ่มประเด็นวันนี้
                                </button>
                              )}
                              {!editingPolished && spanLabels.length > 0 && (
                                <div className="pt-1 flex flex-wrap items-center gap-1.5 text-[11px] text-indigo-700">
                                  <span className="font-semibold">↳ ดำเนินการต่อเนื่อง:</span>
                                  {spanLabels.map((lbl, sIdx) => (
                                    <span
                                      key={`pspan-${pDay.date}-${sIdx}`}
                                      className="px-2 py-0.5 rounded bg-indigo-50 border border-indigo-100 text-indigo-700"
                                    >
                                      {lbl}
                                    </span>
                                  ))}
                                </div>
                              )}
                            </>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })}

                {(polishedReport.overall_note || editingPolished) && (
                  <div className="bg-sky-50/80 border border-sky-200 rounded-xl px-4 py-3 space-y-1.5">
                    <div className="text-xs font-bold text-sky-900">สรุปภาพรวมประจำสัปดาห์</div>
                    {editingPolished ? (
                      <textarea
                        rows={2}
                        value={draftOverallNote}
                        onChange={(e) => setDraftOverallNote(e.target.value)}
                        className="w-full px-3 py-2 rounded-lg border border-sky-300 bg-white text-xs sm:text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-sky-400"
                      />
                    ) : (
                      <p className="text-xs sm:text-sm text-slate-800 leading-relaxed">
                        {polishedReport.overall_note}
                      </p>
                    )}
                  </div>
                )}
              </div>
            ) : (
            <div className="space-y-2.5">
              {dayRows.map((day) => {
                const dt = parseIso(day.date);
                const dayName = THAI_DAYS_FULL[dt.getDay()];
                const dateShort = formatThaiShortDate(day.date);
                const isToday = day.date === today;
                const displayItems = curateMode ? day.allExact : day.shownExact;
                const hasAnyWork = displayItems.length > 0 || day.spanVisible.length > 0;

                return (
                  <div
                    key={day.date}
                    className={`rounded-xl border transition overflow-hidden ${
                      isToday
                        ? 'bg-white border-indigo-300 ring-1 ring-indigo-100'
                        : hasAnyWork
                        ? 'bg-white border-slate-200'
                        : 'bg-slate-50/70 border-slate-200/80'
                    }`}
                  >
                    <div className="flex flex-col sm:flex-row">
                      {/* Left Day Header */}
                      <div
                        className={`sm:w-40 shrink-0 px-3.5 py-2.5 sm:py-3.5 border-b sm:border-b-0 sm:border-r border-slate-100 flex sm:flex-col items-center sm:items-start justify-between sm:justify-start gap-1 ${
                          hasAnyWork
                            ? 'border-l-4 border-l-indigo-500'
                            : 'border-l-4 border-l-slate-300'
                        }`}
                      >
                        <div className="flex items-center gap-2 sm:flex-col sm:items-start sm:gap-0.5">
                          <span
                            className={`text-sm font-bold ${
                              isToday
                                ? 'text-indigo-700'
                                : hasAnyWork
                                ? 'text-slate-900'
                                : 'text-slate-400'
                            }`}
                          >
                            {dayName}
                            {isToday && (
                              <span className="ml-1.5 px-1.5 py-0.5 rounded bg-indigo-100 text-indigo-700 text-[10px] font-semibold">
                                วันนี้
                              </span>
                            )}
                          </span>
                          <span className="text-xs text-slate-500">{dateShort}</span>
                        </div>
                        {day.visibleExact.length > 0 && (
                          <span className="px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-700 text-[11px] font-semibold">
                            {day.visibleExact.length} รายการ
                          </span>
                        )}
                      </div>

                      {/* Right Work Items */}
                      <div className="flex-1 p-3 sm:p-3.5 space-y-2">
                        {!hasAnyWork ? (
                          <p className="text-xs text-slate-400 py-1">
                            — ไม่มีรายการบันทึกงานในวันนี้ —
                          </p>
                        ) : (
                          <>
                            {displayItems.map((item) => {
                              const isHidden = hiddenIds.has(item.id);
                              return (
                                <div
                                  key={item.id}
                                  className={`rounded-lg px-3 py-2 border transition flex items-start justify-between gap-2 ${
                                    isHidden
                                      ? 'bg-slate-100/80 border-dashed border-slate-300 opacity-55'
                                      : 'bg-slate-50/90 border-slate-100 hover:border-slate-200'
                                  }`}
                                >
                                  <div className="min-w-0 space-y-1 flex-1">
                                    <div className="flex flex-wrap items-center gap-1.5">
                                      <span
                                        className="px-2 py-0.5 rounded text-[11px] font-semibold text-white"
                                        style={{
                                          backgroundColor: item.project_color || '#475569',
                                        }}
                                      >
                                        {item.project_name || 'ไม่ระบุโปรเจกต์'}
                                      </span>
                                      {(item.category_name || item.category) && (
                                        <span className="px-1.5 py-0.5 rounded bg-slate-200/80 text-slate-700 text-[11px] font-medium">
                                          {item.category_name || item.category}
                                        </span>
                                      )}
                                      <span
                                        className={`inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded text-[10px] font-medium ${
                                          item.source_type === 'git'
                                            ? 'bg-emerald-50 text-emerald-700'
                                            : 'bg-sky-50 text-sky-700'
                                        }`}
                                      >
                                        {item.source_type === 'git' ? (
                                          <GitCommit className="w-3 h-3" />
                                        ) : (
                                          <PenLine className="w-3 h-3" />
                                        )}
                                        {item.source_type === 'git' ? 'Git' : 'Manual'}
                                      </span>
                                      {item.is_pinned && (
                                        <span className="inline-flex items-center gap-0.5 text-[11px] font-semibold text-amber-600">
                                          <Pin className="w-3 h-3" /> เด่น
                                        </span>
                                      )}
                                      {item.status === 'blocker' && (
                                        <span className="px-1.5 py-0.5 rounded bg-rose-100 text-rose-700 text-[10px] font-semibold">
                                          ติดปัญหา
                                        </span>
                                      )}
                                    </div>
                                    <p
                                      className={`text-xs sm:text-sm font-medium leading-snug ${
                                        isHidden ? 'line-through text-slate-400' : 'text-slate-900'
                                      }`}
                                    >
                                      {item.title}
                                    </p>
                                  </div>

                                  {curateMode && (
                                    <button
                                      type="button"
                                      onClick={() => toggleHideItem(item.id)}
                                      className={`p-1.5 rounded-lg border text-xs shrink-0 transition ${
                                        isHidden
                                          ? 'bg-white border-slate-300 text-slate-500 hover:text-indigo-600'
                                          : 'bg-white border-slate-200 text-slate-600 hover:bg-rose-50 hover:text-rose-600 hover:border-rose-200'
                                      }`}
                                      title={isHidden ? 'นำกลับมาแสดงในรูป' : 'ซ่อนรายการนี้จากรูป'}
                                    >
                                      {isHidden ? (
                                        <Eye className="w-3.5 h-3.5" />
                                      ) : (
                                        <EyeOff className="w-3.5 h-3.5" />
                                      )}
                                    </button>
                                  )}
                                </div>
                              );
                            })}

                            {!curateMode && day.collapsedCount > 0 && (
                              <div className="text-xs text-slate-500 pl-1">
                                + อีก {day.collapsedCount} รายการย่อย
                                {day.collapsedProjects.length > 0
                                  ? ` (${day.collapsedProjects.slice(0, 3).join(', ')})`
                                  : ''}
                              </div>
                            )}

                            {day.spanVisible.length > 0 && (
                              <div className="pt-1 flex flex-wrap items-center gap-1.5 text-[11px] text-indigo-700">
                                <span className="font-semibold">↳ งานต่อเนื่อง:</span>
                                {day.spanVisible.map((s) => (
                                  <span
                                    key={`span-${s.id}`}
                                    className="px-2 py-0.5 rounded bg-indigo-50 border border-indigo-100 text-indigo-700"
                                  >
                                    {s.project_name ? `${s.project_name}: ` : ''}
                                    {s.title}
                                  </span>
                                ))}
                              </div>
                            )}
                          </>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
            )}
          </>
        )}
      </div>
    </div>
  );
};

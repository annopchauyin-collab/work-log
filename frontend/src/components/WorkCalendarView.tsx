import React, { useMemo, useState } from 'react';
import {
  Calendar as CalendarIcon,
  ChevronLeft,
  ChevronRight,
  GitCommit,
  PenLine,
  Sparkles,
  Check,
  X,
} from 'lucide-react';
import type { CalendarDayBucket, CalendarWorkItem, WorkCalendarResponse } from '../types';

interface WorkCalendarViewProps {
  calendar: WorkCalendarResponse | null;
  loading: boolean;
  month: string;
  autoSpan: boolean;
  selectedDate: string | null;
  onChangeMonth: (nextMonth: string) => void;
  onToggleAutoSpan: (enabled: boolean) => void;
  onSelectDate: (date: string) => void;
  onUpdateStartedDate: (itemId: number, startedDate: string | null) => Promise<void>;
}

const WEEKDAYS = ['อา.', 'จ.', 'อ.', 'พ.', 'พฤ.', 'ศ.', 'ส.'];
const THAI_MONTHS = [
  'มกราคม',
  'กุมภาพันธ์',
  'มีนาคม',
  'เมษายน',
  'พฤษภาคม',
  'มิถุนายน',
  'กรกฎาคม',
  'สิงหาคม',
  'กันยายน',
  'ตุลาคม',
  'พฤศจิกายน',
  'ธันวาคม',
];

function shiftMonth(monthIso: string, delta: number) {
  const [y, m] = monthIso.split('-').map(Number);
  const d = new Date(y, m - 1 + delta, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

function currentMonthIso() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

function formatThaiMonthHeader(monthIso: string) {
  const [y, m] = monthIso.split('-').map(Number);
  return `${THAI_MONTHS[(m || 1) - 1]} ${y + 543}`;
}

export const WorkCalendarView: React.FC<WorkCalendarViewProps> = ({
  calendar,
  loading,
  month,
  autoSpan,
  selectedDate,
  onChangeMonth,
  onToggleAutoSpan,
  onSelectDate,
  onUpdateStartedDate,
}) => {
  const [editingStartId, setEditingStartId] = useState<number | null>(null);
  const [draftStartDate, setDraftStartDate] = useState('');
  const [savingStart, setSavingStart] = useState(false);

  const gridCells = useMemo(() => {
    if (!calendar) return [] as Array<CalendarDayBucket | null>;
    const first = new Date(`${calendar.month_start}T00:00:00`);
    const blanks = first.getDay();
    const cells: Array<CalendarDayBucket | null> = [
      ...Array.from({ length: blanks }, () => null),
      ...calendar.days,
    ];
    while (cells.length % 7 !== 0) cells.push(null);
    return cells;
  }, [calendar]);

  const activeDayBucket = useMemo(() => {
    if (!calendar || !selectedDate) return null;
    return calendar.days.find((d) => d.date === selectedDate) || null;
  }, [calendar, selectedDate]);

  const handleSaveStart = async (item: CalendarWorkItem) => {
    setSavingStart(true);
    try {
      await onUpdateStartedDate(item.id, draftStartDate || null);
      setEditingStartId(null);
    } finally {
      setSavingStart(false);
    }
  };

  return (
    <div className="bg-white border border-slate-200 rounded-xl shadow-sm overflow-hidden">
      <div className="p-4 sm:p-5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <CalendarIcon className="w-5 h-5 text-indigo-600" />
          <div>
            <h2 className="text-sm sm:text-base font-semibold text-slate-900">
              ปฏิทินการทำงาน — {formatThaiMonthHeader(month)}
            </h2>
            <p className="text-xs text-slate-500">
              แถบทึบ = วันทำงาน/Commit จริง &bull; แถบเส้นประ = ช่วงที่กำลังทำต่อเนื่อง (ระบุเองหรือคาดการณ์)
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <label className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg border border-slate-200 bg-slate-50 text-xs font-medium text-slate-700 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={autoSpan}
              onChange={(e) => onToggleAutoSpan(e.target.checked)}
              className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
            />
            <Sparkles className="w-3.5 h-3.5 text-indigo-500" />
            Smart Auto-Span (สูงสุด {calendar?.max_span_days ?? 7} วันทำการ)
          </label>

          <div className="inline-flex items-center rounded-lg border border-slate-200 bg-white overflow-hidden">
            <button
              type="button"
              onClick={() => onChangeMonth(shiftMonth(month, -1))}
              className="p-1.5 text-slate-600 hover:bg-slate-100"
              title="เดือนก่อนหน้า"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => onChangeMonth(currentMonthIso())}
              className="px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100 border-x border-slate-200"
            >
              เดือนนี้
            </button>
            <button
              type="button"
              onClick={() => onChangeMonth(shiftMonth(month, 1))}
              className="p-1.5 text-slate-600 hover:bg-slate-100"
              title="เดือนถัดไป"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
        </div>
      </div>

      {loading && !calendar ? (
        <div className="p-10 text-center text-sm text-slate-500">กำลังโหลดปฏิทิน...</div>
      ) : (
        <div className="p-3 sm:p-4 space-y-4">
          <div className="grid grid-cols-7 gap-1 text-center text-xs font-semibold text-slate-500">
            {WEEKDAYS.map((wd, idx) => (
              <div
                key={wd}
                className={`py-1 ${idx === 0 || idx === 6 ? 'text-rose-400' : ''}`}
              >
                {wd}
              </div>
            ))}
          </div>

          <div className="grid grid-cols-7 gap-1.5">
            {gridCells.map((day, idx) => {
              if (!day) {
                return (
                  <div
                    key={`pad-${idx}`}
                    className="min-h-[82px] sm:min-h-[104px] rounded-lg bg-slate-50/50 border border-transparent"
                  />
                );
              }
              const dayNum = Number(day.date.slice(8, 10));
              const isSelected = selectedDate === day.date;
              const combined = [
                ...day.exact_items.map((it) => ({ it, isExact: true })),
                ...day.span_items.map((it) => ({ it, isExact: false })),
              ];
              const visible = combined.slice(0, 3);
              const overflow = combined.length - visible.length;

              return (
                <button
                  key={day.date}
                  type="button"
                  onClick={() => onSelectDate(day.date)}
                  className={`min-h-[82px] sm:min-h-[104px] rounded-lg border p-1.5 text-left flex flex-col gap-1 transition ${
                    isSelected
                      ? 'border-indigo-500 ring-2 ring-indigo-200 bg-indigo-50/30'
                      : day.is_weekend
                        ? 'border-slate-200/70 bg-slate-50/90 hover:border-slate-300'
                        : 'border-slate-200 bg-white hover:border-slate-300'
                  }`}
                >
                  <div className="flex items-center justify-between w-full">
                    <span
                      className={`text-xs font-semibold ${
                        day.is_weekend ? 'text-slate-400' : 'text-slate-700'
                      }`}
                    >
                      {dayNum}
                    </span>
                    {combined.length > 0 && (
                      <span className="text-[10px] font-medium text-slate-400">
                        {combined.length}
                      </span>
                    )}
                  </div>

                  <div className="space-y-1 w-full overflow-hidden">
                    {visible.map(({ it, isExact }) => {
                      const color = it.project_color || '#4F46E5';
                      const isEstimated = !isExact && it.span_mode === 'estimated';
                      return (
                        <div
                          key={`${day.date}-${it.id}-${isExact ? 'e' : 's'}`}
                          title={`${it.title} (${it.effective_start} → ${it.effective_end})`}
                          style={
                            isExact
                              ? { backgroundColor: color, color: '#ffffff' }
                              : {
                                  borderColor: color,
                                  color: color,
                                  backgroundColor: `${color}15`,
                                }
                          }
                          className={`truncate rounded px-1.5 py-0.5 text-[10px] leading-tight font-medium ${
                            isExact
                              ? ''
                              : isEstimated
                                ? 'border border-dashed'
                                : 'border'
                          }`}
                        >
                          {it.title}
                        </div>
                      );
                    })}
                    {overflow > 0 && (
                      <div className="text-[10px] text-slate-500 font-medium px-1">
                        +{overflow} รายการ
                      </div>
                    )}
                  </div>
                </button>
              );
            })}
          </div>

          {activeDayBucket && (
            <div className="rounded-xl border border-indigo-200 bg-indigo-50/40 p-4 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold text-slate-900">
                  รายละเอียดงานวันที่ {activeDayBucket.date}
                </h3>
                <span className="text-xs text-slate-500">
                  บันทึก/Commit จริง {activeDayBucket.exact_items.length} &bull; งานต่อเนื่อง{' '}
                  {activeDayBucket.span_items.length}
                </span>
              </div>

              {activeDayBucket.exact_items.length === 0 && activeDayBucket.span_items.length === 0 ? (
                <p className="text-xs text-slate-500">ไม่มีรายการงานในวันนี้</p>
              ) : (
                <div className="space-y-2">
                  {[
                    ...activeDayBucket.exact_items.map((item) => ({ item, isExact: true })),
                    ...activeDayBucket.span_items.map((item) => ({ item, isExact: false })),
                  ].map(({ item, isExact }) => (
                    <div
                      key={`detail-${item.id}-${isExact ? 'e' : 's'}`}
                      className="bg-white rounded-lg border border-slate-200 p-3 flex flex-wrap items-start justify-between gap-2"
                    >
                      <div className="space-y-1 min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                          {item.project_name && (
                            <span
                              className="px-2 py-0.5 rounded-full text-white font-medium"
                              style={{ backgroundColor: item.project_color || '#3B82F6' }}
                            >
                              {item.project_name}
                            </span>
                          )}
                          <span className="px-2 py-0.5 rounded-full bg-slate-100 text-slate-700 font-medium">
                            {item.category_name}
                          </span>
                          <span className="inline-flex items-center gap-0.5 text-slate-500">
                            {item.source_type === 'git' ? (
                              <>
                                <GitCommit className="w-3 h-3" /> Git
                              </>
                            ) : (
                              <>
                                <PenLine className="w-3 h-3" /> Manual
                              </>
                            )}
                          </span>
                          {item.span_mode === 'estimated' && (
                            <span className="px-1.5 py-0.5 rounded bg-amber-50 border border-amber-200 text-amber-800 font-medium">
                              คาดการณ์ ({item.effective_start} → {item.effective_end})
                            </span>
                          )}
                          {item.span_mode === 'explicit' && (
                            <span className="px-1.5 py-0.5 rounded bg-emerald-50 border border-emerald-200 text-emerald-700 font-medium">
                              ระบุวันเริ่ม ({item.effective_start} → {item.effective_end})
                            </span>
                          )}
                        </div>
                        <p className="text-sm font-semibold text-slate-900">{item.title}</p>
                        {item.summary && (
                          <p className="text-xs text-slate-600 whitespace-pre-line">{item.summary}</p>
                        )}
                      </div>

                      <div className="shrink-0">
                        {editingStartId === item.id ? (
                          <div className="flex items-center gap-1 min-w-0 max-w-full">
                            <input
                              type="date"
                              max={item.work_date}
                              value={draftStartDate}
                              onChange={(e) => setDraftStartDate(e.target.value)}
                              className="min-w-0 max-w-[140px] rounded border border-slate-300 px-2 py-1 text-xs"
                            />
                            <button
                              type="button"
                              disabled={savingStart}
                              onClick={() => handleSaveStart(item)}
                              className="p-1 rounded bg-indigo-600 text-white hover:bg-indigo-700"
                              title="บันทึกวันเริ่มทำ"
                            >
                              <Check className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => setEditingStartId(null)}
                              className="p-1 rounded border border-slate-200 text-slate-500 hover:bg-slate-100"
                              title="ยกเลิก"
                            >
                              <X className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => {
                              setEditingStartId(item.id);
                              setDraftStartDate(item.started_date || item.effective_start);
                            }}
                            className="px-2.5 py-1 rounded-lg border border-slate-200 text-xs font-medium text-indigo-600 hover:bg-indigo-50"
                          >
                            {item.started_date ? 'แก้/ล้างวันเริ่ม' : 'ตั้งวันเริ่มจริง'}
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
};

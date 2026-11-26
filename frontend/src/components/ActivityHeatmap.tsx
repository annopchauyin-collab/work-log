import React, { useMemo } from 'react';
import type { HeatmapCell } from '../types';

interface ActivityHeatmapProps {
  cells: HeatmapCell[];
  selectedDate: string | null;
  onSelectDate: (date: string) => void;
}

const LEVEL_COLORS: Record<number, string> = {
  0: 'bg-slate-100 border-slate-200/70',
  1: 'bg-emerald-200 border-emerald-300/70',
  2: 'bg-emerald-400 border-emerald-500/70',
  3: 'bg-emerald-600 border-emerald-700/70',
  4: 'bg-emerald-800 border-emerald-900/70',
};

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

export const ActivityHeatmap: React.FC<ActivityHeatmapProps> = ({
  cells,
  selectedDate,
  onSelectDate,
}) => {
  const { weeks, monthLabels } = useMemo(() => {
    if (cells.length === 0) return { weeks: [] as Array<Array<HeatmapCell | null>>, monthLabels: [] as Array<{ col: number; label: string }> };

    const firstDate = new Date(`${cells[0].date}T00:00:00`);
    const leadingBlanks = firstDate.getDay(); // 0=Sun..6=Sat
    const padded: Array<HeatmapCell | null> = [
      ...Array.from({ length: leadingBlanks }, () => null),
      ...cells,
    ];

    const cols: Array<Array<HeatmapCell | null>> = [];
    for (let i = 0; i < padded.length; i += 7) {
      const slice = padded.slice(i, i + 7);
      while (slice.length < 7) slice.push(null);
      cols.push(slice);
    }

    const labels: Array<{ col: number; label: string }> = [];
    let lastMonth = -1;
    cols.forEach((col, colIdx) => {
      const firstReal = col.find((c) => c !== null);
      if (!firstReal) return;
      const m = Number(firstReal.date.slice(5, 7)) - 1;
      if (m !== lastMonth) {
        labels.push({ col: colIdx, label: THAI_MONTHS_SHORT[m] });
        lastMonth = m;
      }
    });

    return { weeks: cols, monthLabels: labels };
  }, [cells]);

  return (
    <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 shadow-sm space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-sm font-semibold text-slate-900">Activity Heatmap</h2>
          <p className="text-xs text-slate-500">ความหนาแน่นของการทำงานรายวัน (คลิกที่ช่องเพื่อดูรายละเอียดวันนั้นบนปฏิทิน)</p>
        </div>

        <div className="flex items-center gap-1.5 text-[11px] text-slate-500">
          <span>น้อย</span>
          {[0, 1, 2, 3, 4].map((lvl) => (
            <span
              key={lvl}
              className={`w-3 h-3 rounded-sm border ${LEVEL_COLORS[lvl]}`}
            />
          ))}
          <span>มาก</span>
        </div>
      </div>

      <div className="overflow-x-auto pb-1">
        <div className="inline-block min-w-max">
          <div className="relative h-4 mb-1 ml-7">
            {monthLabels.map((m) => (
              <span
                key={`${m.col}-${m.label}`}
                style={{ left: `${m.col * 16}px` }}
                className="absolute text-[10px] text-slate-400 font-medium whitespace-nowrap"
              >
                {m.label}
              </span>
            ))}
          </div>

          <div className="flex gap-1">
            <div className="flex flex-col justify-between text-[10px] text-slate-400 pr-1.5 py-0.5 w-6 shrink-0">
              <span>อา</span>
              <span>จ</span>
              <span>อ</span>
              <span>พ</span>
              <span>พฤ</span>
              <span>ศ</span>
              <span>ส</span>
            </div>

            <div className="flex gap-1">
              {weeks.map((week, wIdx) => (
                <div key={wIdx} className="flex flex-col gap-1">
                  {week.map((cell, dIdx) => {
                    if (!cell) {
                      return <div key={`empty-${wIdx}-${dIdx}`} className="w-3 h-3" />;
                    }
                    const isSelected = selectedDate === cell.date;
                    return (
                      <button
                        key={cell.date}
                        type="button"
                        onClick={() => onSelectDate(cell.date)}
                        title={`${cell.date}: ${cell.count} รายการ (Git ${cell.git_count}, Manual ${cell.manual_count})`}
                        className={`w-3 h-3 rounded-sm border transition ${LEVEL_COLORS[cell.level]} ${
                          isSelected ? 'ring-2 ring-indigo-600 ring-offset-1' : 'hover:scale-125'
                        }`}
                      />
                    );
                  })}
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

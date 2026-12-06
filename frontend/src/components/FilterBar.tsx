import React from 'react';
import { Calendar, Filter, Pin, Search, Sparkles } from 'lucide-react';
import type { Category, Project, WorkItemFilters } from '../types';

interface FilterBarProps {
  filters: WorkItemFilters;
  projects: Project[];
  categories: Category[];
  onChange: (next: WorkItemFilters) => void;
  onQuickRange: (preset: 'this_week' | 'last_week' | 'this_month' | 'all') => void;
  onOpenSummary: () => void;
}

export const FilterBar: React.FC<FilterBarProps> = ({
  filters,
  projects,
  categories,
  onChange,
  onQuickRange,
  onOpenSummary,
}) => {
  const set = <K extends keyof WorkItemFilters>(key: K, val: WorkItemFilters[K]) => {
    onChange({ ...filters, [key]: val });
  };

  return (
    <div className="bg-white border border-slate-200 rounded-xl p-4 shadow-sm space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="inline-flex items-center gap-1 text-xs font-medium text-slate-500 mr-1">
            <Calendar className="w-3.5 h-3.5" /> ช่วงเวลา:
          </span>
          {(
            [
              ['this_week', 'สัปดาห์นี้'],
              ['last_week', 'สัปดาห์ที่แล้ว'],
              ['this_month', 'เดือนนี้'],
              ['all', 'ทั้งหมด'],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => onQuickRange(key)}
              className="px-2.5 py-1 text-xs font-medium rounded-lg border border-slate-200 text-slate-700 hover:bg-slate-100 transition"
            >
              {label}
            </button>
          ))}
        </div>

        <button
          type="button"
          onClick={onOpenSummary}
          className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-medium shadow-sm transition"
        >
          <Sparkles className="w-4 h-4" />
          สรุปช่วงเวลานี้
        </button>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-2.5">
        <div className="flex flex-col sm:flex-row sm:items-center gap-1.5 min-w-0 sm:col-span-2 lg:col-span-4">
          <input
            type="date"
            value={filters.start_date}
            onChange={(e) => set('start_date', e.target.value)}
            className="w-full min-w-0 sm:flex-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
          />
          <span className="text-slate-400 text-xs text-center shrink-0">ถึง</span>
          <input
            type="date"
            value={filters.end_date}
            onChange={(e) => set('end_date', e.target.value)}
            className="w-full min-w-0 sm:flex-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
          />
        </div>

        <select
          value={filters.project_id}
          onChange={(e) => set('project_id', e.target.value)}
          className="w-full min-w-0 lg:col-span-2 rounded-lg border border-slate-200 px-2.5 py-1.5 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
        >
          <option value="">ทุกโปรเจกต์</option>
          {projects.map((p) => (
            <option key={p.id} value={String(p.id)}>
              {p.name}
            </option>
          ))}
        </select>

        <select
          value={filters.category_id}
          onChange={(e) => set('category_id', e.target.value)}
          className="w-full min-w-0 lg:col-span-2 rounded-lg border border-slate-200 px-2.5 py-1.5 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
        >
          <option value="">ทุกหัวข้องาน</option>
          {categories.map((c) => (
            <option key={c.id} value={String(c.id)}>
              {c.name}
            </option>
          ))}
        </select>

        <select
          value={filters.source_type}
          onChange={(e) => set('source_type', e.target.value)}
          className="w-full min-w-0 lg:col-span-2 rounded-lg border border-slate-200 px-2.5 py-1.5 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
        >
          <option value="">ทุกแหล่งที่มา</option>
          <option value="git">Git Commit</option>
          <option value="manual">Non-Code / Manual</option>
        </select>

        <select
          value={filters.status}
          onChange={(e) => set('status', e.target.value)}
          className="w-full min-w-0 lg:col-span-2 rounded-lg border border-slate-200 px-2.5 py-1.5 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
        >
          <option value="">ทุกสถานะ</option>
          <option value="done">เสร็จสิ้น (Done)</option>
          <option value="in_progress">กำลังทำ (In Progress)</option>
          <option value="blocker">ติดปัญหา (Blocker)</option>
        </select>
      </div>

      <div className="flex flex-wrap items-center gap-2.5">
        <div className="relative flex-1 min-w-[200px]">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            placeholder="ค้นหาชื่องาน รายละเอียด หรือหัวข้อ..."
            value={filters.q}
            onChange={(e) => set('q', e.target.value)}
            className="w-full pl-9 pr-3 py-1.5 rounded-lg border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
          />
        </div>

        <button
          type="button"
          onClick={() => set('is_pinned', !filters.is_pinned)}
          className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-sm border transition ${
            filters.is_pinned
              ? 'bg-amber-50 border-amber-300 text-amber-800 font-medium'
              : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
          }`}
        >
          <Pin className="w-3.5 h-3.5" />
          เฉพาะปักหมุด
        </button>

        <button
          type="button"
          onClick={() =>
            onChange({
              start_date: '',
              end_date: '',
              project_id: '',
              source_type: '',
              category_id: '',
              status: '',
              is_pinned: false,
              q: '',
            })
          }
          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs text-slate-500 hover:text-slate-700 hover:bg-slate-100"
        >
          <Filter className="w-3.5 h-3.5" />
          ล้างตัวกรอง
        </button>
      </div>
    </div>
  );
};

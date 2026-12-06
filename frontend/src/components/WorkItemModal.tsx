import React, { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import type { Category, Project, WorkItem, WorkItemStatus } from '../types';

interface WorkItemModalProps {
  open: boolean;
  editingItem: WorkItem | null;
  projects: Project[];
  categories: Category[];
  onClose: () => void;
  onSave: (payload: {
    id?: number;
    project_id: number | null;
    work_date: string;
    started_date?: string | null;
    work_time?: string | null;
    category_id?: number | null;
    category_name?: string;
    title: string;
    summary: string;
    status: WorkItemStatus;
    is_pinned: boolean;
  }) => Promise<void>;
}

function todayIso() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function nowTime() {
  const d = new Date();
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

export const WorkItemModal: React.FC<WorkItemModalProps> = ({
  open,
  editingItem,
  projects,
  categories,
  onClose,
  onSave,
}) => {
  const [workDate, setWorkDate] = useState(todayIso());
  const [startedDate, setStartedDate] = useState('');
  const [workTime, setWorkTime] = useState(nowTime());
  const [projectId, setProjectId] = useState('');
  const [categoryMode, setCategoryMode] = useState<'existing' | 'new'>('existing');
  const [categoryId, setCategoryId] = useState('');
  const [newCategoryName, setNewCategoryName] = useState('');
  const [title, setTitle] = useState('');
  const [summary, setSummary] = useState('');
  const [status, setStatus] = useState<WorkItemStatus>('done');
  const [isPinned, setIsPinned] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open) return;
    setError('');
    if (editingItem) {
      setWorkDate(editingItem.work_date);
      setStartedDate(editingItem.started_date || '');
      setWorkTime(editingItem.work_time ? editingItem.work_time.slice(0, 5) : '');
      setProjectId(editingItem.project_id ? String(editingItem.project_id) : '');
      setCategoryMode('existing');
      setCategoryId(String(editingItem.category_id));
      setNewCategoryName('');
      setTitle(editingItem.title);
      setSummary(editingItem.summary || '');
      setStatus(editingItem.status);
      setIsPinned(editingItem.is_pinned);
    } else {
      setWorkDate(todayIso());
      setStartedDate('');
      setWorkTime(nowTime());
      setProjectId('');
      setCategoryMode('existing');
      setCategoryId(categories[0] ? String(categories[0].id) : '');
      setNewCategoryName('');
      setTitle('');
      setSummary('');
      setStatus('done');
      setIsPinned(false);
    }
  }, [open, editingItem, categories]);

  if (!open) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (!title.trim()) {
      setError('กรุณากรอกชื่องาน');
      return;
    }
    if (categoryMode === 'new' && !newCategoryName.trim()) {
      setError('กรุณากรอกชื่อหัวข้องานใหม่');
      return;
    }

    setSaving(true);
    try {
      await onSave({
        id: editingItem?.id,
        project_id: projectId ? Number(projectId) : null,
        work_date: workDate,
        started_date: startedDate || null,
        work_time: workTime || null,
        category_id: categoryMode === 'existing' && categoryId ? Number(categoryId) : null,
        category_name: categoryMode === 'new' ? newCategoryName.trim() : undefined,
        title: title.trim(),
        summary: summary.trim(),
        status,
        is_pinned: isPinned,
      });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'บันทึกไม่สำเร็จ');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
      <div className="bg-white rounded-2xl shadow-xl w-full max-w-lg max-h-[90dvh] flex flex-col overflow-hidden">
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200 shrink-0">
          <h2 className="text-base font-semibold text-slate-900">
            {editingItem ? 'แก้ไขรายการงาน' : 'บันทึกงาน Non-Code ใหม่'}
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-4 overflow-y-auto flex-1">
          {error && (
            <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-rose-700 text-sm">
              {error}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="min-w-0">
              <label className="block text-xs font-medium text-slate-600 mb-1">วันเริ่มทำ (ไม่บังคับ)</label>
              <input
                type="date"
                max={workDate}
                value={startedDate}
                onChange={(e) => setStartedDate(e.target.value)}
                className="w-full min-w-0 max-w-full rounded-lg border border-slate-200 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
            </div>

            <div className="min-w-0">
              <label className="block text-xs font-medium text-slate-600 mb-1">วันที่ทำงาน / เสร็จสิ้น</label>
              <input
                type="date"
                required
                value={workDate}
                onChange={(e) => setWorkDate(e.target.value)}
                className="w-full min-w-0 max-w-full rounded-lg border border-slate-200 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="min-w-0">
              <label className="block text-xs font-medium text-slate-600 mb-1">เวลา</label>
              <input
                type="time"
                value={workTime}
                onChange={(e) => setWorkTime(e.target.value)}
                className="w-full min-w-0 max-w-full rounded-lg border border-slate-200 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">โปรเจกต์ (ไม่บังคับ)</label>
              <select
                value={projectId}
                onChange={(e) => setProjectId(e.target.value)}
                className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
              >
                <option value="">งานทั่วไป (ไม่ระบุโปรเจกต์)</option>
                {projects
                  .filter((p) => p.is_active)
                  .map((p) => (
                    <option key={p.id} value={String(p.id)}>
                      {p.name}
                    </option>
                  ))}
              </select>
            </div>
          </div>

          <div>
            <div className="flex items-center justify-between mb-1">
              <label className="text-xs font-medium text-slate-600">หัวข้องาน (Category)</label>
              <button
                type="button"
                onClick={() => setCategoryMode((m) => (m === 'existing' ? 'new' : 'existing'))}
                className="text-xs text-indigo-600 hover:underline font-medium"
              >
                {categoryMode === 'existing' ? '+ พิมพ์หัวข้อใหม่' : 'เลือกจากหัวข้อเดิม'}
              </button>
            </div>
            {categoryMode === 'existing' ? (
              <select
                value={categoryId}
                onChange={(e) => setCategoryId(e.target.value)}
                className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
              >
                {categories.map((c) => (
                  <option key={c.id} value={String(c.id)}>
                    {c.name}
                  </option>
                ))}
              </select>
            ) : (
              <input
                type="text"
                placeholder="เช่น เดินสายแลน / Network (ระบบจะตรวจสอบหัวข้อซ้ำให้อัตโนมัติ)"
                value={newCategoryName}
                onChange={(e) => setNewCategoryName(e.target.value)}
                className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
            )}
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">ชื่องาน / หัวเรื่อง</label>
            <input
              type="text"
              required
              placeholder="เช่น ช่วยฝ่ายไอทีเดินสายแลนห้องประชุม"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">รายละเอียด / ผลการทำงาน</label>
            <textarea
              rows={3}
              placeholder="รายละเอียดเพิ่มเติม..."
              value={summary}
              onChange={(e) => setSummary(e.target.value)}
              className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
            />
          </div>

          <div className="flex items-center justify-between gap-3">
            <div className="flex-1">
              <label className="block text-xs font-medium text-slate-600 mb-1">สถานะ</label>
              <select
                value={status}
                onChange={(e) => setStatus(e.target.value as WorkItemStatus)}
                className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
              >
                <option value="done">เสร็จสิ้น (Done)</option>
                <option value="in_progress">กำลังดำเนินการ (In Progress)</option>
                <option value="blocker">ติดปัญหา (Blocker)</option>
              </select>
            </div>

            <label className="inline-flex items-center gap-2 text-sm text-slate-700 mt-5 cursor-pointer">
              <input
                type="checkbox"
                checked={isPinned}
                onChange={(e) => setIsPinned(e.target.checked)}
                className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
              />
              ปักหมุดงานสำคัญ
            </label>
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-lg border border-slate-200 text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              ยกเลิก
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white text-sm font-medium"
            >
              {saving ? 'กำลังบันทึก...' : 'บันทึก'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

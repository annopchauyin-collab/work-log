import React, { useCallback, useEffect, useState } from 'react';
import { FolderKanban, Merge, Plus, Tag, Trash2 } from 'lucide-react';
import { api } from '../api/client';
import type { Category, Project } from '../types';

export const ProjectsPage: React.FC = () => {
  const [projects, setProjects] = useState<Project[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  // Project form
  const [pName, setPName] = useState('');
  const [pSlug, setPSlug] = useState('');
  const [pDesc, setPDesc] = useState('');
  const [pColor, setPColor] = useState('#3B82F6');

  // Category form & merge
  const [newCatName, setNewCatName] = useState('');
  const [mergeSource, setMergeSource] = useState('');
  const [mergeTarget, setMergeTarget] = useState('');

  const load = useCallback(async () => {
    const [pRes, cRes] = await Promise.all([api.listProjects(), api.listCategories()]);
    setProjects(pRes.items);
    setCategories(cRes.items);
  }, []);

  useEffect(() => {
    load().catch((e) => setError(e.message));
  }, [load]);

  const handleCreateProject = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setNotice('');
    try {
      await api.createProject({
        name: pName.trim(),
        slug: pSlug.trim() || pName.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-'),
        description: pDesc.trim() || undefined,
        color: pColor,
      });
      setPName('');
      setPSlug('');
      setPDesc('');
      setNotice('สร้างโปรเจกต์เรียบร้อยแล้ว');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'สร้างโปรเจกต์ไม่สำเร็จ');
    }
  };

  const handleToggleActive = async (p: Project) => {
    await api.updateProject(p.id, { is_active: !p.is_active });
    await load();
  };

  const handleDeleteProject = async (p: Project) => {
    if (!window.confirm(`ต้องการลบโปรเจกต์ "${p.name}" ใช่หรือไม่?`)) return;
    const res = await api.deleteProject(p.id);
    if (res.soft_deleted && res.message) setNotice(res.message);
    await load();
  };

  const handleCreateCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setNotice('');
    try {
      const res = await api.createCategory(newCatName.trim());
      setNewCatName('');
      setNotice(
        res.created
          ? `เพิ่มหัวข้อ "${res.name}" แล้ว`
          : `หัวข้อ "${res.name}" มีอยู่แล้วในระบบ (ใช้หัวข้อเดิม)`
      );
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'เพิ่มหัวข้อไม่สำเร็จ');
    }
  };

  const handleRenameCategory = async (c: Category) => {
    const next = window.prompt(`แก้ไขชื่อหัวข้อ "${c.name}" เป็น:`, c.name);
    if (!next || next.trim() === c.name) return;
    setError('');
    try {
      await api.renameCategory(c.id, next.trim());
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'เปลี่ยนชื่อไม่สำเร็จ');
    }
  };

  const handleMerge = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!mergeSource || !mergeTarget || mergeSource === mergeTarget) return;
    setError('');
    setNotice('');
    try {
      const res = await api.mergeCategories(Number(mergeSource), Number(mergeTarget));
      setMergeSource('');
      setMergeTarget('');
      setNotice(`รวมหัวข้อสำเร็จ (ย้ายรายการงานทั้งหมด ${res.moved_items} รายการ)`);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'รวมหัวข้อไม่สำเร็จ');
    }
  };

  const handleDeleteCategory = async (c: Category) => {
    if (!window.confirm(`ต้องการลบหัวข้อ "${c.name}" ใช่หรือไม่?`)) return;
    setError('');
    try {
      await api.deleteCategory(c.id);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'ลบหัวข้อไม่สำเร็จ');
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-lg font-bold text-slate-900">จัดการโปรเจกต์ & หัวข้องาน</h1>
        <p className="text-xs text-slate-500">
          กำหนดรายชื่อโปรเจกต์สำหรับจัดกลุ่มงาน และจัดการหัวข้องาน (`categories`) ที่ใช้ร่วมกับ AI Chat
        </p>
      </div>

      {error && (
        <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-sm">{error}</div>
      )}
      {notice && (
        <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-sm">
          {notice}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
        {/* Projects Section */}
        <div className="bg-white border border-slate-200 rounded-xl shadow-sm p-5 space-y-4">
          <h2 className="text-sm font-semibold text-slate-900 flex items-center gap-1.5">
            <FolderKanban className="w-4 h-4 text-indigo-600" /> โปรเจกต์ ({projects.length})
          </h2>

          <form onSubmit={handleCreateProject} className="space-y-2.5 pb-4 border-b border-slate-200">
            <div className="grid grid-cols-2 gap-2">
              <input
                type="text"
                required
                placeholder="ชื่อโปรเจกต์ เช่น SCMS Backend"
                value={pName}
                onChange={(e) => {
                  setPName(e.target.value);
                  if (!pSlug) {
                    setPSlug(
                      e.target.value
                        .toLowerCase()
                        .replace(/[^a-z0-9]+/g, '-')
                        .replace(/^-|-$/g, '')
                    );
                  }
                }}
                className="rounded-lg border border-slate-200 px-3 py-2 text-sm"
              />
              <input
                type="text"
                required
                placeholder="slug เช่น scms-backend"
                value={pSlug}
                onChange={(e) => setPSlug(e.target.value)}
                className="rounded-lg border border-slate-200 px-3 py-2 text-sm font-mono"
              />
            </div>
            <div className="flex items-center gap-2">
              <input
                type="text"
                placeholder="คำอธิบายสั้นๆ (ไม่บังคับ)"
                value={pDesc}
                onChange={(e) => setPDesc(e.target.value)}
                className="flex-1 rounded-lg border border-slate-200 px-3 py-2 text-sm"
              />
              <input
                type="color"
                value={pColor}
                onChange={(e) => setPColor(e.target.value)}
                className="w-10 h-9 rounded-lg border border-slate-200 p-0.5 cursor-pointer"
              />
              <button
                type="submit"
                className="inline-flex items-center gap-1 px-3.5 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-medium"
              >
                <Plus className="w-4 h-4" /> เพิ่ม
              </button>
            </div>
          </form>

          <div className="space-y-2">
            {projects.length === 0 ? (
              <p className="text-xs text-slate-500 text-center py-4">ยังไม่มีโปรเจกต์</p>
            ) : (
              projects.map((p) => (
                <div
                  key={p.id}
                  className="flex items-center justify-between gap-2 p-3 rounded-lg border border-slate-200"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span
                        className="w-3 h-3 rounded-full shrink-0"
                        style={{ backgroundColor: p.color }}
                      />
                      <span className={`text-sm font-medium ${p.is_active ? 'text-slate-900' : 'text-slate-400 line-through'}`}>
                        {p.name}
                      </span>
                      <span className="text-xs font-mono text-slate-400">/{p.slug}</span>
                    </div>
                    <p className="text-[11px] text-slate-500 mt-0.5">
                      {p.work_item_count ?? 0} รายการงาน &bull; {p.repo_count ?? 0} Repos
                    </p>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => handleToggleActive(p)}
                      className={`px-2 py-1 rounded text-xs font-medium border ${
                        p.is_active
                          ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                          : 'border-slate-200 bg-slate-100 text-slate-500'
                      }`}
                    >
                      {p.is_active ? 'Active' : 'Inactive'}
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDeleteProject(p)}
                      className="p-1.5 rounded text-slate-400 hover:text-rose-600 hover:bg-rose-50"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>

        {/* Categories Section */}
        <div className="bg-white border border-slate-200 rounded-xl shadow-sm p-5 space-y-4">
          <h2 className="text-sm font-semibold text-slate-900 flex items-center gap-1.5">
            <Tag className="w-4 h-4 text-indigo-600" /> หัวข้องาน ({categories.length})
          </h2>

          <form onSubmit={handleCreateCategory} className="flex items-center gap-2">
            <input
              type="text"
              required
              placeholder="เพิ่มหัวข้องานใหม่..."
              value={newCatName}
              onChange={(e) => setNewCatName(e.target.value)}
              className="flex-1 rounded-lg border border-slate-200 px-3 py-2 text-sm"
            />
            <button
              type="submit"
              className="inline-flex items-center gap-1 px-3.5 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-medium"
            >
              <Plus className="w-4 h-4" /> เพิ่ม
            </button>
          </form>

          <form
            onSubmit={handleMerge}
            className="p-3 rounded-lg bg-slate-50 border border-slate-200 space-y-2"
          >
            <p className="text-xs font-medium text-slate-700 flex items-center gap-1">
              <Merge className="w-3.5 h-3.5 text-indigo-600" /> รวมหัวข้อที่คล้ายกัน (Merge)
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <select
                value={mergeSource}
                onChange={(e) => setMergeSource(e.target.value)}
                className="flex-1 min-w-[120px] rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs bg-white"
              >
                <option value="">ย้ายจากหัวข้อ...</option>
                {categories.map((c) => (
                  <option key={c.id} value={String(c.id)}>
                    {c.name} ({c.usage_count ?? 0})
                  </option>
                ))}
              </select>
              <span className="text-xs text-slate-400">→</span>
              <select
                value={mergeTarget}
                onChange={(e) => setMergeTarget(e.target.value)}
                className="flex-1 min-w-[120px] rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs bg-white"
              >
                <option value="">ไปรวมกับหัวข้อ...</option>
                {categories.map((c) => (
                  <option key={c.id} value={String(c.id)}>
                    {c.name}
                  </option>
                ))}
              </select>
              <button
                type="submit"
                disabled={!mergeSource || !mergeTarget || mergeSource === mergeTarget}
                className="px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 disabled:opacity-40 text-white text-xs font-medium"
              >
                รวมหัวข้อ
              </button>
            </div>
          </form>

          <div className="space-y-1.5">
            {categories.map((c) => (
              <div
                key={c.id}
                className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg border border-slate-200 text-sm"
              >
                <div className="flex items-center gap-2">
                  <span className="font-medium text-slate-800">{c.name}</span>
                  {c.is_default && (
                    <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-100 text-slate-500">
                      default
                    </span>
                  )}
                  <span className="text-xs text-slate-400">({c.usage_count ?? 0} งาน)</span>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => handleRenameCategory(c)}
                    className="text-xs text-indigo-600 hover:underline"
                  >
                    เปลี่ยนชื่อ
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDeleteCategory(c)}
                    className="p-1 rounded text-slate-400 hover:text-rose-600"
                    title="ลบหัวข้อ (ต้องไม่มีรายการงานใช้งานอยู่)"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
};

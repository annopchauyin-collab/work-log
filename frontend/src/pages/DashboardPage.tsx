import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Bot, GitBranch, ListTodo, Loader2, Plus, RefreshCw } from 'lucide-react';
import { api } from '../api/client';
import type { Category, CommitRiskLevel, Project, WorkItem, WorkItemFilters, WorkItemStatus } from '../types';
import { FilterBar } from '../components/FilterBar';
import { WorkItemCard } from '../components/WorkItemCard';
import { WorkItemModal } from '../components/WorkItemModal';
import { AiSummaryModal } from '../components/AiSummaryModal';
import { CommitRiskModal } from '../components/CommitRiskModal';
import { AiChatPanel } from '../components/AiChatPanel';

function formatIso(d: Date) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function getRangePreset(preset: 'this_week' | 'last_week' | 'this_month' | 'all') {
  const now = new Date();
  if (preset === 'all') return { start_date: '', end_date: '' };
  if (preset === 'this_month') {
    const start = new Date(now.getFullYear(), now.getMonth(), 1);
    const end = new Date(now.getFullYear(), now.getMonth() + 1, 0);
    return { start_date: formatIso(start), end_date: formatIso(end) };
  }
  const day = now.getDay(); // 0=Sun
  const diffToMon = day === 0 ? -6 : 1 - day;
  const monday = new Date(now);
  monday.setDate(now.getDate() + diffToMon + (preset === 'last_week' ? -7 : 0));
  const sunday = new Date(monday);
  sunday.setDate(monday.getDate() + 6);
  return { start_date: formatIso(monday), end_date: formatIso(sunday) };
}

export const DashboardPage: React.FC = () => {
  const [projects, setProjects] = useState<Project[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [items, setItems] = useState<WorkItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [filters, setFilters] = useState<WorkItemFilters>(() => ({
    ...getRangePreset('this_week'),
    project_id: '',
    source_type: '',
    category_id: '',
    status: '',
    is_pinned: false,
    q: '',
  }));

  const [modalOpen, setModalOpen] = useState(false);
  const [editingItem, setEditingItem] = useState<WorkItem | null>(null);
  const [summaryOpen, setSummaryOpen] = useState(false);
  const [riskTargetItem, setRiskTargetItem] = useState<WorkItem | null>(null);
  const [syncingAll, setSyncingAll] = useState(false);
  const [syncNotice, setSyncNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const [mobileView, setMobileView] = useState<'timeline' | 'chat'>('timeline');
  const autoSyncTriggeredRef = useRef(false);

  const loadMeta = useCallback(async () => {
    const [pRes, cRes] = await Promise.all([api.listProjects(), api.listCategories()]);
    setProjects(pRes.items);
    setCategories(cRes.items);
  }, []);

  const loadItems = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await api.listWorkItems(filters);
      setItems(res.items);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'โหลดข้อมูลไม่สำเร็จ');
    } finally {
      setLoading(false);
    }
  }, [filters]);

  useEffect(() => {
    loadMeta().catch(() => {});
  }, [loadMeta]);

  useEffect(() => {
    loadItems();
  }, [loadItems]);

  const runSyncAll = useCallback(
    async ({ staleOnly = false }: { staleOnly?: boolean } = {}) => {
      setSyncingAll(true);
      if (!staleOnly) setSyncNotice(null);
      try {
        const res = await api.syncAllRepositories({
          stale_only: staleOnly,
          max_age_hours: 24,
        });
        if (res.targeted_count === 0) {
          if (!staleOnly) {
            setSyncNotice({
              ok: true,
              text: res.total_active === 0 ? 'ยังไม่มี Repository ที่เปิดใช้งาน' : 'ทุก Repository เป็นข้อมูลล่าสุดแล้ว',
            });
          }
          return;
        }
        await Promise.all([loadMeta(), loadItems()]);
        const prefix = staleOnly ? 'Auto-sync (>1 วัน)' : 'Sync All';
        if (res.failed_count > 0) {
          setSyncNotice({
            ok: false,
            text: `${prefix}: สำเร็จ ${res.synced_count}/${res.targeted_count} repo, ล้มเหลว ${res.failed_count} repo (ดึงเพิ่ม ${res.total_commits_fetched} commit)`,
          });
        } else {
          setSyncNotice({
            ok: true,
            text: `${prefix} สำเร็จ ${res.synced_count} repo: ดึงเพิ่ม ${res.total_commits_fetched} commit ใหม่`,
          });
        }
      } catch (err) {
        setSyncNotice({
          ok: false,
          text: err instanceof Error ? err.message : 'Sync All ไม่สำเร็จ',
        });
      } finally {
        setSyncingAll(false);
      }
    },
    [loadItems, loadMeta]
  );

  useEffect(() => {
    if (autoSyncTriggeredRef.current) return;
    autoSyncTriggeredRef.current = true;
    runSyncAll({ staleOnly: true });
  }, [runSyncAll]);

  const handleQuickRange = (preset: 'this_week' | 'last_week' | 'this_month' | 'all') => {
    setFilters((prev) => ({ ...prev, ...getRangePreset(preset) }));
  };

  const handleSaveItem = async (payload: {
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
  }) => {
    if (payload.id) {
      await api.updateWorkItem(payload.id, payload);
    } else {
      await api.createWorkItem(payload);
    }
    await Promise.all([loadMeta(), loadItems()]);
  };

  const handleTogglePin = async (item: WorkItem) => {
    await api.updateWorkItem(item.id, { is_pinned: !item.is_pinned });
    await loadItems();
  };

  const handleChangeStatus = async (item: WorkItem, status: WorkItemStatus) => {
    await api.updateWorkItem(item.id, { status });
    await loadItems();
  };

  const handleDelete = async (item: WorkItem) => {
    if (!window.confirm(`ต้องการลบรายการ "${item.title}" ใช่หรือไม่?`)) return;
    await api.deleteWorkItem(item.id);
    await Promise.all([loadMeta(), loadItems()]);
  };

  const handleUndoFromChat = async (itemId: number) => {
    await api.deleteWorkItem(itemId);
    await Promise.all([loadMeta(), loadItems()]);
  };

  return (
    <div className="space-y-4">
      <div className="lg:hidden grid grid-cols-2 gap-1.5 p-1 bg-slate-200/70 rounded-xl">
        <button
          type="button"
          onClick={() => setMobileView('timeline')}
          className={`inline-flex items-center justify-center gap-1.5 py-2 rounded-lg text-xs font-semibold transition ${
            mobileView === 'timeline'
              ? 'bg-white text-slate-900 shadow-sm'
              : 'text-slate-600'
          }`}
        >
          <ListTodo className="w-4 h-4" />
          Timeline ({items.length})
        </button>
        <button
          type="button"
          onClick={() => setMobileView('chat')}
          className={`inline-flex items-center justify-center gap-1.5 py-2 rounded-lg text-xs font-semibold transition ${
            mobileView === 'chat'
              ? 'bg-white text-indigo-600 shadow-sm'
              : 'text-slate-600'
          }`}
        >
          <Bot className="w-4 h-4" />
          AI Chat
        </button>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
      <div className={`lg:col-span-8 space-y-4 ${mobileView === 'timeline' ? 'block' : 'hidden lg:block'}`}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h1 className="text-lg font-bold text-slate-900">Worklog Timeline</h1>
            <p className="text-xs text-slate-500">
              แสดง {items.length} รายการ (รวม Git Commits และงาน Non-Code)
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={syncingAll}
              onClick={() => runSyncAll({ staleOnly: false })}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-indigo-200 bg-indigo-50 hover:bg-indigo-100 disabled:opacity-50 text-indigo-700 text-sm font-medium"
              title="Sync Git Repositories ทั้งหมด"
            >
              <GitBranch className={`w-4 h-4 ${syncingAll ? 'animate-pulse' : ''}`} />
              {syncingAll ? 'กำลัง Sync...' : 'Sync All'}
            </button>
            <button
              type="button"
              onClick={loadItems}
              className="p-2 rounded-lg border border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
              title="รีเฟรช"
            >
              <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
            </button>
            <button
              type="button"
              onClick={() => {
                setEditingItem(null);
                setModalOpen(true);
              }}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-sm font-medium shadow-sm"
            >
              <Plus className="w-4 h-4" />
              เพิ่มงาน Non-Code
            </button>
          </div>
        </div>

        {syncNotice && (
          <div
            className={`p-3 rounded-xl border text-xs flex items-center justify-between gap-2 ${
              syncNotice.ok
                ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                : 'bg-rose-50 border-rose-200 text-rose-700'
            }`}
          >
            <span>{syncNotice.text}</span>
            <button
              type="button"
              onClick={() => setSyncNotice(null)}
              className="text-slate-400 hover:text-slate-600 px-1"
            >
              ✕
            </button>
          </div>
        )}

        <FilterBar
          filters={filters}
          projects={projects}
          categories={categories}
          onChange={setFilters}
          onQuickRange={handleQuickRange}
          onOpenSummary={() => setSummaryOpen(true)}
        />

        {error && (
          <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-sm">
            {error}
          </div>
        )}

        {loading ? (
          <div className="py-12 flex items-center justify-center text-slate-500 gap-2 text-sm">
            <Loader2 className="w-4 h-4 animate-spin" /> กำลังโหลดรายการงาน...
          </div>
        ) : items.length === 0 ? (
          <div className="bg-white border border-dashed border-slate-300 rounded-xl p-10 text-center space-y-2">
            <p className="text-sm font-medium text-slate-700">ยังไม่มีรายการงานในช่วงเวลาที่เลือก</p>
            <p className="text-xs text-slate-500">
              ลองพิมพ์บันทึกงานในช่อง AI Chat ด้านขวา, กดปุ่ม &quot;เพิ่มงาน Non-Code&quot; หรือไป Sync Git Repository
            </p>
          </div>
        ) : (
          <div className="space-y-3">
            {items.map((item) => (
              <WorkItemCard
                key={item.id}
                item={item}
                onTogglePin={handleTogglePin}
                onChangeStatus={handleChangeStatus}
                onEdit={(it) => {
                  setEditingItem(it);
                  setModalOpen(true);
                }}
                onDelete={handleDelete}
                onAnalyzeRisk={(it) => setRiskTargetItem(it)}
              />
            ))}
          </div>
        )}
      </div>

      <div className={`lg:col-span-4 lg:sticky lg:top-[4.75rem] ${mobileView === 'chat' ? 'block' : 'hidden lg:block'}`}>
        <AiChatPanel
          isActiveMobile={mobileView === 'chat'}
          onCloseMobile={() => setMobileView('timeline')}
          onWorkLogged={() => {
            loadMeta().catch(() => {});
            loadItems().catch(() => {});
          }}
          onEditItem={(it) => {
            setEditingItem(it);
            setModalOpen(true);
          }}
          onUndoDeleteItem={handleUndoFromChat}
        />
      </div>
      </div>

      <WorkItemModal
        open={modalOpen}
        editingItem={editingItem}
        projects={projects}
        categories={categories}
        onClose={() => setModalOpen(false)}
        onSave={handleSaveItem}
      />

      <AiSummaryModal
        open={summaryOpen}
        filters={filters}
        onClose={() => setSummaryOpen(false)}
      />

      <CommitRiskModal
        open={Boolean(riskTargetItem)}
        item={riskTargetItem}
        onClose={() => setRiskTargetItem(null)}
        onReviewed={(workItemId: number, riskLevel: CommitRiskLevel) => {
          setItems((prev) =>
            prev.map((it) => (it.id === workItemId ? { ...it, risk_level: riskLevel } : it))
          );
        }}
      />
    </div>
  );
};

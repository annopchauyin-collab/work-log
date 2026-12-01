import React, { useEffect, useState } from 'react';
import {
  Bell,
  BellOff,
  BellRing,
  Check,
  CheckCheck,
  CheckSquare,
  ChevronDown,
  ChevronUp,
  Copy,
  Loader2,
  Trash2,
  X,
} from 'lucide-react';
import { api } from '../api/client';
import type { AppNotification } from '../types';
import { isDesktopBrowser, requestAndRegisterFcmToken } from '../lib/firebase';

interface NotificationDrawerProps {
  open: boolean;
  notifications: AppNotification[];
  unreadCount: number;
  initialExpandedId?: number | null;
  onClose: () => void;
  onRefresh: () => Promise<void>;
}

function formatDateTime(iso: string) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('th-TH', {
    day: '2-digit',
    month: 'short',
    year: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export const NotificationDrawer: React.FC<NotificationDrawerProps> = ({
  open,
  notifications,
  unreadCount,
  initialExpandedId = null,
  onClose,
  onRefresh,
}) => {
  const [expandedIds, setExpandedIds] = useState<Set<number>>(new Set());
  const [copiedId, setCopiedId] = useState<number | null>(null);
  const [selectMode, setSelectMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<number>>(new Set());
  const [deleting, setDeleting] = useState(false);
  const [pushLoading, setPushLoading] = useState(false);
  const [pushNotice, setPushNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const [permissionState, setPermissionState] = useState<NotificationPermission | 'unsupported'>(() =>
    typeof window !== 'undefined' && 'Notification' in window ? Notification.permission : 'unsupported'
  );

  useEffect(() => {
    if (initialExpandedId) {
      setExpandedIds((prev) => new Set(prev).add(initialExpandedId));
    }
  }, [initialExpandedId]);

  useEffect(() => {
    if (open && typeof window !== 'undefined' && 'Notification' in window) {
      setPermissionState(Notification.permission);
    }
    if (!open) {
      setSelectMode(false);
      setSelectedIds(new Set());
    }
  }, [open]);

  if (!open) return null;

  const toggleSelect = (id: number) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const allSelected = notifications.length > 0 && selectedIds.size === notifications.length;

  const toggleSelectAll = () => {
    if (allSelected) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(notifications.map((n) => n.id)));
    }
  };

  const handleDeleteOne = async (item: AppNotification) => {
    if (!window.confirm(`ต้องการลบการแจ้งเตือน "${item.title}" ใช่หรือไม่?`)) return;
    setDeleting(true);
    try {
      await api.deleteNotification(item.id);
      setSelectedIds((prev) => {
        const next = new Set(prev);
        next.delete(item.id);
        return next;
      });
      await onRefresh();
    } finally {
      setDeleting(false);
    }
  };

  const handleDeleteSelected = async () => {
    const ids = Array.from(selectedIds);
    if (ids.length === 0) return;
    if (!window.confirm(`ต้องการลบการแจ้งเตือนที่เลือก ${ids.length} รายการใช่หรือไม่?`)) return;
    setDeleting(true);
    try {
      await api.deleteNotifications(ids);
      setSelectedIds(new Set());
      setSelectMode(false);
      await onRefresh();
    } finally {
      setDeleting(false);
    }
  };

  const handleClearAll = async () => {
    if (notifications.length === 0) return;
    if (!window.confirm(`ต้องการล้างการแจ้งเตือนทั้งหมด (${notifications.length} รายการ) ใช่หรือไม่?`)) {
      return;
    }
    setDeleting(true);
    try {
      await api.clearAllNotifications();
      setSelectedIds(new Set());
      setSelectMode(false);
      await onRefresh();
    } finally {
      setDeleting(false);
    }
  };

  const toggleExpand = async (item: AppNotification) => {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(item.id)) next.delete(item.id);
      else next.add(item.id);
      return next;
    });
    if (!item.is_read) {
      await api.markNotificationRead(item.id).catch(() => {});
      await onRefresh();
    }
  };

  const handleCopy = async (item: AppNotification) => {
    await navigator.clipboard.writeText(item.full_content);
    setCopiedId(item.id);
    setTimeout(() => setCopiedId((cur) => (cur === item.id ? null : cur)), 1800);
    if (!item.is_read) {
      await api.markNotificationRead(item.id).catch(() => {});
      await onRefresh();
    }
  };

  const handleEnablePush = async () => {
    setPushLoading(true);
    setPushNotice(null);
    try {
      const res = await requestAndRegisterFcmToken();
      setPushNotice({ ok: res.ok, text: res.message });
      if ('Notification' in window) {
        setPermissionState(Notification.permission);
      }
    } catch (err) {
      setPushNotice({
        ok: false,
        text: err instanceof Error ? err.message : 'ไม่สามารถเปิดการแจ้งเตือนได้',
      });
    } finally {
      setPushLoading(false);
    }
  };

  const handleMarkAllRead = async () => {
    await api.markAllNotificationsRead().catch(() => {});
    await onRefresh();
  };

  const isGranted = permissionState === 'granted';
  const showDesktopPrompt = isDesktopBrowser() && !isGranted;

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/50 flex justify-end">
      <div className="bg-white w-full sm:max-w-lg h-full flex flex-col shadow-2xl pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)]">
        <div className="px-4 py-3.5 border-b border-slate-200 flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2">
            <Bell className="w-5 h-5 text-indigo-600" />
            <div>
              <h2 className="text-base font-semibold text-slate-900">
                การแจ้งเตือน {unreadCount > 0 ? `(${unreadCount})` : ''}
              </h2>
              <p className="text-[11px] text-slate-500">สรุปงานประจำสัปดาห์และประกาศจากระบบ</p>
            </div>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={pushLoading}
              onClick={handleEnablePush}
              title={
                isGranted
                  ? 'เปิดรับแจ้งเตือนแล้ว (คลิกเพื่ออัปเดตสิทธิ์อุปกรณ์นี้)'
                  : 'ยังไม่ได้เปิดแจ้งเตือน (คลิกเพื่อขออนุญาตอุปกรณ์นี้)'
              }
              className={`p-1.5 rounded-lg border transition ${
                isGranted
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-600 hover:bg-emerald-100'
                  : 'bg-rose-50 border-rose-200 text-rose-600 hover:bg-rose-100'
              }`}
            >
              {pushLoading ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : isGranted ? (
                <BellRing className="w-4 h-4" />
              ) : (
                <BellOff className="w-4 h-4" />
              )}
            </button>

            {notifications.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  setSelectMode((v) => !v);
                  setSelectedIds(new Set());
                }}
                className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border text-xs font-medium transition ${
                  selectMode
                    ? 'bg-indigo-50 border-indigo-200 text-indigo-700'
                    : 'border-slate-200 text-slate-600 hover:bg-slate-50'
                }`}
              >
                <CheckSquare className="w-3.5 h-3.5" />
                {selectMode ? 'เสร็จสิ้น' : 'เลือก'}
              </button>
            )}

            {unreadCount > 0 && !selectMode && (
              <button
                type="button"
                onClick={handleMarkAllRead}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 text-xs font-medium text-slate-600 hover:bg-slate-50"
              >
                <CheckCheck className="w-3.5 h-3.5" />
                อ่านทั้งหมด
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {selectMode && notifications.length > 0 && (
          <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 flex items-center justify-between gap-2 shrink-0">
            <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={allSelected}
                onChange={toggleSelectAll}
                className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
              />
              <span>
                เลือกทั้งหมด ({selectedIds.size}/{notifications.length})
              </span>
            </label>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={deleting || selectedIds.size === 0}
                onClick={handleDeleteSelected}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-rose-600 hover:bg-rose-700 disabled:opacity-40 text-white text-xs font-medium transition"
              >
                <Trash2 className="w-3.5 h-3.5" />
                ลบที่เลือก ({selectedIds.size})
              </button>
              <button
                type="button"
                disabled={deleting}
                onClick={handleClearAll}
                className="px-2 py-1 rounded-lg border border-rose-200 text-rose-600 hover:bg-rose-50 disabled:opacity-40 text-xs font-medium transition"
              >
                ล้างทั้งหมด
              </button>
            </div>
          </div>
        )}

        {showDesktopPrompt && (
          <div className="mx-4 mt-3 p-3 rounded-lg bg-indigo-50 border border-indigo-200 text-xs text-indigo-900 flex items-center justify-between gap-2 shrink-0">
            <span>
              {permissionState === 'denied'
                ? 'การแจ้งเตือนบนคอมถูกปิดกั้น กรุณาอนุญาตการแจ้งเตือนที่ไอคอนข้างแถบ URL ของเบราว์เซอร์'
                : permissionState === 'unsupported'
                  ? 'เบราว์เซอร์นี้ไม่รองรับการแจ้งเตือน (บนคอมต้องเปิดผ่าน HTTPS หรือ localhost)'
                  : 'ยังไม่ได้เปิดรับแจ้งเตือนบนคอมพิวเตอร์เครื่องนี้'}
            </span>
            {permissionState === 'default' && (
              <button
                type="button"
                disabled={pushLoading}
                onClick={handleEnablePush}
                className="px-2.5 py-1 rounded-md bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white font-medium shrink-0 transition"
              >
                {pushLoading ? 'กำลังเปิด...' : 'เปิดแจ้งเตือน'}
              </button>
            )}
          </div>
        )}

        {pushNotice && (
          <div
            className={`mx-4 mt-3 p-2.5 rounded-lg text-xs border flex items-center justify-between gap-2 shrink-0 ${
              pushNotice.ok
                ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                : 'bg-amber-50 border-amber-200 text-amber-800'
            }`}
          >
            <span>{pushNotice.text}</span>
            <button
              type="button"
              onClick={() => setPushNotice(null)}
              className="text-slate-400 hover:text-slate-600 px-1"
            >
              ✕
            </button>
          </div>
        )}

        <div className="flex-1 overflow-y-auto p-4 space-y-3">
          {notifications.length === 0 ? (
            <div className="py-12 text-center text-sm text-slate-500">
              ยังไม่มีการแจ้งเตือนในระบบ
            </div>
          ) : (
            notifications.map((item) => {
              const expanded = expandedIds.has(item.id);
              const isCopied = copiedId === item.id;
              const isSelected = selectedIds.has(item.id);
              return (
                <div
                  key={item.id}
                  className={`rounded-xl border p-3.5 space-y-2 transition ${
                    isSelected
                      ? 'bg-rose-50/40 border-rose-300'
                      : item.is_read
                        ? 'bg-white border-slate-200'
                        : 'bg-indigo-50/40 border-indigo-200'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-start gap-2 min-w-0">
                      {selectMode ? (
                        <input
                          type="checkbox"
                          checked={isSelected}
                          onChange={() => toggleSelect(item.id)}
                          className="mt-1 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500 shrink-0 cursor-pointer"
                        />
                      ) : (
                        !item.is_read && (
                          <span className="w-2 h-2 rounded-full bg-indigo-600 mt-1.5 shrink-0" />
                        )
                      )}
                      <div className="min-w-0">
                        <h3 className="text-sm font-semibold text-slate-900 break-words">
                          {item.title}
                        </h3>
                        <p className="text-[11px] text-slate-400">{formatDateTime(item.created_at)}</p>
                      </div>
                    </div>

                    {!selectMode && (
                      <button
                        type="button"
                        disabled={deleting}
                        onClick={() => handleDeleteOne(item)}
                        title="ลบการแจ้งเตือนนี้"
                        className="p-1 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 disabled:opacity-40 transition shrink-0"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    )}
                  </div>

                  {expanded ? (
                    <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 text-xs sm:text-sm text-slate-800 whitespace-pre-wrap leading-relaxed break-words">
                      {item.full_content}
                    </div>
                  ) : (
                    <p className="text-xs sm:text-sm text-slate-600 line-clamp-3 break-words">
                      {item.body_preview}
                    </p>
                  )}

                  <div className="flex items-center justify-between gap-2 pt-1 border-t border-slate-100">
                    <button
                      type="button"
                      onClick={() => toggleExpand(item)}
                      className="inline-flex items-center gap-1 text-xs font-medium text-indigo-600 hover:text-indigo-800"
                    >
                      {expanded ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                      {expanded ? 'ย่อข้อความ' : 'ดูเพิ่มเติม'}
                    </button>

                    <button
                      type="button"
                      onClick={() => handleCopy(item)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700"
                    >
                      {isCopied ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                      {isCopied ? 'คัดลอกแล้ว' : 'คัดลอกทั้งหมด'}
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
};

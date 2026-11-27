import React, { useCallback, useEffect, useState } from 'react';
import { BarChart3, Bell, FolderKanban, GitBranch, LayoutDashboard, Loader2, LogOut, Zap } from 'lucide-react';
import { api } from './api/client';
import type { AppNotification } from './types';
import { LoginPage } from './pages/LoginPage';
import { DashboardPage } from './pages/DashboardPage';
import { RepositoriesPage } from './pages/RepositoriesPage';
import { ProjectsPage } from './pages/ProjectsPage';
import { AnalyticsPage } from './pages/AnalyticsPage';
import { AiUsagePage } from './pages/AiUsagePage';
import { NotificationDrawer } from './components/NotificationDrawer';
import { listenForegroundMessages } from './lib/firebase';

type Tab = 'dashboard' | 'analytics' | 'ai-usage' | 'repositories' | 'projects';

export function App() {
  const [authChecked, setAuthChecked] = useState(false);
  const [username, setUsername] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>('dashboard');
  const [notifOpen, setNotifOpen] = useState(false);
  const [notifications, setNotifications] = useState<AppNotification[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [initialNotifId, setInitialNotifId] = useState<number | null>(null);

  const loadNotifications = useCallback(async () => {
    try {
      const res = await api.listNotifications(30);
      setNotifications(res.items);
      setUnreadCount(res.unread_count);
    } catch {
      // Ignore background notification fetch errors
    }
  }, []);

  useEffect(() => {
    api
      .me()
      .then((res) => setUsername(res.username))
      .catch(() => setUsername(null))
      .finally(() => setAuthChecked(true));
  }, []);

  useEffect(() => {
    if (!username) return;
    loadNotifications();

    const params = new URLSearchParams(window.location.search);
    const notifParam = params.get('notification');
    if (notifParam && /^\d+$/.test(notifParam)) {
      setInitialNotifId(Number(notifParam));
      setNotifOpen(true);
    }

    let unsubscribe = () => {};
    listenForegroundMessages(() => {
      loadNotifications();
    }).then((unsub) => {
      unsubscribe = unsub;
    });

    const interval = setInterval(loadNotifications, 60000);
    return () => {
      unsubscribe();
      clearInterval(interval);
    };
  }, [username, loadNotifications]);

  const handleLogout = async () => {
    await api.logout().catch(() => {});
    setUsername(null);
  };

  if (!authChecked) {
    return (
      <div className="min-h-screen flex items-center justify-center text-slate-500 gap-2 text-sm">
        <Loader2 className="w-4 h-4 animate-spin" /> กำลังตรวจสอบสิทธิ์...
      </div>
    );
  }

  if (!username) {
    return <LoginPage onSuccess={(u) => setUsername(u)} />;
  }

  const navItems: Array<{ key: Tab; label: string; shortLabel: string; icon: React.ReactNode }> = [
    { key: 'dashboard', label: 'Dashboard', shortLabel: 'Timeline', icon: <LayoutDashboard className="w-4 h-4" /> },
    { key: 'analytics', label: 'Analytics & ปฏิทิน', shortLabel: 'ปฏิทิน', icon: <BarChart3 className="w-4 h-4" /> },
    { key: 'ai-usage', label: 'AI Usage', shortLabel: 'AI Usage', icon: <Zap className="w-4 h-4" /> },
    { key: 'repositories', label: 'Git Repos', shortLabel: 'Git', icon: <GitBranch className="w-4 h-4" /> },
    { key: 'projects', label: 'โปรเจกต์ & หัวข้อ', shortLabel: 'โปรเจกต์', icon: <FolderKanban className="w-4 h-4" /> },
  ];

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col">
      <header className="bg-white border-b border-slate-200 sticky top-0 z-30 pt-[env(safe-area-inset-top)]">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 h-14 flex items-center justify-between gap-4">
          <div className="flex items-center gap-6">
            <span className="font-bold text-slate-900 tracking-tight text-base">
              Worklog <span className="text-indigo-600">Hub</span>
            </span>

            <nav className="hidden sm:flex items-center gap-1">
              {navItems.map((n) => (
                <button
                  key={n.key}
                  type="button"
                  onClick={() => setTab(n.key)}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-sm font-medium transition ${
                    tab === n.key
                      ? 'bg-indigo-50 text-indigo-700'
                      : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                  }`}
                >
                  {n.icon}
                  <span>{n.label}</span>
                </button>
              ))}
            </nav>
          </div>

          <div className="flex items-center gap-2 sm:gap-3">
            <button
              type="button"
              onClick={() => {
                setNotifOpen(true);
                loadNotifications();
              }}
              title="การแจ้งเตือน"
              className="relative p-2 rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-100 hover:text-indigo-600 transition"
            >
              <Bell className="w-4 h-4" />
              {unreadCount > 0 && (
                <span className="absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 rounded-full bg-rose-600 text-white text-[10px] font-bold flex items-center justify-center">
                  {unreadCount > 99 ? '99+' : unreadCount}
                </span>
              )}
            </button>
            <span className="text-xs text-slate-500 hidden sm:inline">@{username}</span>
            <button
              type="button"
              onClick={handleLogout}
              className="inline-flex items-center gap-1 px-3 py-2 sm:px-2.5 sm:py-1.5 rounded-lg border border-slate-200 text-xs font-medium text-slate-600 hover:bg-slate-100"
            >
              <LogOut className="w-3.5 h-3.5" /> ออก
            </button>
          </div>
        </div>
      </header>

      <main className="max-w-7xl w-full mx-auto px-4 sm:px-6 pt-4 pb-24 sm:py-6 flex-1">
        {tab === 'dashboard' && <DashboardPage />}
        {tab === 'analytics' && <AnalyticsPage />}
        {tab === 'ai-usage' && <AiUsagePage />}
        {tab === 'repositories' && <RepositoriesPage />}
        {tab === 'projects' && <ProjectsPage />}
      </main>

      <nav className="sm:hidden fixed bottom-0 inset-x-0 z-30 bg-white/95 backdrop-blur border-t border-slate-200 pb-[env(safe-area-inset-bottom)]">
        <div className="grid grid-cols-5 h-14">
          {navItems.map((n) => (
            <button
              key={n.key}
              type="button"
              onClick={() => setTab(n.key)}
              className={`flex flex-col items-center justify-center gap-0.5 text-[10px] font-medium transition ${
                tab === n.key ? 'text-indigo-600' : 'text-slate-500'
              }`}
            >
              {n.icon}
              <span>{n.shortLabel}</span>
            </button>
          ))}
        </div>
      </nav>
      <NotificationDrawer
        open={notifOpen}
        notifications={notifications}
        unreadCount={unreadCount}
        initialExpandedId={initialNotifId}
        onClose={() => setNotifOpen(false)}
        onRefresh={loadNotifications}
      />
    </div>
  );
}

export default App;

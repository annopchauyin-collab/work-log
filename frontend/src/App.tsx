import React, { useEffect, useState } from 'react';
import { FolderKanban, GitBranch, LayoutDashboard, Loader2, LogOut } from 'lucide-react';
import { api } from './api/client';
import { LoginPage } from './pages/LoginPage';
import { DashboardPage } from './pages/DashboardPage';
import { RepositoriesPage } from './pages/RepositoriesPage';
import { ProjectsPage } from './pages/ProjectsPage';

type Tab = 'dashboard' | 'repositories' | 'projects';

export function App() {
  const [authChecked, setAuthChecked] = useState(false);
  const [username, setUsername] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>('dashboard');

  useEffect(() => {
    api
      .me()
      .then((res) => setUsername(res.username))
      .catch(() => setUsername(null))
      .finally(() => setAuthChecked(true));
  }, []);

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

  const navItems: Array<{ key: Tab; label: string; icon: React.ReactNode }> = [
    { key: 'dashboard', label: 'Dashboard', icon: <LayoutDashboard className="w-4 h-4" /> },
    { key: 'repositories', label: 'Git Repos', icon: <GitBranch className="w-4 h-4" /> },
    { key: 'projects', label: 'โปรเจกต์ & หัวข้อ', icon: <FolderKanban className="w-4 h-4" /> },
  ];

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col">
      <header className="bg-white border-b border-slate-200 sticky top-0 z-30">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 h-14 flex items-center justify-between gap-4">
          <div className="flex items-center gap-6">
            <span className="font-bold text-slate-900 tracking-tight text-base">
              Worklog <span className="text-indigo-600">Hub</span>
            </span>

            <nav className="flex items-center gap-1">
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
                  <span className="hidden sm:inline">{n.label}</span>
                </button>
              ))}
            </nav>
          </div>

          <div className="flex items-center gap-3">
            <span className="text-xs text-slate-500 hidden sm:inline">@{username}</span>
            <button
              type="button"
              onClick={handleLogout}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 text-xs font-medium text-slate-600 hover:bg-slate-100"
            >
              <LogOut className="w-3.5 h-3.5" /> ออก
            </button>
          </div>
        </div>
      </header>

      <main className="max-w-7xl w-full mx-auto px-4 sm:px-6 py-6 flex-1">
        {tab === 'dashboard' && <DashboardPage />}
        {tab === 'repositories' && <RepositoriesPage />}
        {tab === 'projects' && <ProjectsPage />}
      </main>
    </div>
  );
}

export default App;

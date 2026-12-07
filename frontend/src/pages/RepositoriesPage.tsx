import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  GitBranch,
  KeyRound,
  Loader2,
  PenLine,
  PlugZap,
  Plus,
  RefreshCw,
  ShieldCheck,
  Trash2,
  X,
  XCircle,
} from 'lucide-react';
import { api } from '../api/client';
import type { GitRepository, Project, SyncLog } from '../types';

type UiAuthMode = 'none' | 'https_token' | 'https_basic' | 'ssh_password' | 'ssh_key';

function inferUiAuthMode(repo: GitRepository): UiAuthMode {
  if (repo.auth_type === 'token') {
    return repo.auth_username ? 'https_basic' : 'https_token';
  }
  if (repo.auth_type === 'ssh') {
    return repo.has_token ? 'ssh_password' : 'ssh_key';
  }
  return 'none';
}

function mapUiAuthModeToBackend(mode: UiAuthMode): 'none' | 'token' | 'ssh' {
  if (mode === 'https_token' || mode === 'https_basic') return 'token';
  if (mode === 'ssh_password' || mode === 'ssh_key') return 'ssh';
  return 'none';
}

function getAuthBadge(repo: GitRepository): { label: string; className: string } {
  if (repo.auth_type === 'token') {
    if (repo.auth_username) {
      return {
        label: `HTTPS User (${repo.auth_username})`,
        className: 'text-sky-700 bg-sky-50 border border-sky-200',
      };
    }
    return {
      label: repo.has_token ? 'HTTPS Token' : 'HTTPS (ไม่มี Token)',
      className: 'text-amber-700 bg-amber-50 border border-amber-200',
    };
  }
  if (repo.auth_type === 'ssh') {
    if (repo.has_token) {
      return {
        label: repo.auth_username ? `SSH Password (${repo.auth_username})` : 'SSH Password',
        className: 'text-violet-700 bg-violet-50 border border-violet-200',
      };
    }
    return {
      label: repo.auth_username ? `SSH Key (${repo.auth_username})` : 'SSH Key',
      className: 'text-emerald-700 bg-emerald-50 border border-emerald-200',
    };
  }
  return {
    label: 'Public / None',
    className: 'text-slate-600 bg-slate-100 border border-slate-200',
  };
}

function hasInlineCredentialsInUrl(url: string): boolean {
  return /^https?:\/\/[^/\s:@]+:[^/\s@]+@/i.test(String(url || '').trim());
}

function extractSshUserFromUrl(url: string): string {
  const u = String(url || '').trim();
  const sshProto = u.match(/^ssh:\/\/([^/@:\s]+)@/i);
  if (sshProto) return sshProto[1];
  const scpLike = u.match(/^([^/:\s]+)@[^/:\s]+:/);
  if (scpLike) return scpLike[1];
  return '';
}

export const RepositoriesPage: React.FC = () => {
  const [projects, setProjects] = useState<Project[]>([]);
  const [repos, setRepos] = useState<GitRepository[]>([]);
  const [logs, setLogs] = useState<SyncLog[]>([]);
  const [loading, setLoading] = useState(true);

  const [editingRepoId, setEditingRepoId] = useState<number | null>(null);
  const [editingRepoHasToken, setEditingRepoHasToken] = useState(false);

  const [projectId, setProjectId] = useState('');
  const [name, setName] = useState('');
  const [repoUrl, setRepoUrl] = useState('');
  const [branch, setBranch] = useState('main');
  const [uiAuthMode, setUiAuthMode] = useState<UiAuthMode>('none');
  const [authUsername, setAuthUsername] = useState('');
  const [token, setToken] = useState('');
  const [reuseToken, setReuseToken] = useState(false);
  const [copyFromRepoId, setCopyFromRepoId] = useState('');
  const [authorEmails, setAuthorEmails] = useState('');

  const [testingPreview, setTestingPreview] = useState(false);
  const [previewResult, setPreviewResult] = useState<{ ok: boolean; message: string } | null>(null);
  const [saving, setSaving] = useState(false);
  const [syncingId, setSyncingId] = useState<number | null>(null);
  const [syncingAll, setSyncingAll] = useState(false);
  const [sinceDays, setSinceDays] = useState('14');
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [pRes, rRes] = await Promise.all([api.listProjects(), api.listRepositories()]);
      setProjects(pRes.items);
      setRepos(rRes.items);
      setLogs(rRes.sync_logs);
      if (!projectId && pRes.items[0]) {
        setProjectId(String(pRes.items[0].id));
      }
    } finally {
      setLoading(false);
    }
  }, [projectId]);

  useEffect(() => {
    load();
  }, [load]);

  const resetForm = () => {
    setEditingRepoId(null);
    setEditingRepoHasToken(false);
    setName('');
    setRepoUrl('');
    setBranch('main');
    setUiAuthMode('none');
    setAuthUsername('');
    setToken('');
    setReuseToken(false);
    setCopyFromRepoId('');
    setAuthorEmails('');
    setPreviewResult(null);
  };

  const startEditRepo = (repo: GitRepository) => {
    setEditingRepoId(repo.id);
    setEditingRepoHasToken(repo.has_token);
    setProjectId(String(repo.project_id));
    setName(repo.name);
    setRepoUrl(repo.repo_url);
    setBranch(repo.branch);
    setUiAuthMode(inferUiAuthMode(repo));
    setAuthUsername(repo.auth_username || '');
    setToken('');
    setReuseToken(false);
    setCopyFromRepoId('');
    setAuthorEmails(repo.author_emails);
    setPreviewResult(null);
    setFeedback(null);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleUrlChange = (val: string) => {
    setRepoUrl(val);
    const trimmed = val.trim();
    if (!editingRepoId && uiAuthMode === 'none') {
      if (/^ssh:\/\//i.test(trimmed) || /^[^/:\s]+@[^/:\s]+:/.test(trimmed)) {
        setUiAuthMode('ssh_password');
        const extractedUser = extractSshUserFromUrl(trimmed);
        if (extractedUser && !authUsername) {
          setAuthUsername(extractedUser);
        }
      }
    }
  };

  const backendAuthType = mapUiAuthModeToBackend(uiAuthMode);
  const needsSecretInput =
    uiAuthMode === 'https_token' || uiAuthMode === 'https_basic' || uiAuthMode === 'ssh_password';
  const needsUsernameInput =
    uiAuthMode === 'https_basic' || uiAuthMode === 'ssh_password' || uiAuthMode === 'ssh_key';
  const reusableRepos = repos.filter(
    (r) => r.has_token && r.id !== editingRepoId && r.auth_type === backendAuthType
  );
  const inlineUrlCredWarning = hasInlineCredentialsInUrl(repoUrl);

  const handleTestPreview = async () => {
    if (!repoUrl.trim()) return;
    setTestingPreview(true);
    setPreviewResult(null);
    try {
      const useCopy = needsSecretInput && reuseToken && Boolean(copyFromRepoId);
      const res = await api.testConnectionPreview({
        repository_id: editingRepoId,
        repo_url: repoUrl.trim(),
        branch: branch.trim() || 'main',
        auth_type: backendAuthType,
        auth_username: needsUsernameInput ? authUsername.trim() || null : null,
        token: needsSecretInput && !useCopy && token.trim() ? token : undefined,
        clear_token: uiAuthMode === 'ssh_key',
        copy_token_from_repo_id: useCopy ? Number(copyFromRepoId) : undefined,
      });
      setPreviewResult(res);
    } catch (err) {
      setPreviewResult({ ok: false, message: err instanceof Error ? err.message : 'Test failed' });
    } finally {
      setTestingPreview(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!projectId) {
      setFeedback({ ok: false, text: 'กรุณาสร้างโปรเจกต์ในหน้า "โปรเจกต์ & หัวข้องาน" ก่อนเพิ่ม Repo' });
      return;
    }
    if (uiAuthMode === 'https_basic' && !authUsername.trim()) {
      setFeedback({ ok: false, text: 'กรุณากรอก Username สำหรับการเชื่อมต่อ HTTPS' });
      return;
    }

    const useCopy = needsSecretInput && reuseToken && Boolean(copyFromRepoId);
    const hasExistingSecret = Boolean(editingRepoId && editingRepoHasToken);

    if (needsSecretInput && !useCopy && !token.trim() && !hasExistingSecret) {
      setFeedback({
        ok: false,
        text:
          uiAuthMode === 'https_token'
            ? 'กรุณากรอก Personal Access Token หรือเลือกใช้จาก Repo เดิม'
            : 'กรุณากรอก Password หรือเลือกใช้จาก Repo เดิม',
      });
      return;
    }

    setSaving(true);
    setFeedback(null);
    try {
      if (editingRepoId) {
        await api.updateRepository(editingRepoId, {
          project_id: Number(projectId),
          name: name.trim(),
          repo_url: repoUrl.trim(),
          branch: branch.trim() || 'main',
          auth_type: backendAuthType,
          auth_username: needsUsernameInput ? authUsername.trim() || null : null,
          token: needsSecretInput && !useCopy && token.trim() ? token : undefined,
          clear_token: uiAuthMode === 'ssh_key',
          copy_token_from_repo_id: useCopy ? Number(copyFromRepoId) : undefined,
          author_emails: authorEmails.trim(),
        });
        setFeedback({ ok: true, text: `อัปเดต Repository "${name.trim()}" เรียบร้อยแล้ว` });
      } else {
        await api.createRepository({
          project_id: Number(projectId),
          name: name.trim(),
          repo_url: repoUrl.trim(),
          branch: branch.trim() || 'main',
          auth_type: backendAuthType,
          auth_username: needsUsernameInput ? authUsername.trim() || null : null,
          token: needsSecretInput && !useCopy && token.trim() ? token : undefined,
          copy_token_from_repo_id: useCopy ? Number(copyFromRepoId) : undefined,
          author_emails: authorEmails.trim(),
        });
        setFeedback({ ok: true, text: 'เพิ่ม Git Repository เรียบร้อยแล้ว' });
      }
      resetForm();
      await load();
    } catch (err) {
      setFeedback({ ok: false, text: err instanceof Error ? err.message : 'บันทึก Repo ไม่สำเร็จ' });
    } finally {
      setSaving(false);
    }
  };

  const handleSync = async (repo: GitRepository) => {
    setSyncingId(repo.id);
    setFeedback(null);
    try {
      const days = Number(sinceDays) > 0 ? Number(sinceDays) : undefined;
      const res = await api.syncRepository(repo.id, days);
      setFeedback({
        ok: true,
        text: `Sync "${repo.name}" สำเร็จ: ดึงเพิ่ม ${res.commits_fetched} commit ใหม่ (สแกนทั้งหมด ${res.commits_scanned})`,
      });
      await load();
    } catch (err) {
      setFeedback({ ok: false, text: err instanceof Error ? err.message : 'Sync ไม่สำเร็จ' });
      await load();
    } finally {
      setSyncingId(null);
    }
  };

  const handleSyncAll = async () => {
    setSyncingAll(true);
    setFeedback(null);
    try {
      const days = Number(sinceDays) > 0 ? Number(sinceDays) : undefined;
      const res = await api.syncAllRepositories({ since_days: days });
      setFeedback({
        ok: res.failed_count === 0,
        text:
          res.failed_count > 0
            ? `Sync All: สำเร็จ ${res.synced_count}/${res.targeted_count} repo, ล้มเหลว ${res.failed_count} repo (ดึงเพิ่ม ${res.total_commits_fetched} commit)`
            : `Sync All สำเร็จ ${res.synced_count} repo: ดึงเพิ่ม ${res.total_commits_fetched} commit ใหม่`,
      });
      await load();
    } catch (err) {
      setFeedback({ ok: false, text: err instanceof Error ? err.message : 'Sync All ไม่สำเร็จ' });
      await load();
    } finally {
      setSyncingAll(false);
    }
  };

  const handleTestSaved = async (repo: GitRepository) => {
    setFeedback(null);
    try {
      const res = await api.testConnection(repo.id);
      setFeedback({ ok: res.ok, text: `[${repo.name}] ${res.message}` });
    } catch (err) {
      setFeedback({
        ok: false,
        text: `[${repo.name}] ${err instanceof Error ? err.message : 'Test failed'}`,
      });
    }
  };

  const handleDelete = async (repo: GitRepository) => {
    if (!window.confirm(`ต้องการลบ Repository "${repo.name}" และแคชบนเครื่องใช่หรือไม่?`)) return;
    await api.deleteRepository(repo.id);
    if (editingRepoId === repo.id) resetForm();
    await load();
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-lg font-bold text-slate-900">Git Repositories & Sync</h1>
          <p className="text-xs text-slate-500">
            รองรับ GitHub, เว็บ Git ส่วนตัว (HTTPS User/Pass หรือ Token) และ SSH IP ภายใน (Password หรือ SSH Key)
          </p>
        </div>

        <div className="flex items-center gap-2 text-xs w-full sm:w-auto">
          <label className="text-slate-600 shrink-0">ย้อนหลัง (วัน):</label>
          <input
            type="number"
            min={1}
            max={365}
            value={sinceDays}
            onChange={(e) => setSinceDays(e.target.value)}
            className="w-20 rounded-lg border border-slate-200 px-2.5 py-1.5 text-sm bg-white"
          />
          <button
            type="button"
            disabled={syncingAll || repos.length === 0}
            onClick={handleSyncAll}
            className="flex-1 sm:flex-none inline-flex items-center justify-center gap-1.5 px-3 py-2 sm:py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white text-xs font-medium"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${syncingAll ? 'animate-spin' : ''}`} />
            {syncingAll ? 'กำลัง Sync All...' : 'Sync All'}
          </button>
        </div>
      </div>

      {feedback && (
        <div
          className={`p-3 rounded-xl border text-sm flex items-center gap-2 ${
            feedback.ok
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : 'bg-rose-50 border-rose-200 text-rose-700'
          }`}
        >
          {feedback.ok ? (
            <CheckCircle2 className="w-4 h-4 shrink-0" />
          ) : (
            <XCircle className="w-4 h-4 shrink-0" />
          )}
          <span className="break-words">{feedback.text}</span>
        </div>
      )}

      <form
        onSubmit={handleSubmit}
        className={`bg-white border rounded-xl p-4 sm:p-5 shadow-sm space-y-4 ${
          editingRepoId ? 'border-indigo-300 ring-1 ring-indigo-100' : 'border-slate-200'
        }`}
      >
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-slate-900 flex items-center gap-1.5">
            {editingRepoId ? (
              <>
                <PenLine className="w-4 h-4 text-indigo-600" /> แก้ไข Git Repository
              </>
            ) : (
              <>
                <Plus className="w-4 h-4 text-indigo-600" /> เพิ่ม Git Repository ใหม่
              </>
            )}
          </h2>
          {editingRepoId && (
            <button
              type="button"
              onClick={resetForm}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-200 text-xs text-slate-600 hover:bg-slate-50"
            >
              <X className="w-3.5 h-3.5" /> ยกเลิกการแก้ไข
            </button>
          )}
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          <div className="min-w-0">
            <label className="block text-xs font-medium text-slate-600 mb-1">โปรเจกต์</label>
            <select
              required
              value={projectId}
              onChange={(e) => setProjectId(e.target.value)}
              className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm bg-white"
            >
              <option value="">-- เลือกโปรเจกต์ --</option>
              {projects.map((p) => (
                <option key={p.id} value={String(p.id)}>
                  {p.name}
                </option>
              ))}
            </select>
          </div>

          <div className="min-w-0">
            <label className="block text-xs font-medium text-slate-600 mb-1">ชื่อแสดงในระบบ</label>
            <input
              type="text"
              required
              placeholder="เช่น SCMS Backend API"
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"
            />
          </div>

          <div className="min-w-0">
            <label className="block text-xs font-medium text-slate-600 mb-1">Branch</label>
            <input
              type="text"
              required
              value={branch}
              onChange={(e) => setBranch(e.target.value)}
              className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <div className="min-w-0">
            <label className="block text-xs font-medium text-slate-600 mb-1">Repository URL</label>
            <input
              type="text"
              required
              placeholder={
                uiAuthMode === 'ssh_password' || uiAuthMode === 'ssh_key'
                  ? 'ssh://user@192.168.1.10/path/repo.git หรือ user@192.168.1.10:/path/repo.git'
                  : 'https://github.com/org/repo.git หรือ https://git.yourdomain.com/repo.git'
              }
              value={repoUrl}
              onChange={(e) => handleUrlChange(e.target.value)}
              className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"
            />
            {inlineUrlCredWarning && (
              <p className="mt-1 text-[11px] text-amber-700 flex items-center gap-1">
                <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                แนะนำให้ลบ user:password@ ออกจาก URL แล้วกรอกในช่อง Username / Password ด้านล่างแทนเพื่อเข้ารหัสอย่างปลอดภัย
              </p>
            )}
          </div>

          <div className="min-w-0">
            <label className="block text-xs font-medium text-slate-600 mb-1">
              Author Emails (คั่นด้วยจุลภาค)
            </label>
            <input
              type="text"
              required
              placeholder="you@company.com, personal@gmail.com"
              value={authorEmails}
              onChange={(e) => setAuthorEmails(e.target.value)}
              className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"
            />
          </div>
        </div>

        {/* Authentication Section */}
        <div className="rounded-xl bg-slate-50 border border-slate-200 p-3.5 space-y-3">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div className="min-w-0">
              <label className="block text-xs font-medium text-slate-700 mb-1">
                วิธีเข้าถึง (Authentication)
              </label>
              <select
                value={uiAuthMode}
                onChange={(e) => {
                  const next = e.target.value as UiAuthMode;
                  setUiAuthMode(next);
                  setReuseToken(false);
                  setCopyFromRepoId('');
                  setToken('');
                  if (
                    (next === 'ssh_password' || next === 'ssh_key') &&
                    !authUsername &&
                    repoUrl.trim()
                  ) {
                    const extracted = extractSshUserFromUrl(repoUrl);
                    if (extracted) setAuthUsername(extracted);
                  }
                }}
                className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm bg-white"
              >
                <option value="none">Public / ไม่ต้องล็อกอิน</option>
                <option value="https_token">HTTPS — Personal Access Token (GitHub / GitLab)</option>
                <option value="https_basic">HTTPS — Username & Password (เว็บ Git ส่วนตัว)</option>
                <option value="ssh_password">SSH — Username & Password (IP ภายใน / ไม่มี Key)</option>
                <option value="ssh_key">SSH — SSH Key (Mount ใน Container)</option>
              </select>
            </div>

            {needsUsernameInput && (
              <div className="min-w-0">
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  {uiAuthMode === 'https_basic'
                    ? 'Username (สำหรับ HTTPS)'
                    : 'SSH Username (ไม่บังคับหากใส่ใน URL แล้ว)'}
                </label>
                <input
                  type="text"
                  required={uiAuthMode === 'https_basic'}
                  placeholder={uiAuthMode === 'https_basic' ? 'เช่น annop' : 'เช่น git หรือ root'}
                  value={authUsername}
                  onChange={(e) => setAuthUsername(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm bg-white"
                />
              </div>
            )}
          </div>

          {needsSecretInput && (
            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="text-xs font-medium text-slate-700 flex items-center gap-1">
                  <ShieldCheck className="w-3.5 h-3.5 text-emerald-600" />
                  {uiAuthMode === 'https_token'
                    ? 'Personal Access Token (เข้ารหัส AES-256-GCM)'
                    : uiAuthMode === 'https_basic'
                    ? 'Password สำหรับ HTTPS (เข้ารหัส AES-256-GCM)'
                    : 'SSH Password สำหรับ IP ภายใน (เข้ารหัส AES-256-GCM)'}
                </label>
                {reusableRepos.length > 0 && (
                  <label className="inline-flex items-center gap-1.5 text-xs text-indigo-700 font-medium cursor-pointer">
                    <input
                      type="checkbox"
                      checked={reuseToken}
                      onChange={(e) => {
                        const checked = e.target.checked;
                        setReuseToken(checked);
                        if (checked && !copyFromRepoId && reusableRepos[0]) {
                          setCopyFromRepoId(String(reusableRepos[0].id));
                        }
                      }}
                      className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                    />
                    ใช้ Credential เดียวกับ Repo เดิม
                  </label>
                )}
              </div>

              {reuseToken ? (
                <select
                  value={copyFromRepoId}
                  onChange={(e) => setCopyFromRepoId(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm bg-white"
                >
                  <option value="">-- เลือก Repo ต้นทาง --</option>
                  {reusableRepos.map((r) => (
                    <option key={r.id} value={String(r.id)}>
                      {r.name} {r.auth_username ? `(${r.auth_username})` : ''} — {r.repo_url}
                    </option>
                  ))}
                </select>
              ) : (
                <input
                  type="password"
                  required={!(editingRepoId && editingRepoHasToken)}
                  placeholder={
                    editingRepoId && editingRepoHasToken
                      ? 'เว้นว่างไว้หากต้องการใช้รหัสผ่าน/Token เดิม'
                      : uiAuthMode === 'https_token'
                      ? 'ghp_... หรือ glpat-...'
                      : 'กรอกรหัสผ่าน...'
                  }
                  value={token}
                  onChange={(e) => setToken(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm bg-white"
                />
              )}
            </div>
          )}

          {uiAuthMode === 'ssh_password' && (
            <p className="text-[11px] text-slate-500">
              รองรับเชื่อมต่อ SSH ไปยัง IP ภายในด้วย Password โดยอัตโนมัติ (ใช้ SSH_ASKPASS + accept-new host key ไม่ต้องขอ SSH Key จากเซิร์ฟเวอร์กลาง)
            </p>
          )}
          {uiAuthMode === 'ssh_key' && (
            <p className="text-[11px] text-slate-500">
              ใช้ SSH Key ที่ mount ไว้ใน container (/root/.ssh) และยอมรับ host key ใหม่อัตโนมัติ
            </p>
          )}
        </div>

        {previewResult && (
          <div
            className={`p-2.5 rounded-lg text-xs border break-words ${
              previewResult.ok
                ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                : 'bg-rose-50 border-rose-200 text-rose-700'
            }`}
          >
            {previewResult.message}
          </div>
        )}

        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={testingPreview || !repoUrl.trim()}
            onClick={handleTestPreview}
            className="flex-1 sm:flex-none inline-flex items-center justify-center gap-1.5 px-3.5 py-2.5 sm:py-2 rounded-lg border border-slate-200 text-slate-700 hover:bg-slate-50 disabled:opacity-50 text-xs sm:text-sm font-medium"
          >
            {testingPreview ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <PlugZap className="w-4 h-4" />
            )}
            Test Connection
          </button>

          <button
            type="submit"
            disabled={saving}
            className="flex-1 sm:flex-none inline-flex items-center justify-center gap-1.5 px-4 py-2.5 sm:py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white text-xs sm:text-sm font-medium"
          >
            {saving && <Loader2 className="w-4 h-4 animate-spin" />}
            {editingRepoId ? 'บันทึกการแก้ไข' : 'บันทึก Repository'}
          </button>
        </div>
      </form>

      <div className="bg-white border border-slate-200 rounded-xl shadow-sm overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
          <h2 className="text-sm font-semibold text-slate-900">รายการ Repositories ({repos.length})</h2>
        </div>

        {loading ? (
          <div className="p-8 text-center text-sm text-slate-500">กำลังโหลด...</div>
        ) : repos.length === 0 ? (
          <div className="p-8 text-center text-sm text-slate-500">ยังไม่มี Repository ที่เชื่อมต่อ</div>
        ) : (
          <div className="divide-y divide-slate-200">
            {repos.map((r) => {
              const badge = getAuthBadge(r);
              return (
                <div
                  key={r.id}
                  className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                >
                  <div className="space-y-1.5 min-w-0 w-full sm:flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-semibold text-sm text-slate-900 break-words">
                        {r.name}
                      </span>
                      {r.project_name && (
                        <span
                          className="px-2 py-0.5 rounded-full text-[11px] text-white font-medium"
                          style={{ backgroundColor: r.project_color || '#3B82F6' }}
                        >
                          {r.project_name}
                        </span>
                      )}
                      <span className="inline-flex items-center gap-1 text-[11px] text-slate-600 bg-slate-100 px-2 py-0.5 rounded-full">
                        <GitBranch className="w-3 h-3" /> {r.branch}
                      </span>
                      <span
                        className={`inline-flex items-center gap-1 text-[11px] font-medium px-2 py-0.5 rounded-full ${badge.className}`}
                      >
                        <KeyRound className="w-3 h-3 shrink-0" /> {badge.label}
                      </span>
                    </div>
                    <p className="text-xs text-slate-500 break-all sm:truncate">{r.repo_url}</p>
                    <p className="text-[11px] text-slate-400 break-words">
                      Authors: {r.author_emails} &bull; Sync ล่าสุด:{' '}
                      {r.last_synced_at
                        ? new Date(r.last_synced_at).toLocaleString('th-TH')
                        : 'ยังไม่เคย Sync'}
                    </p>
                  </div>

                  <div className="flex items-center gap-2 w-full sm:w-auto pt-2.5 sm:pt-0 border-t sm:border-t-0 border-slate-100 shrink-0">
                    <button
                      type="button"
                      disabled={syncingId === r.id}
                      onClick={() => handleSync(r)}
                      className="flex-1 sm:flex-none inline-flex items-center justify-center gap-1.5 px-3 py-2 sm:py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white text-xs font-medium"
                    >
                      <RefreshCw
                        className={`w-3.5 h-3.5 ${syncingId === r.id ? 'animate-spin' : ''}`}
                      />
                      {syncingId === r.id ? 'Sync...' : 'Sync Now'}
                    </button>
                    <button
                      type="button"
                      onClick={() => handleTestSaved(r)}
                      className="px-3 py-2 sm:py-1.5 rounded-lg border border-slate-200 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50"
                    >
                      Test
                    </button>
                    <button
                      type="button"
                      onClick={() => startEditRepo(r)}
                      className="inline-flex items-center gap-1 px-3 py-2 sm:py-1.5 rounded-lg border border-slate-200 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50"
                      title="แก้ไขข้อมูลหรือการตั้งค่า Auth"
                    >
                      <PenLine className="w-3.5 h-3.5" /> แก้ไข
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDelete(r)}
                      className="p-2 sm:p-1.5 rounded-lg border border-slate-200 sm:border-transparent text-slate-400 hover:text-rose-600 hover:bg-rose-50"
                      title="ลบ Repository"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      <div className="bg-white border border-slate-200 rounded-xl shadow-sm overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200">
          <h2 className="text-sm font-semibold text-slate-900">ประวัติการ Sync ล่าสุด</h2>
        </div>
        {logs.length === 0 ? (
          <div className="p-6 text-center text-xs text-slate-500">ยังไม่มีประวัติการ Sync</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                <tr>
                  <th className="px-4 py-2.5">เวลา</th>
                  <th className="px-4 py-2.5">Repository</th>
                  <th className="px-4 py-2.5">สถานะ</th>
                  <th className="px-4 py-2.5">Commits ใหม่</th>
                  <th className="px-4 py-2.5">หมายเหตุ / Error</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {logs.map((log) => (
                  <tr key={log.id}>
                    <td className="px-4 py-2 text-slate-500 whitespace-nowrap">
                      {new Date(log.started_at).toLocaleString('th-TH')}
                    </td>
                    <td className="px-4 py-2 font-medium text-slate-800">
                      {log.repository_name || `#${log.repository_id}`}
                    </td>
                    <td className="px-4 py-2">
                      <span
                        className={`px-2 py-0.5 rounded-full text-[11px] font-medium ${
                          log.status === 'success'
                            ? 'bg-emerald-50 text-emerald-700'
                            : log.status === 'failed'
                            ? 'bg-rose-50 text-rose-700'
                            : 'bg-amber-50 text-amber-700'
                        }`}
                      >
                        {log.status}
                      </span>
                    </td>
                    <td className="px-4 py-2 text-slate-700">{log.commits_fetched}</td>
                    <td className="px-4 py-2 text-slate-500 max-w-md truncate">
                      {log.error_message || '-'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};

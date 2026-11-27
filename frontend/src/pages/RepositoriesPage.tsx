import React, { useCallback, useEffect, useState } from 'react';
import {
  CheckCircle2,
  GitBranch,
  KeyRound,
  Loader2,
  PlugZap,
  Plus,
  RefreshCw,
  Trash2,
  XCircle,
} from 'lucide-react';
import { api } from '../api/client';
import type { GitRepository, Project, SyncLog } from '../types';

export const RepositoriesPage: React.FC = () => {
  const [projects, setProjects] = useState<Project[]>([]);
  const [repos, setRepos] = useState<GitRepository[]>([]);
  const [logs, setLogs] = useState<SyncLog[]>([]);
  const [loading, setLoading] = useState(true);

  const [projectId, setProjectId] = useState('');
  const [name, setName] = useState('');
  const [repoUrl, setRepoUrl] = useState('');
  const [branch, setBranch] = useState('main');
  const [authType, setAuthType] = useState<'none' | 'token' | 'ssh'>('none');
  const [token, setToken] = useState('');
  const [reuseToken, setReuseToken] = useState(false);
  const [copyFromRepoId, setCopyFromRepoId] = useState('');
  const [authorEmails, setAuthorEmails] = useState('');

  const [editingTokenRepoId, setEditingTokenRepoId] = useState<number | null>(null);
  const [editTokenMode, setEditTokenMode] = useState<'copy' | 'new'>('copy');
  const [editCopyFromRepoId, setEditCopyFromRepoId] = useState('');
  const [editTokenValue, setEditTokenValue] = useState('');
  const [savingToken, setSavingToken] = useState(false);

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

  const handleTestPreview = async () => {
    if (!repoUrl.trim()) return;
    setTestingPreview(true);
    setPreviewResult(null);
    try {
      const useCopy = authType === 'token' && reuseToken && copyFromRepoId;
      const res = await api.testConnectionPreview({
        repo_url: repoUrl.trim(),
        branch: branch.trim() || 'main',
        auth_type: authType,
        token: authType === 'token' && !useCopy ? token : undefined,
        copy_token_from_repo_id: useCopy ? Number(copyFromRepoId) : undefined,
      });
      setPreviewResult(res);
    } catch (err) {
      setPreviewResult({ ok: false, message: err instanceof Error ? err.message : 'Test failed' });
    } finally {
      setTestingPreview(false);
    }
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!projectId) {
      setFeedback({ ok: false, text: 'กรุณาสร้างโปรเจกต์ในหน้า "โปรเจกต์ & หัวข้องาน" ก่อนเพิ่ม Repo' });
      return;
    }
    const useCopy = authType === 'token' && reuseToken && copyFromRepoId;
    if (authType === 'token' && !useCopy && !token.trim()) {
      setFeedback({ ok: false, text: 'กรุณากรอก Token หรือเลือกใช้ Token จาก Repo เดิม' });
      return;
    }
    setSaving(true);
    setFeedback(null);
    try {
      await api.createRepository({
        project_id: Number(projectId),
        name: name.trim(),
        repo_url: repoUrl.trim(),
        branch: branch.trim() || 'main',
        auth_type: authType,
        token: authType === 'token' && !useCopy ? token : undefined,
        copy_token_from_repo_id: useCopy ? Number(copyFromRepoId) : undefined,
        author_emails: authorEmails.trim(),
      });
      setName('');
      setRepoUrl('');
      setToken('');
      setReuseToken(false);
      setCopyFromRepoId('');
      setPreviewResult(null);
      setFeedback({ ok: true, text: 'เพิ่ม Git Repository เรียบร้อยแล้ว' });
      await load();
    } catch (err) {
      setFeedback({ ok: false, text: err instanceof Error ? err.message : 'เพิ่ม Repo ไม่สำเร็จ' });
    } finally {
      setSaving(false);
    }
  };

  const handleSaveRepoToken = async (repo: GitRepository) => {
    setSavingToken(true);
    setFeedback(null);
    try {
      const payload: Record<string, unknown> = { auth_type: 'token' };
      if (editTokenMode === 'copy') {
        if (!editCopyFromRepoId) {
          setFeedback({ ok: false, text: 'กรุณาเลือก Repository ต้นทางที่มี Token' });
          return;
        }
        payload.copy_token_from_repo_id = Number(editCopyFromRepoId);
      } else {
        if (!editTokenValue.trim()) {
          setFeedback({ ok: false, text: 'กรุณากรอก Token ใหม่' });
          return;
        }
        payload.token = editTokenValue.trim();
      }
      await api.updateRepository(repo.id, payload);
      setEditingTokenRepoId(null);
      setEditTokenValue('');
      setFeedback({ ok: true, text: `อัปเดต Token ของ "${repo.name}" เรียบร้อยแล้ว` });
      await load();
    } catch (err) {
      setFeedback({ ok: false, text: err instanceof Error ? err.message : 'อัปเดต Token ไม่สำเร็จ' });
    } finally {
      setSavingToken(false);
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
    const res = await api.testConnection(repo.id);
    setFeedback({ ok: res.ok, text: `[${repo.name}] ${res.message}` });
  };

  const handleDelete = async (repo: GitRepository) => {
    if (!window.confirm(`ต้องการลบ Repository "${repo.name}" และแคชบนเครื่องใช่หรือไม่?`)) return;
    await api.deleteRepository(repo.id);
    await load();
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-lg font-bold text-slate-900">Git Repositories & Sync</h1>
          <p className="text-xs text-slate-500">
            เชื่อมต่อ Git Repo ด้วย Token (เข้ารหัส AES-256-GCM) หรือ SSH และสั่ง Sync แบบ Manual
          </p>
        </div>

        <div className="flex items-center gap-2 text-xs">
          <label className="text-slate-600">ดึงย้อนหลัง (วัน):</label>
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
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white text-xs font-medium"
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
          {feedback.ok ? <CheckCircle2 className="w-4 h-4 shrink-0" /> : <XCircle className="w-4 h-4 shrink-0" />}
          {feedback.text}
        </div>
      )}

      <form
        onSubmit={handleCreate}
        className="bg-white border border-slate-200 rounded-xl p-5 shadow-sm space-y-4"
      >
        <h2 className="text-sm font-semibold text-slate-900 flex items-center gap-1.5">
          <Plus className="w-4 h-4 text-indigo-600" /> เพิ่ม Git Repository ใหม่
        </h2>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          <div>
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

          <div>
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

          <div>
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
          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">Repository URL</label>
            <input
              type="text"
              required
              placeholder="https://github.com/org/repo.git หรือ git@github.com:org/repo.git"
              value={repoUrl}
              onChange={(e) => setRepoUrl(e.target.value)}
              className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"
            />
          </div>

          <div>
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

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">Authentication</label>
            <select
              value={authType}
              onChange={(e) => setAuthType(e.target.value as 'none' | 'token' | 'ssh')}
              className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm bg-white"
            >
              <option value="none">None (Public / Local)</option>
              <option value="token">Personal Access Token (HTTPS)</option>
              <option value="ssh">SSH Key (Mount ใน Container)</option>
            </select>
          </div>

          {authType === 'token' && (
            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="block text-xs font-medium text-slate-600">
                  Personal Access Token (จะถูกเข้ารหัสก่อนบันทึก)
                </label>
                {repos.some((r) => r.has_token) && (
                  <label className="inline-flex items-center gap-1.5 text-xs text-indigo-700 font-medium cursor-pointer">
                    <input
                      type="checkbox"
                      checked={reuseToken}
                      onChange={(e) => {
                        const checked = e.target.checked;
                        setReuseToken(checked);
                        if (checked && !copyFromRepoId) {
                          const firstWithToken = repos.find((r) => r.has_token);
                          if (firstWithToken) setCopyFromRepoId(String(firstWithToken.id));
                        }
                      }}
                      className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                    />
                    ใช้ Token เดียวกับ Repo เดิม
                  </label>
                )}
              </div>
              {reuseToken ? (
                <select
                  value={copyFromRepoId}
                  onChange={(e) => setCopyFromRepoId(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm bg-white"
                >
                  <option value="">-- เลือก Repo ที่บันทึก Token ไว้แล้ว --</option>
                  {repos
                    .filter((r) => r.has_token)
                    .map((r) => (
                      <option key={r.id} value={String(r.id)}>
                        {r.name} ({r.repo_url})
                      </option>
                    ))}
                </select>
              ) : (
                <input
                  type="password"
                  required
                  placeholder="ghp_... หรือ glpat-..."
                  value={token}
                  onChange={(e) => setToken(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"
                />
              )}
            </div>
          )}
        </div>

        {previewResult && (
          <div
            className={`p-2.5 rounded-lg text-xs border ${
              previewResult.ok
                ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                : 'bg-rose-50 border-rose-200 text-rose-700'
            }`}
          >
            {previewResult.message}
          </div>
        )}

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={testingPreview || !repoUrl.trim()}
            onClick={handleTestPreview}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-200 text-slate-700 hover:bg-slate-50 disabled:opacity-50 text-sm font-medium"
          >
            {testingPreview ? <Loader2 className="w-4 h-4 animate-spin" /> : <PlugZap className="w-4 h-4" />}
            Test Connection
          </button>

          <button
            type="submit"
            disabled={saving}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white text-sm font-medium"
          >
            {saving && <Loader2 className="w-4 h-4 animate-spin" />}
            บันทึก Repository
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
            {repos.map((r) => (
              <div key={r.id} className="p-4 flex flex-wrap items-center justify-between gap-3">
                <div className="space-y-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold text-sm text-slate-900">{r.name}</span>
                    {r.project_name && (
                      <span
                        className="px-2 py-0.5 rounded-full text-xs text-white font-medium"
                        style={{ backgroundColor: r.project_color || '#3B82F6' }}
                      >
                        {r.project_name}
                      </span>
                    )}
                    <span className="inline-flex items-center gap-1 text-xs text-slate-500 bg-slate-100 px-2 py-0.5 rounded-full">
                      <GitBranch className="w-3 h-3" /> {r.branch}
                    </span>
                    {r.has_token && (
                      <span className="inline-flex items-center gap-1 text-xs text-amber-700 bg-amber-50 px-2 py-0.5 rounded-full">
                        <KeyRound className="w-3 h-3" /> Token Saved
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-slate-500 truncate">{r.repo_url}</p>
                  <p className="text-xs text-slate-400">
                    Authors: {r.author_emails} &bull; Sync ล่าสุด:{' '}
                    {r.last_synced_at ? new Date(r.last_synced_at).toLocaleString('th-TH') : 'ยังไม่เคย Sync'}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => {
                      if (editingTokenRepoId === r.id) {
                        setEditingTokenRepoId(null);
                      } else {
                        const candidates = repos.filter((other) => other.has_token && other.id !== r.id);
                        setEditTokenMode(candidates.length > 0 ? 'copy' : 'new');
                        setEditCopyFromRepoId(candidates[0] ? String(candidates[0].id) : '');
                        setEditTokenValue('');
                        setEditingTokenRepoId(r.id);
                      }
                    }}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-amber-200 bg-amber-50/70 text-xs font-medium text-amber-800 hover:bg-amber-100"
                    title="ตั้งค่าหรือคัดลอก Token จาก Repo อื่น"
                  >
                    <KeyRound className="w-3.5 h-3.5" />
                    {r.has_token ? 'เปลี่ยน Token' : 'ตั้งค่า Token'}
                  </button>
                  <button
                    type="button"
                    onClick={() => handleTestSaved(r)}
                    className="px-3 py-1.5 rounded-lg border border-slate-200 text-xs font-medium text-slate-700 hover:bg-slate-50"
                  >
                    Test
                  </button>
                  <button
                    type="button"
                    disabled={syncingId === r.id}
                    onClick={() => handleSync(r)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white text-xs font-medium"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${syncingId === r.id ? 'animate-spin' : ''}`} />
                    {syncingId === r.id ? 'กำลัง Sync...' : 'Sync Now'}
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDelete(r)}
                    className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>

                {editingTokenRepoId === r.id && (
                  <div className="w-full mt-2 p-3 rounded-xl bg-amber-50/60 border border-amber-200 flex flex-wrap items-center gap-2">
                    {repos.some((other) => other.has_token && other.id !== r.id) && (
                      <label className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-700 cursor-pointer mr-2">
                        <input
                          type="checkbox"
                          checked={editTokenMode === 'copy'}
                          onChange={(e) => setEditTokenMode(e.target.checked ? 'copy' : 'new')}
                          className="rounded border-slate-300 text-indigo-600"
                        />
                        ใช้ Token เดียวกับ Repo เดิม
                      </label>
                    )}

                    {editTokenMode === 'copy' ? (
                      <select
                        value={editCopyFromRepoId}
                        onChange={(e) => setEditCopyFromRepoId(e.target.value)}
                        className="flex-1 min-w-[200px] rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs bg-white"
                      >
                        <option value="">-- เลือก Repo ต้นทาง --</option>
                        {repos
                          .filter((other) => other.has_token && other.id !== r.id)
                          .map((other) => (
                            <option key={other.id} value={String(other.id)}>
                              {other.name} ({other.repo_url})
                            </option>
                          ))}
                      </select>
                    ) : (
                      <input
                        type="password"
                        placeholder="กรอก Token ใหม่..."
                        value={editTokenValue}
                        onChange={(e) => setEditTokenValue(e.target.value)}
                        className="flex-1 min-w-[200px] rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs bg-white"
                      />
                    )}

                    <button
                      type="button"
                      disabled={savingToken}
                      onClick={() => handleSaveRepoToken(r)}
                      className="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white text-xs font-medium"
                    >
                      {savingToken ? 'กำลังบันทึก...' : 'บันทึก Token'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setEditingTokenRepoId(null)}
                      className="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-xs text-slate-600 hover:bg-slate-50"
                    >
                      ยกเลิก
                    </button>
                  </div>
                )}
              </div>
            ))}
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
                    <td className="px-4 py-2.5 whitespace-nowrap text-slate-500">
                      {new Date(log.started_at).toLocaleString('th-TH')}
                    </td>
                    <td className="px-4 py-2.5 font-medium text-slate-800">{log.repository_name || `#${log.repository_id}`}</td>
                    <td className="px-4 py-2.5">
                      <span
                        className={`px-2 py-0.5 rounded-full font-medium ${
                          log.status === 'success'
                            ? 'bg-emerald-50 text-emerald-700'
                            : 'bg-rose-50 text-rose-700'
                        }`}
                      >
                        {log.status}
                      </span>
                    </td>
                    <td className="px-4 py-2.5 font-mono">{log.commits_fetched}</td>
                    <td className="px-4 py-2.5 text-slate-500 max-w-md truncate">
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

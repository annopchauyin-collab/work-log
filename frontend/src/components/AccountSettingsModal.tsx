import React, { useCallback, useEffect, useState } from 'react';
import {
  Check,
  Copy,
  KeyRound,
  Loader2,
  Lock,
  Plus,
  Power,
  Shield,
  Trash2,
  User,
  Users,
  Webhook,
  X,
} from 'lucide-react';
import { api } from '../api/client';
import type { UserProfile, UserWebhookKey } from '../types';

interface AccountSettingsModalProps {
  open: boolean;
  user: UserProfile;
  onClose: () => void;
  onUserUpdated: (user: UserProfile) => void;
}

type SettingsTab = 'profile' | 'webhooks' | 'users';

export const AccountSettingsModal: React.FC<AccountSettingsModalProps> = ({
  open,
  user,
  onClose,
  onUserUpdated,
}) => {
  const [tab, setTab] = useState<SettingsTab>('profile');
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);

  // Profile & BYOK Gemini Key
  const [displayName, setDisplayName] = useState(user.display_name);
  const [geminiKey, setGeminiKey] = useState('');
  const [telegramChatId, setTelegramChatId] = useState(user.telegram_chat_id || '');
  const [savingProfile, setSavingProfile] = useState(false);

  // Change Password
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [changingPass, setChangingPass] = useState(false);

  // Webhook Keys
  const [webhookKeys, setWebhookKeys] = useState<UserWebhookKey[]>([]);
  const [loadingWebhooks, setLoadingWebhooks] = useState(false);
  const [newWhName, setNewWhName] = useState('');
  const [newRawWhKey, setNewRawWhKey] = useState<{ name: string; raw_key: string } | null>(null);
  const [copiedWh, setCopiedWh] = useState(false);

  // Admin Users
  const [allUsers, setAllUsers] = useState<UserProfile[]>([]);
  const [loadingUsers, setLoadingUsers] = useState(false);
  const [newUsername, setNewUsername] = useState('');
  const [newDisplay, setNewDisplay] = useState('');
  const [newUserPass, setNewUserPass] = useState('');
  const [newUserRole, setNewUserRole] = useState<'user' | 'admin'>('user');
  const [creatingUser, setCreatingUser] = useState(false);

  const origin = typeof window !== 'undefined' ? window.location.origin : 'https://your-domain';

  const loadWebhooks = useCallback(async () => {
    setLoadingWebhooks(true);
    try {
      const res = await api.listWebhookKeys();
      setWebhookKeys(res.items);
    } finally {
      setLoadingWebhooks(false);
    }
  }, []);

  const loadUsers = useCallback(async () => {
    if (user.role !== 'admin') return;
    setLoadingUsers(true);
    try {
      const res = await api.listAdminUsers();
      setAllUsers(res.items);
    } finally {
      setLoadingUsers(false);
    }
  }, [user.role]);

  useEffect(() => {
    if (!open) return;
    setNotice(null);
    setDisplayName(user.display_name);
    setTelegramChatId(user.telegram_chat_id || '');
    setGeminiKey('');
    setNewRawWhKey(null);
    loadWebhooks().catch(() => {});
    if (user.role === 'admin') {
      loadUsers().catch(() => {});
    }
  }, [open, user, loadWebhooks, loadUsers]);

  if (!open) return null;

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingProfile(true);
    setNotice(null);
    try {
      const res = await api.updateProfile({
        display_name: displayName.trim(),
        telegram_chat_id: telegramChatId.trim() || null,
        gemini_api_key: geminiKey.trim() || undefined,
      });
      onUserUpdated(res.user);
      setGeminiKey('');
      setNotice({ ok: true, text: 'บันทึกโปรไฟล์และ Gemini API Key เรียบร้อยแล้ว' });
    } catch (err) {
      setNotice({ ok: false, text: err instanceof Error ? err.message : 'บันทึกไม่สำเร็จ' });
    } finally {
      setSavingProfile(false);
    }
  };

  const handleClearGeminiKey = async () => {
    if (!window.confirm('ต้องการลบ Gemini API Key ส่วนตัวออกจากบัญชีนี้ใช่หรือไม่?')) return;
    const res = await api.updateProfile({ clear_gemini_api_key: true });
    onUserUpdated(res.user);
    setNotice({ ok: true, text: 'ลบ Gemini API Key ออกจากบัญชีแล้ว' });
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setChangingPass(true);
    setNotice(null);
    try {
      await api.changePassword(currentPassword, newPassword);
      setCurrentPassword('');
      setNewPassword('');
      setNotice({ ok: true, text: 'เปลี่ยนรหัสผ่านเรียบร้อยแล้ว' });
    } catch (err) {
      setNotice({ ok: false, text: err instanceof Error ? err.message : 'เปลี่ยนรหัสผ่านไม่สำเร็จ' });
    } finally {
      setChangingPass(false);
    }
  };

  const handleCreateWebhookKey = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newWhName.trim()) return;
    setNotice(null);
    try {
      const created = await api.createWebhookKey(newWhName.trim());
      setNewRawWhKey({ name: created.name, raw_key: created.raw_key });
      setNewWhName('');
      await loadWebhooks();
    } catch (err) {
      setNotice({ ok: false, text: err instanceof Error ? err.message : 'สร้าง Webhook Key ไม่สำเร็จ' });
    }
  };

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreatingUser(true);
    setNotice(null);
    try {
      await api.createAdminUser({
        username: newUsername.trim(),
        display_name: newDisplay.trim() || newUsername.trim(),
        password: newUserPass,
        role: newUserRole,
      });
      setNewUsername('');
      setNewDisplay('');
      setNewUserPass('');
      setNewUserRole('user');
      setNotice({ ok: true, text: 'สร้างบัญชีผู้ใช้ใหม่เรียบร้อยแล้ว' });
      await loadUsers();
    } catch (err) {
      setNotice({ ok: false, text: err instanceof Error ? err.message : 'สร้างผู้ใช้ไม่สำเร็จ' });
    } finally {
      setCreatingUser(false);
    }
  };

  const handleResetUserPass = async (u: UserProfile) => {
    const nextPass = window.prompt(`ตั้งรหัสผ่านใหม่ให้ @${u.username} (อย่างน้อย 6 ตัวอักษร):`);
    if (!nextPass || nextPass.length < 6) return;
    await api.updateAdminUser(u.id, { password: nextPass });
    setNotice({ ok: true, text: `รีเซ็ตรหัสผ่านให้ @${u.username} เรียบร้อยแล้ว` });
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-3 sm:p-4">
      <div className="bg-white rounded-2xl shadow-xl w-full max-w-2xl max-h-[90dvh] flex flex-col overflow-hidden">
        <div className="flex items-center justify-between px-4 sm:px-5 py-3.5 border-b border-slate-200 shrink-0">
          <div>
            <h2 className="text-base font-semibold text-slate-900">ตั้งค่าบัญชี &amp; ระบบ</h2>
            <p className="text-xs text-slate-500">
              @{user.username} ({user.role === 'admin' ? 'Admin' : 'User'})
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="px-4 sm:px-5 pt-3 border-b border-slate-200 flex items-center gap-1 overflow-x-auto shrink-0">
          <button
            type="button"
            onClick={() => setTab('profile')}
            className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium border-b-2 transition whitespace-nowrap ${
              tab === 'profile'
                ? 'border-indigo-600 text-indigo-700'
                : 'border-transparent text-slate-500 hover:text-slate-800'
            }`}
          >
            <User className="w-3.5 h-3.5" /> โปรไฟล์ &amp; Gemini Key
          </button>

          <button
            type="button"
            onClick={() => setTab('webhooks')}
            className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium border-b-2 transition whitespace-nowrap ${
              tab === 'webhooks'
                ? 'border-indigo-600 text-indigo-700'
                : 'border-transparent text-slate-500 hover:text-slate-800'
            }`}
          >
            <Webhook className="w-3.5 h-3.5" /> Webhook Keys
          </button>

          {user.role === 'admin' && (
            <button
              type="button"
              onClick={() => setTab('users')}
              className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium border-b-2 transition whitespace-nowrap ${
                tab === 'users'
                  ? 'border-indigo-600 text-indigo-700'
                  : 'border-transparent text-slate-500 hover:text-slate-800'
              }`}
            >
              <Users className="w-3.5 h-3.5" /> จัดการผู้ใช้ ({allUsers.length})
            </button>
          )}
        </div>

        <div className="p-4 sm:p-5 overflow-y-auto flex-1 space-y-4">
          {notice && (
            <div
              className={`p-3 rounded-xl border text-xs ${
                notice.ok
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                  : 'bg-rose-50 border-rose-200 text-rose-700'
              }`}
            >
              {notice.text}
            </div>
          )}

          {tab === 'profile' && (
            <div className="space-y-5">
              <form onSubmit={handleSaveProfile} className="space-y-3.5">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">ชื่อแสดงผล</label>
                  <input
                    type="text"
                    required
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 px-3 py-2 text-base sm:text-sm"
                  />
                </div>

                <div className="p-3.5 rounded-xl bg-indigo-50/50 border border-indigo-200/80 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <label className="text-xs font-semibold text-indigo-950 flex items-center gap-1.5">
                      <KeyRound className="w-4 h-4 text-indigo-600" />
                      Gemini API Key ส่วนตัว (จำเป็นสำหรับ AI)
                    </label>
                    {user.has_gemini_key ? (
                      <span className="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 text-[11px] font-medium font-mono">
                        ตั้งค่าแล้ว ({user.gemini_key_prefix})
                      </span>
                    ) : (
                      <span className="px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 text-[11px] font-medium">
                        ยังไม่ได้ตั้งค่า
                      </span>
                    )}
                  </div>
                  <p className="text-[11px] text-slate-600">
                    ระบบเข้ารหัสคีย์ด้วย AES-256-GCM และใช้เฉพาะกับบัญชีของคุณเท่านั้น (ไม่มีคีย์ส่วนกลาง)
                  </p>
                  <input
                    type="password"
                    placeholder={
                      user.has_gemini_key
                        ? 'กรอกคีย์ใหม่หากต้องการเปลี่ยน (เว้นว่างเพื่อใช้คีย์เดิม)'
                        : 'วาง Gemini API Key จาก Google AI Studio (AIza...)'
                    }
                    value={geminiKey}
                    onChange={(e) => setGeminiKey(e.target.value)}
                    className="w-full rounded-lg border border-indigo-200 bg-white px-3 py-2 text-base sm:text-sm font-mono"
                  />
                  {user.has_gemini_key && (
                    <button
                      type="button"
                      onClick={handleClearGeminiKey}
                      className="text-[11px] text-rose-600 hover:underline font-medium"
                    >
                      ลบ Gemini API Key ออกจากบัญชี
                    </button>
                  )}
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Telegram Chat ID ส่วนตัว (ไม่บังคับ)
                  </label>
                  <input
                    type="text"
                    placeholder="เช่น 123456789"
                    value={telegramChatId}
                    onChange={(e) => setTelegramChatId(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 px-3 py-2 text-base sm:text-sm font-mono"
                  />
                </div>

                <div className="flex justify-end">
                  <button
                    type="submit"
                    disabled={savingProfile}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white text-sm font-medium"
                  >
                    {savingProfile && <Loader2 className="w-4 h-4 animate-spin" />}
                    บันทึกข้อมูลโปรไฟล์
                  </button>
                </div>
              </form>

              <form
                onSubmit={handleChangePassword}
                className="pt-4 border-t border-slate-200 space-y-3"
              >
                <h3 className="text-xs font-semibold text-slate-800 flex items-center gap-1.5">
                  <Lock className="w-3.5 h-3.5 text-slate-500" /> เปลี่ยนรหัสผ่าน
                </h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <input
                    type="password"
                    required
                    placeholder="รหัสผ่านปัจจุบัน"
                    value={currentPassword}
                    onChange={(e) => setCurrentPassword(e.target.value)}
                    className="rounded-lg border border-slate-200 px-3 py-2 text-base sm:text-sm"
                  />
                  <input
                    type="password"
                    required
                    minLength={6}
                    placeholder="รหัสผ่านใหม่ (อย่างน้อย 6 ตัวอักษร)"
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    className="rounded-lg border border-slate-200 px-3 py-2 text-base sm:text-sm"
                  />
                </div>
                <div className="flex justify-end">
                  <button
                    type="submit"
                    disabled={changingPass}
                    className="px-3.5 py-2 rounded-lg border border-slate-200 bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white text-xs font-medium"
                  >
                    {changingPass ? 'กำลังเปลี่ยน...' : 'เปลี่ยนรหัสผ่าน'}
                  </button>
                </div>
              </form>
            </div>
          )}

          {tab === 'webhooks' && (
            <div className="space-y-4">
              <p className="text-xs text-slate-600">
                สร้าง Webhook Key ส่วนตัวสำหรับเชื่อมต่อ Grafana Alert หรือแจ้งเตือนภายนอก — ระบบจะส่งแจ้งเตือนและ Push Notification เข้าเฉพาะบัญชี <strong>@{user.username}</strong> เท่านั้น
              </p>

              {newRawWhKey && (
                <div className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 space-y-2">
                  <p className="text-xs font-semibold text-emerald-900">
                    สร้างคีย์ &quot;{newRawWhKey.name}&quot; สำเร็จ (คัดลอกเก็บไว้ตอนนี้ ระบบแสดงครั้งเดียว)
                  </p>
                  <div className="flex items-center gap-2">
                    <code className="flex-1 px-2.5 py-1.5 rounded bg-white border border-emerald-200 text-xs font-mono break-all">
                      {newRawWhKey.raw_key}
                    </code>
                    <button
                      type="button"
                      onClick={async () => {
                        await navigator.clipboard.writeText(newRawWhKey.raw_key);
                        setCopiedWh(true);
                        setTimeout(() => setCopiedWh(false), 1800);
                      }}
                      className="px-2.5 py-1.5 rounded-lg bg-emerald-600 text-white text-xs font-medium inline-flex items-center gap-1 shrink-0"
                    >
                      {copiedWh ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                      คัดลอก
                    </button>
                  </div>
                  <div className="text-[11px] font-mono text-slate-700 bg-white p-2 rounded border border-emerald-200/70 space-y-1 overflow-x-auto">
                    <div>Grafana: POST {origin}/api/webhooks/grafana?key={newRawWhKey.raw_key}</div>
                    <div>Notify:  POST {origin}/api/webhooks/notify (Header x-webhook-key)</div>
                  </div>
                </div>
              )}

              <form onSubmit={handleCreateWebhookKey} className="flex items-center gap-2">
                <input
                  type="text"
                  required
                  placeholder="ชื่อ Webhook Key เช่น Grafana Prod, CI/CD"
                  value={newWhName}
                  onChange={(e) => setNewWhName(e.target.value)}
                  className="flex-1 rounded-lg border border-slate-200 px-3 py-2 text-base sm:text-xs"
                />
                <button
                  type="submit"
                  className="inline-flex items-center gap-1 px-3.5 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-medium shrink-0"
                >
                  <Plus className="w-3.5 h-3.5" /> สร้างคีย์
                </button>
              </form>

              {loadingWebhooks ? (
                <div className="py-6 flex justify-center text-slate-400">
                  <Loader2 className="w-5 h-5 animate-spin" />
                </div>
              ) : webhookKeys.length === 0 ? (
                <p className="text-xs text-slate-500 text-center py-6">ยังไม่มี Webhook Key ส่วนตัว</p>
              ) : (
                <div className="space-y-2">
                  {webhookKeys.map((wk) => (
                    <div
                      key={wk.id}
                      className={`p-3 rounded-xl border flex items-center justify-between gap-2 ${
                        wk.is_active ? 'bg-white border-slate-200' : 'bg-slate-50 border-slate-200 opacity-60'
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="text-sm font-medium text-slate-900">{wk.name}</span>
                          <code className="text-[10px] px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 font-mono">
                            {wk.key_prefix}
                          </code>
                        </div>
                        <p className="text-[11px] text-slate-400">
                          ใช้ล่าสุด:{' '}
                          {wk.last_used_at ? new Date(wk.last_used_at).toLocaleString('th-TH') : 'ยังไม่เคยใช้'}
                        </p>
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={async () => {
                            await api.updateWebhookKey(wk.id, { is_active: !wk.is_active });
                            await loadWebhooks();
                          }}
                          className={`p-1.5 rounded-lg border ${
                            wk.is_active
                              ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                              : 'border-slate-200 bg-white text-slate-400'
                          }`}
                        >
                          <Power className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={async () => {
                            if (!window.confirm(`ลบ Webhook Key "${wk.name}" ใช่หรือไม่?`)) return;
                            await api.deleteWebhookKey(wk.id);
                            await loadWebhooks();
                          }}
                          className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {tab === 'users' && user.role === 'admin' && (
            <div className="space-y-4">
              <form
                onSubmit={handleCreateUser}
                className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-2.5"
              >
                <h3 className="text-xs font-semibold text-slate-800 flex items-center gap-1.5">
                  <Plus className="w-3.5 h-3.5 text-indigo-600" /> เพิ่มผู้ใช้ใหม่
                </h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <input
                    type="text"
                    required
                    placeholder="username (ภาษาอังกฤษ/ตัวเลข)"
                    value={newUsername}
                    onChange={(e) => setNewUsername(e.target.value)}
                    className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-base sm:text-xs font-mono"
                  />
                  <input
                    type="text"
                    required
                    placeholder="ชื่อแสดงผล เช่น Somchai"
                    value={newDisplay}
                    onChange={(e) => setNewDisplay(e.target.value)}
                    className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-base sm:text-xs"
                  />
                  <input
                    type="password"
                    required
                    minLength={6}
                    placeholder="รหัสผ่านเริ่มต้น (อย่างน้อย 6 ตัว)"
                    value={newUserPass}
                    onChange={(e) => setNewUserPass(e.target.value)}
                    className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-base sm:text-xs"
                  />
                  <select
                    value={newUserRole}
                    onChange={(e) => setNewUserRole(e.target.value as 'user' | 'admin')}
                    className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-base sm:text-xs"
                  >
                    <option value="user">User (ผู้ใช้ทั่วไป)</option>
                    <option value="admin">Admin (ผู้ดูแลระบบ)</option>
                  </select>
                </div>
                <div className="flex justify-end">
                  <button
                    type="submit"
                    disabled={creatingUser}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white text-xs font-medium"
                  >
                    {creatingUser && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                    สร้างบัญชีผู้ใช้
                  </button>
                </div>
              </form>

              {loadingUsers ? (
                <div className="py-6 flex justify-center text-slate-400">
                  <Loader2 className="w-5 h-5 animate-spin" />
                </div>
              ) : (
                <div className="space-y-2">
                  {allUsers.map((u) => (
                    <div
                      key={u.id}
                      className={`p-3 rounded-xl border flex flex-wrap items-center justify-between gap-2 ${
                        u.is_active ? 'bg-white border-slate-200' : 'bg-slate-50 border-slate-200 opacity-60'
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-sm font-semibold text-slate-900">{u.display_name}</span>
                          <span className="text-xs font-mono text-slate-500">@{u.username}</span>
                          {u.role === 'admin' && (
                            <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-700 text-[10px] font-semibold">
                              <Shield className="w-2.5 h-2.5" /> Admin
                            </span>
                          )}
                          <span
                            className={`px-1.5 py-0.5 rounded text-[10px] font-medium ${
                              u.has_gemini_key
                                ? 'bg-emerald-50 text-emerald-700'
                                : 'bg-amber-50 text-amber-700'
                            }`}
                          >
                            {u.has_gemini_key ? 'มี Gemini Key' : 'ยังไม่ใส่ Key'}
                          </span>
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => handleResetUserPass(u)}
                          className="px-2 py-1 rounded-lg border border-slate-200 text-[11px] font-medium text-slate-600 hover:bg-slate-50"
                        >
                          รีเซ็ตรหัส
                        </button>
                        {u.id !== user.id && (
                          <>
                            <button
                              type="button"
                              onClick={async () => {
                                await api.updateAdminUser(u.id, { is_active: !u.is_active });
                                await loadUsers();
                              }}
                              className={`p-1.5 rounded-lg border ${
                                u.is_active
                                  ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                                  : 'border-slate-200 bg-white text-slate-400'
                              }`}
                              title={u.is_active ? 'ปิดใช้งานบัญชี' : 'เปิดใช้งานบัญชี'}
                            >
                              <Power className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={async () => {
                                if (!window.confirm(`ลบบัญชี @${u.username} และข้อมูลทั้งหมดของเขาทิ้งถาวรใช่หรือไม่?`)) {
                                  return;
                                }
                                await api.deleteAdminUser(u.id);
                                await loadUsers();
                              }}
                              className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50"
                              title="ลบบัญชี"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

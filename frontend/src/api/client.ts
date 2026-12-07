import type {
  AiChatHistoryItem,
  AiGatewayKey,
  AiChatResponse,
  AiSummarizeResponse,
  AiUsageSummaryResponse,
  AnalyticsOverview,
  AppNotification,
  Category,
  CommitRiskReview,
  GitRepository,
  NotificationListResponse,
  Project,
  SyncLog,
  WorkItem,
  WorkItemFilters,
  WeeklyOverviewResponse,
  WeeklyPolishedReport,
  PolishedDay,
  WorkCalendarResponse,
} from '../types';

export class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers: Record<string, string> = {
    ...(init.headers as Record<string, string> | undefined),
  };
  if (init.body && !headers['Content-Type']) {
    headers['Content-Type'] = 'application/json';
  }
  const cleanPath = path.startsWith('/') ? path.slice(1) : path;
  const res = await fetch(cleanPath, {
    ...init,
    headers,
    credentials: 'include',
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new ApiError(data.error || `Request failed (${res.status})`, res.status);
  }
  return data as T;
}

export const api = {
  // Auth
  me: () => request<{ authenticated: boolean; username: string }>('/api/auth/me'),
  login: (username: string, password: string) =>
    request<{ authenticated: boolean; username: string }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username, password }),
    }),
  logout: () => request<{ authenticated: boolean }>('/api/auth/logout', { method: 'POST' }),

  // Projects
  listProjects: () => request<{ items: Project[] }>('/api/projects'),
  createProject: (payload: { name: string; slug: string; description?: string; color?: string }) =>
    request<Project>('/api/projects', { method: 'POST', body: JSON.stringify(payload) }),
  updateProject: (id: number, payload: Partial<Project>) =>
    request<Project>(`/api/projects/${id}`, { method: 'PATCH', body: JSON.stringify(payload) }),
  deleteProject: (id: number) =>
    request<{ deleted: boolean; soft_deleted?: boolean; message?: string }>(`/api/projects/${id}`, {
      method: 'DELETE',
    }),

  // Categories
  listCategories: () => request<{ items: Category[] }>('/api/categories'),
  createCategory: (name: string) =>
    request<Category & { created: boolean }>('/api/categories', {
      method: 'POST',
      body: JSON.stringify({ name }),
    }),
  renameCategory: (id: number, name: string) =>
    request<Category>(`/api/categories/${id}`, {
      method: 'PATCH',
      body: JSON.stringify({ name }),
    }),
  mergeCategories: (source_id: number, target_id: number) =>
    request<{ merged: boolean; moved_items: number }>('/api/categories/merge', {
      method: 'POST',
      body: JSON.stringify({ source_id, target_id }),
    }),
  deleteCategory: (id: number) =>
    request<{ deleted: boolean }>(`/api/categories/${id}`, { method: 'DELETE' }),

  // Repositories
  listRepositories: () =>
    request<{ items: GitRepository[]; sync_logs: SyncLog[] }>('/api/repositories'),
  createRepository: (payload: {
    project_id: number;
    name: string;
    repo_url: string;
    branch: string;
    auth_type: 'none' | 'token' | 'ssh';
    auth_username?: string | null;
    token?: string;
    copy_token_from_repo_id?: number;
    author_emails: string;
  }) =>
    request<GitRepository>('/api/repositories', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  updateRepository: (id: number, payload: Record<string, unknown>) =>
    request<GitRepository>(`/api/repositories/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  deleteRepository: (id: number) =>
    request<{ deleted: boolean }>(`/api/repositories/${id}`, { method: 'DELETE' }),
  testConnectionPreview: (payload: {
    repository_id?: number | null;
    repo_url: string;
    branch: string;
    auth_type: 'none' | 'token' | 'ssh';
    auth_username?: string | null;
    token?: string;
    clear_token?: boolean;
    copy_token_from_repo_id?: number;
  }) =>
    request<{ ok: boolean; message: string; head_hash?: string }>('/api/repositories/test-connection', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  testConnection: (id: number) =>
    request<{ ok: boolean; message: string; head_hash?: string }>(
      `/api/repositories/${id}/test-connection`,
      { method: 'POST' }
    ),
  syncRepository: (id: number, since_days?: number) =>
    request<{ status: string; commits_fetched: number; commits_scanned: number }>(
      `/api/repositories/${id}/sync`,
      {
        method: 'POST',
        body: JSON.stringify(since_days ? { since_days } : {}),
      }
    ),
  syncAllRepositories: (options?: {
    since_days?: number;
    stale_only?: boolean;
    max_age_hours?: number;
  }) =>
    request<{
      total_active: number;
      targeted_count: number;
      synced_count: number;
      skipped_count: number;
      failed_count: number;
      total_commits_fetched: number;
      results: Array<{
        repository_id: number;
        name: string;
        status: 'success' | 'failed';
        commits_fetched?: number;
        commits_scanned?: number;
        error?: string;
      }>;
    }>('/api/repositories/sync-all', {
      method: 'POST',
      body: JSON.stringify(options || {}),
    }),

  // Work Items
  listWorkItems: (filters: Partial<WorkItemFilters>) => {
    const sp = new URLSearchParams();
    if (filters.start_date) sp.set('start_date', filters.start_date);
    if (filters.end_date) sp.set('end_date', filters.end_date);
    if (filters.project_id) sp.set('project_id', filters.project_id);
    if (filters.source_type) sp.set('source_type', filters.source_type);
    if (filters.category_id) sp.set('category_id', filters.category_id);
    if (filters.status) sp.set('status', filters.status);
    if (filters.is_pinned) sp.set('is_pinned', 'true');
    if (filters.q) sp.set('q', filters.q);
    const qs = sp.toString();
    return request<{ items: WorkItem[]; count: number }>(`/api/work-items${qs ? `?${qs}` : ''}`);
  },
  createWorkItem: (payload: {
    project_id?: number | null;
    work_date: string;
    started_date?: string | null;
    work_time?: string | null;
    category_id?: number | null;
    category_name?: string;
    title: string;
    summary?: string | null;
    status?: 'done' | 'in_progress' | 'blocker';
    is_pinned?: boolean;
  }) =>
    request<{ item: WorkItem; category_created: boolean }>('/api/work-items', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  updateWorkItem: (id: number, payload: Record<string, unknown>) =>
    request<WorkItem>(`/api/work-items/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  deleteWorkItem: (id: number) =>
    request<{ deleted: boolean }>(`/api/work-items/${id}`, { method: 'DELETE' }),
  getCommitRiskReview: (id: number) =>
    request<CommitRiskReview>(`/api/work-items/${id}/risk-review`),
  analyzeCommitRisk: (id: number, force = false) =>
    request<CommitRiskReview>(`/api/work-items/${id}/analyze-risk`, {
      method: 'POST',
      body: JSON.stringify({ force }),
    }),
  updateCommitRiskChecklist: (id: number, checked_checklist: number[]) =>
    request<CommitRiskReview>(`/api/work-items/${id}/risk-review/checklist`, {
      method: 'PATCH',
      body: JSON.stringify({ checked_checklist }),
    }),
  sendCommitRiskToTelegram: (id: number) =>
    request<{ sent: boolean; chunks: number }>(`/api/work-items/${id}/risk-review/telegram`, {
      method: 'POST',
    }),

  // AI
  summarize: (payload: {
    start_date?: string;
    end_date?: string;
    project_id?: number | null;
    source_type?: 'git' | 'manual';
    category_id?: number | null;
    status?: 'done' | 'in_progress' | 'blocker';
    is_pinned?: boolean;
    q?: string;
    tone: 'executive' | 'technical' | 'line';
  }) =>
    request<AiSummarizeResponse>('/api/ai/summarize', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  chat: (message: string) =>
    request<AiChatResponse>('/api/ai/chat', {
      method: 'POST',
      body: JSON.stringify({ message }),
    }),
  getChatHistory: (limit = 100) =>
    request<{ items: AiChatHistoryItem[] }>(`/api/ai/chat/history?limit=${limit}`),
  clearChatHistory: () =>
    request<{ cleared: boolean }>('/api/ai/chat/history', {
      method: 'DELETE',
    }),
  getAiUsage: (params: { days?: number; feature?: string; model?: string; limit?: number } = {}) => {
    const sp = new URLSearchParams();
    if (params.days !== undefined) sp.set('days', String(params.days));
    if (params.feature) sp.set('feature', params.feature);
    if (params.model) sp.set('model', params.model);
    if (params.limit) sp.set('limit', String(params.limit));
    const qs = sp.toString();
    return request<AiUsageSummaryResponse>(`/api/ai/usage${qs ? `?${qs}` : ''}`);
  },
  clearAiUsage: () =>
    request<{ cleared: boolean }>('/api/ai/usage', {
      method: 'DELETE',
    }),
  listGatewayKeys: () =>
    request<{ items: AiGatewayKey[] }>('/api/ai-gateway/keys'),
  createGatewayKey: (payload: {
    name: string;
    description?: string | null;
    monthly_budget_usd?: number | null;
  }) =>
    request<AiGatewayKey & { raw_key: string }>('/api/ai-gateway/keys', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  updateGatewayKey: (
    id: number,
    payload: {
      name?: string;
      description?: string | null;
      is_active?: boolean;
      monthly_budget_usd?: number | null;
    }
  ) =>
    request<AiGatewayKey>(`/api/ai-gateway/keys/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  deleteGatewayKey: (id: number) =>
    request<{ deleted: boolean }>(`/api/ai-gateway/keys/${id}`, {
      method: 'DELETE',
    }),

  // Analytics & Hybrid Work Calendar
  getAnalyticsOverview: (params: {
    start_date?: string;
    end_date?: string;
    project_id?: number;
    heatmap_days?: number;
  } = {}) => {
    const sp = new URLSearchParams();
    if (params.start_date) sp.set('start_date', params.start_date);
    if (params.end_date) sp.set('end_date', params.end_date);
    if (params.project_id) sp.set('project_id', String(params.project_id));
    if (params.heatmap_days) sp.set('heatmap_days', String(params.heatmap_days));
    const qs = sp.toString();
    return request<AnalyticsOverview>(`/api/analytics/overview${qs ? `?${qs}` : ''}`);
  },
  getWorkCalendar: (params: {
    month?: string;
    project_id?: number;
    auto_span?: boolean;
    max_span_days?: number;
  } = {}) => {
    const sp = new URLSearchParams();
    if (params.month) sp.set('month', params.month);
    if (params.project_id) sp.set('project_id', String(params.project_id));
    if (params.auto_span !== undefined) sp.set('auto_span', String(params.auto_span));
    if (params.max_span_days) sp.set('max_span_days', String(params.max_span_days));
    const qs = sp.toString();
    return request<WorkCalendarResponse>(`/api/analytics/calendar${qs ? `?${qs}` : ''}`);
  },
  getWeeklyOverview: (params: {
    week_start?: string;
    include_sunday?: boolean;
    project_id?: number;
    auto_span?: boolean;
    max_span_days?: number;
  } = {}) => {
    const sp = new URLSearchParams();
    if (params.week_start) sp.set('week_start', params.week_start);
    if (params.include_sunday !== undefined) sp.set('include_sunday', String(params.include_sunday));
    if (params.project_id) sp.set('project_id', String(params.project_id));
    if (params.auto_span !== undefined) sp.set('auto_span', String(params.auto_span));
    if (params.max_span_days) sp.set('max_span_days', String(params.max_span_days));
    const qs = sp.toString();
    return request<WeeklyOverviewResponse>(`/api/analytics/weekly${qs ? `?${qs}` : ''}`);
  },
  polishWeeklyOverview: (payload: {
    week_start: string;
    include_sunday: boolean;
    project_id?: number | null;
    hidden_ids: number[];
    force?: boolean;
  }) =>
    request<{ report: WeeklyPolishedReport; cached: boolean }>('/api/analytics/weekly/polish', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  updateWeeklyPolishedReport: (payload: {
    week_start: string;
    include_sunday: boolean;
    project_id?: number | null;
    headline: string;
    days: PolishedDay[];
    overall_note: string;
  }) =>
    request<{ report: WeeklyPolishedReport }>('/api/analytics/weekly/polish', {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  deleteWeeklyPolishedReport: (params: {
    week_start: string;
    include_sunday: boolean;
    project_id?: number | null;
  }) => {
    const sp = new URLSearchParams();
    sp.set('week_start', params.week_start);
    sp.set('include_sunday', String(params.include_sunday));
    if (params.project_id) sp.set('project_id', String(params.project_id));
    return request<{ deleted: boolean }>(`/api/analytics/weekly/polish?${sp.toString()}`, {
      method: 'DELETE',
    });
  },

  // Notifications & FCM
  listNotifications: (limit = 30) =>
    request<NotificationListResponse>(`/api/notifications?limit=${limit}`),
  markNotificationRead: (id: number) =>
    request<{ ok: boolean }>(`/api/notifications/${id}/read`, { method: 'POST' }),
  markAllNotificationsRead: () =>
    request<{ ok: boolean; updated: number }>('/api/notifications/read-all', { method: 'POST' }),
  deleteNotification: (id: number) =>
    request<{ ok: boolean }>(`/api/notifications/${id}`, { method: 'DELETE' }),
  deleteNotifications: (ids: number[]) =>
    request<{ ok: boolean; deleted: number }>('/api/notifications/delete-batch', {
      method: 'POST',
      body: JSON.stringify({ ids }),
    }),
  clearAllNotifications: () =>
    request<{ ok: boolean; deleted: number }>('/api/notifications', { method: 'DELETE' }),
  registerFcmToken: (token: string, device_label?: string) =>
    request<{ ok: boolean }>('/api/notifications/fcm-token', {
      method: 'POST',
      body: JSON.stringify({ token, device_label }),
    }),
  sendTestNotification: () =>
    request<{
      notification: AppNotification;
      push: { sent_count: number; failed_count: number; skipped?: boolean; error?: string | null };
    }>('/api/notifications/test', { method: 'POST' }),
};

export interface Project {
  id: number;
  name: string;
  slug: string;
  description: string | null;
  color: string;
  is_active: boolean;
  work_item_count?: number;
  repo_count?: number;
  created_at: string;
}

export interface Category {
  id: number;
  name: string;
  is_default: boolean;
  usage_count?: number;
  created_at: string;
}

export interface GitRepository {
  id: number;
  project_id: number;
  project_name?: string;
  project_slug?: string;
  project_color?: string;
  name: string;
  repo_url: string;
  branch: string;
  auth_type: 'none' | 'token' | 'ssh';
  auth_username?: string | null;
  has_token: boolean;
  author_emails: string;
  local_cache_path: string | null;
  last_synced_hash: string | null;
  last_synced_at: string | null;
  is_active: boolean;
  created_at: string;
}

export interface SyncLog {
  id: number;
  repository_id: number;
  repository_name?: string;
  status: 'success' | 'failed';
  commits_fetched: number;
  error_message: string | null;
  started_at: string;
  finished_at: string | null;
}

export type WorkItemStatus = 'done' | 'in_progress' | 'blocker';

export interface WorkItem {
  id: number;
  project_id: number | null;
  project_name?: string | null;
  project_slug?: string | null;
  project_color?: string | null;
  work_date: string;
  started_date?: string | null;
  work_time?: string | null;
  source_type: 'git' | 'manual';
  source_ref: string;
  category_id: number;
  category_name: string;
  category: string;
  title: string;
  summary: string | null;
  technical_detail: string | null;
  status: WorkItemStatus;
  is_pinned: boolean;
  created_at: string;
  updated_at: string;
  category_created?: boolean;
  risk_level?: CommitRiskLevel | null;
  risk_reviewed_at?: string | null;
}

export interface WorkItemFilters {
  start_date: string;
  end_date: string;
  project_id: string;
  source_type: string;
  category_id: string;
  status: string;
  is_pinned: boolean;
  q: string;
}

export interface AiUsageMeta {
  model?: string;
  models?: string[];
  calls?: number;
  prompt_tokens: number;
  output_tokens: number;
  thoughts_tokens: number;
  cached_tokens: number;
  total_tokens: number;
  estimated_cost_usd: number;
  estimated_cost_thb?: number;
  duration_ms: number;
}

export interface AiSummarizeResponse {
  summary_markdown: string;
  item_count: number;
  date_range: { start_date: string | null; end_date: string | null };
  model_used?: string;
  usage?: AiUsageMeta | null;
}

export interface AiChatResponse {
  intent: 'QUERY' | 'LOG_WORK';
  answer_markdown: string;
  applied_filters?: {
    start_date: string | null;
    end_date: string | null;
    project_slugs: string[];
    categories: string[];
    keywords: string[];
    output_style?: string;
  };
  matched_count?: number;
  created_items?: WorkItem[];
  created_item?: WorkItem | null;
  category_created?: boolean;
  categories_created?: string[];
  usage?: AiUsageMeta | null;
}

export interface AiChatHistoryItem {
  id: number;
  role: 'user' | 'assistant';
  text: string;
  data?: AiChatResponse | null;
  error?: boolean;
  created_at: string;
}

export interface AppNotification {
  id: number;
  type: string;
  title: string;
  body_preview: string;
  full_content: string;
  ref_type: string | null;
  ref_id: number | null;
  is_read: boolean;
  read_at: string | null;
  created_at: string;
}

export interface NotificationListResponse {
  items: AppNotification[];
  unread_count: number;
  registered_devices: number;
  fcm_enabled: boolean;
  telegram_enabled: boolean;
}

export interface HeatmapCell {
  date: string;
  count: number;
  git_count: number;
  manual_count: number;
  level: 0 | 1 | 2 | 3 | 4;
}

export interface AnalyticsOverview {
  range: { start_date: string; end_date: string };
  kpis: {
    total_items: number;
    git_count: number;
    manual_count: number;
    active_days: number;
    pinned_count: number;
    blocker_count: number;
    top_project: string | null;
  };
  status_counts: { done: number; in_progress: number; blocker: number };
  by_project: Array<{
    project_id: number | null;
    project_name: string;
    project_color: string;
    count: number;
    git_count: number;
    manual_count: number;
    percentage: number;
  }>;
  by_category: Array<{
    category_id: number;
    category_name: string;
    count: number;
    percentage: number;
  }>;
  heatmap: HeatmapCell[];
}

export interface CalendarWorkItem extends WorkItem {
  effective_start: string;
  effective_end: string;
  span_mode: 'exact' | 'explicit' | 'estimated';
  working_days_count: number;
}

export interface CalendarDayBucket {
  date: string;
  is_weekend: boolean;
  exact_items: CalendarWorkItem[];
  span_items: CalendarWorkItem[];
}

export interface WorkCalendarResponse {
  month: string;
  month_start: string;
  month_end: string;
  auto_span: boolean;
  max_span_days: number;
  days: CalendarDayBucket[];
  items: CalendarWorkItem[];
}

export interface WeeklyDigestRecord {
  id: number;
  digest_date: string;
  start_date: string;
  end_date: string;
  summary_text: string;
  item_count: number;
  model_used: string | null;
  created_at: string;
}

export interface WeeklyProjectBreakdown {
  project_id: number | null;
  project_name: string;
  project_color: string;
  count: number;
  pct: number;
}

export interface PolishedBullet {
  project_name: string;
  project_color: string;
  text: string;
}

export interface PolishedDay {
  date: string;
  bullets: PolishedBullet[];
}

export interface WeeklyPolishedReport {
  id: number;
  week_start: string;
  week_end: string;
  project_id: number | null;
  include_sunday: boolean;
  source_hash: string;
  selected_ids: number[];
  headline: string;
  days: PolishedDay[];
  overall_note: string;
  model_used: string | null;
  created_at: string;
  updated_at: string;
}

export interface WeeklyOverviewResponse {
  week_start: string;
  week_end: string;
  include_sunday: boolean;
  has_sunday_items: boolean;
  auto_span: boolean;
  max_span_days: number;
  kpis: {
    total_items: number;
    active_days: number;
    project_count: number;
    git_count: number;
    manual_count: number;
    pinned_count: number;
    blocker_count: number;
  };
  by_project: WeeklyProjectBreakdown[];
  days: CalendarDayBucket[];
  items: CalendarWorkItem[];
  weekly_digest: WeeklyDigestRecord | null;
  polished_report: WeeklyPolishedReport | null;
}

export type CommitRiskLevel = 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';

export interface CommitRiskFinding {
  severity: CommitRiskLevel;
  category: 'breaking_change' | 'security' | 'performance' | 'edge_case' | 'config_deploy';
  certainty: 'confirmed_from_diff' | 'needs_verification';
  file_path: string;
  title: string;
  detail: string;
  suggestion: string;
}

export interface CommitRiskReview {
  id: number;
  work_item_id: number;
  repository_id: number | null;
  commit_hash: string;
  risk_level: CommitRiskLevel;
  summary: string;
  findings: CommitRiskFinding[];
  deploy_checklist: string[];
  checked_checklist?: number[];
  diff_stats: {
    total_files: number;
    reviewed_files: number;
    skipped_files?: Array<{ file: string; reason: string }>;
    truncated?: boolean;
    diff_chars?: number;
  };
  model_used: string | null;
  created_at: string;
  updated_at: string;
  cached?: boolean;
  usage?: AiUsageMeta | null;
}

export interface AiUsageLogRow {
  id: number;
  feature: string;
  step: string | null;
  model: string;
  status: 'success' | 'error' | 'timeout';
  duration_ms: number;
  prompt_tokens: number;
  output_tokens: number;
  thoughts_tokens: number;
  cached_tokens: number;
  total_tokens: number;
  estimated_cost_usd: number;
  ref_type: string | null;
  ref_id: number | null;
  error_message: string | null;
  created_at: string;
}

export interface AiUsageSummaryResponse {
  usd_to_thb_rate: number;
  kpis: {
    total_requests: number;
    success_requests: number;
    error_requests: number;
    prompt_tokens: number;
    output_tokens: number;
    thoughts_tokens: number;
    cached_tokens: number;
    total_tokens: number;
    estimated_cost_usd: number;
    projected_monthly_usd: number;
    avg_duration_ms: number;
    active_days: number;
  };
  by_feature: Array<{
    feature: string;
    requests: number;
    total_tokens: number;
    estimated_cost_usd: number;
  }>;
  by_model: Array<{
    model: string;
    requests: number;
    prompt_tokens: number;
    output_tokens: number;
    total_tokens: number;
    estimated_cost_usd: number;
  }>;
  by_day: Array<{
    date: string;
    requests: number;
    total_tokens: number;
    estimated_cost_usd: number;
  }>;
  logs: AiUsageLogRow[];
  pricing_table: Array<{
    prefix: string;
    label: string;
    input: number;
    output: number;
    cached: number;
  }>;
}

export interface AiGatewayKey {
  id: number;
  name: string;
  description: string | null;
  key_prefix: string;
  is_active: boolean;
  monthly_budget_usd: number | null;
  last_used_at: string | null;
  created_at: string;
  month_spend_usd: number;
  month_tokens: number;
  month_requests: number;
}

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

export interface AiSummarizeResponse {
  summary_markdown: string;
  item_count: number;
  date_range: { start_date: string | null; end_date: string | null };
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
}

export interface AiChatHistoryItem {
  id: number;
  role: 'user' | 'assistant';
  text: string;
  data?: AiChatResponse | null;
  error?: boolean;
  created_at: string;
}

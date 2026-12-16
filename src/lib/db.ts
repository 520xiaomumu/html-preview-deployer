import { createClient, type SupabaseClient } from '@supabase/supabase-js';

export const SUPABASE_NOT_CONFIGURED_MESSAGE =
  'Supabase 尚未配置。首页可以打开，粘贴 HTML 可以在本页预览；读取列表、保存页面和短链需要 SUPABASE_URL 与 SUPABASE_SERVICE_ROLE_KEY。';

export function readSupabaseUrl() {
  return (process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL || '').trim();
}

export function isSupabaseConfigured() {
  return Boolean(readSupabaseUrl() && (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim());
}

let supabaseClient: SupabaseClient | null = null;

function createSupabaseClient() {
  const supabaseUrl = readSupabaseUrl();
  const supabaseServiceKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  if (!supabaseUrl || !supabaseServiceKey) {
    throw new Error(SUPABASE_NOT_CONFIGURED_MESSAGE);
  }

  return createClient(supabaseUrl, supabaseServiceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

function getSupabaseClient() {
  if (!supabaseClient) supabaseClient = createSupabaseClient();
  return supabaseClient;
}

// Service-role client for API routes. Created on first use so a missing secret
// does not crash pages that only render the shell.
export const supabase: SupabaseClient = new Proxy({} as SupabaseClient, {
  get(_target, prop) {
    const client = getSupabaseClient();
    const value = Reflect.get(client, prop, client);
    return typeof value === 'function' ? (value as (...args: unknown[]) => unknown).bind(client) : value;
  },
});

// Interface for Frontend (camelCase, matches API response)
export interface Deployment {
  id: string;
  code: string;
  currentVersionId: string | null;
  primaryVersionStrategy: 'likes' | 'latest';
  title: string;
  description: string | null;
  filename: string;
  filePath: string;
  fileSize: number | null;
  qrCodePath: string;
  primaryVersionId: string | null;
  createdAt: string;
  updatedAt: string;
  viewCount: number;
  likeCount: number;
  versionCount: number;
  expiresAt: string | null;
  status: 'active' | 'inactive';
}

export interface DeploymentVersion {
  id: string;
  deploymentId: string;
  versionNumber: number;
  title: string | null;
  description: string | null;
  filename: string;
  filePath: string;
  fileSize: number | null;
  createdAt: string;
  updatedAt: string;
  likeCount: number;
  status: 'active' | 'inactive';
}

// Interface for Database Row (snake_case, matches Supabase)
export interface DeploymentRow {
  id: string;
  code: string;
  current_version_id: string | null;
  primary_version_strategy?: 'likes' | 'latest' | null;
  title: string;
  description: string | null;
  filename: string;
  file_path: string;
  file_size: number | null;
  qr_code_path: string;
  primary_version_id?: string | null;
  created_at: string;
  updated_at: string;
  view_count: number;
  like_count: number | null;
  version_count?: number | null;
  expires_at?: string | null;
  status: 'active' | 'inactive';
}

export interface DeploymentVersionRow {
  id: string;
  deployment_id: string;
  version_number: number;
  title: string | null;
  description: string | null;
  filename: string;
  file_path: string;
  file_size: number | null;
  created_at: string;
  updated_at?: string | null;
  like_count: number | null;
  status?: 'active' | 'inactive' | null;
}

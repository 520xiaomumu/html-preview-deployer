export const SUPABASE_NOT_CONFIGURED_MESSAGE =
  'Supabase 尚未配置。首页可以打开，粘贴 HTML 可以在本页预览；读取列表、保存页面和短链需要 SUPABASE_URL 与 SUPABASE_SERVICE_ROLE_KEY。';

export function readSupabaseUrl() {
  return (process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL || '').trim();
}

export function isSupabaseConfigured() {
  return Boolean(readSupabaseUrl() && (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim());
}

// Vercel production keeps Supabase. Grok Build does not set VERCEL, so it uses
// the hosted Postgres declared for this app. DATA_BACKEND can force either side.
export function usesSupabaseBackend() {
  const mode = (process.env.DATA_BACKEND || '').trim().toLowerCase();
  if (mode === 'postgres' || mode === 'hosted') return false;
  if (mode === 'supabase') return true;
  return Boolean((process.env.VERCEL || '').trim());
}

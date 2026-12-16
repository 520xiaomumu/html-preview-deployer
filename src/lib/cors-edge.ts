import { createClient } from '@supabase/supabase-js';
import { isSupabaseConfigured, readSupabaseUrl, usesSupabaseBackend } from '@/lib/data-backend';

const CORS_SETTING_KEY = 'cors_enabled';
const CACHE_TTL_MS = 20 * 60 * 1000;

let cachedCorsState: { enabled: boolean; expiresAt: number } | null = null;

function readEnabled(value: unknown) {
  if (typeof value === 'boolean') return value;
  if (value && typeof value === 'object' && 'enabled' in value) {
    return (value as { enabled?: unknown }).enabled === true;
  }
  return false;
}

// Middleware stays on the Supabase client. The hosted database is only used
// from Node routes, so a cross-origin request on the Grok Build copy stays closed.
export async function isEdgeCorsEnabled() {
  if (!usesSupabaseBackend() || !isSupabaseConfigured()) return false;

  const now = Date.now();
  if (cachedCorsState && cachedCorsState.expiresAt > now) return cachedCorsState.enabled;

  try {
    const supabase = createClient(readSupabaseUrl(), process.env.SUPABASE_SERVICE_ROLE_KEY || '', {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data, error } = await supabase
      .from('app_settings')
      .select('value')
      .eq('key', CORS_SETTING_KEY)
      .maybeSingle();
    if (error) return false;
    const enabled = readEnabled(data?.value);
    cachedCorsState = { enabled, expiresAt: now + CACHE_TTL_MS };
    return enabled;
  } catch (error) {
    console.error('Read CORS setting failed:', error);
    return false;
  }
}

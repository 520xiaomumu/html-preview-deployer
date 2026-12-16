import { isSupabaseConfigured, supabase, usesSupabaseBackend } from '@/lib/db';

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

export async function isCorsEnabled(): Promise<boolean> {
  if (usesSupabaseBackend() && !isSupabaseConfigured()) return false;

  const now = Date.now();
  if (cachedCorsState && cachedCorsState.expiresAt > now) {
    return cachedCorsState.enabled;
  }

  let data: { value?: unknown } | null = null;
  let error: { message: string } | null = null;
  try {
    const result = await supabase
      .from('app_settings')
      .select('value')
      .eq('key', CORS_SETTING_KEY)
      .maybeSingle();
    data = result.data;
    error = result.error;
  } catch (caught) {
    console.error('Read CORS setting failed:', caught);
    return false;
  }

  if (error) {
    console.error('Read CORS setting failed:', error);
    return false;
  }

  const enabled = readEnabled(data?.value);
  cachedCorsState = { enabled, expiresAt: now + CACHE_TTL_MS };
  return enabled;
}

export async function setCorsEnabled(value: boolean): Promise<boolean> {
  const enabled = Boolean(value);
  const { error } = await supabase
    .from('app_settings')
    .upsert({
      key: CORS_SETTING_KEY,
      value: { enabled },
      updated_at: new Date().toISOString(),
    }, { onConflict: 'key' });

  if (error) {
    throw new Error(error.message);
  }

  cachedCorsState = { enabled, expiresAt: Date.now() + CACHE_TTL_MS };
  return enabled;
}

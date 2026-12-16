import { createClient, type SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2.93.3';
import QRCode from 'npm:qrcode@1.5.4';
import {
  getDeployContent,
  patchDeployContent,
  patchDeployVersion,
  postDeploy,
  type ServiceResult,
} from './deploy-service.ts';

const NO_STORE = 'no-store, no-cache, must-revalidate, max-age=0';
const FIRST_PARTY_ORIGIN = /^https:\/\/((www\.)?htmlcode\.fun|[\w.-]+\.vercel\.app)$/;
const LOCAL_ORIGIN = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/;

let corsCache: { enabled: boolean; expiresAt: number } | null = null;

function readCorsEnabled(value: unknown) {
  if (typeof value === 'boolean') return value;
  if (value && typeof value === 'object' && 'enabled' in value) {
    return (value as { enabled?: unknown }).enabled === true;
  }
  return false;
}

async function corsEnabled(supabase: SupabaseClient) {
  const now = Date.now();
  if (corsCache && corsCache.expiresAt > now) return corsCache.enabled;
  const { data, error } = await supabase
    .from('app_settings')
    .select('value')
    .eq('key', 'cors_enabled')
    .maybeSingle();
  if (error) {
    console.error('Read CORS setting failed:', error);
    corsCache = { enabled: false, expiresAt: now + 60_000 };
    return false;
  }
  const enabled = readCorsEnabled(data?.value);
  corsCache = { enabled, expiresAt: now + 60_000 };
  return enabled;
}

function originAllowed(origin: string | null, corsOn: boolean) {
  if (!origin) return true;
  if (FIRST_PARTY_ORIGIN.test(origin) || LOCAL_ORIGIN.test(origin)) return true;
  return corsOn;
}

function corsHeaders(origin: string | null, allowed: boolean) {
  if (!allowed) return {} as Record<string, string>;
  return {
    'Access-Control-Allow-Origin': origin || '*',
    'Access-Control-Allow-Methods': 'GET, POST, PATCH, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Requested-With',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
  };
}

function resolvePublicOrigin(value: string | null) {
  if (value && (FIRST_PARTY_ORIGIN.test(value) || LOCAL_ORIGIN.test(value))) return value;
  return 'https://www.htmlcode.fun';
}

function versionRoute(pathname: string) {
  const match = pathname.match(/^\/api\/deploys\/([^/]+)\/versions\/([^/]+)$/);
  if (!match) return null;
  return { code: decodeURIComponent(match[1]), version: decodeURIComponent(match[2]) };
}

async function callerAuthorized(request: Request) {
  const expected = (Deno.env.get('HTMLCODE_API_KEY') || '').trim();
  if (!expected) return false;
  const authorization = request.headers.get('authorization') || '';
  const provided = authorization.match(/^Bearer\s+(.+)$/i)?.[1]?.trim()
    || request.headers.get('x-api-key')?.trim()
    || '';
  if (!provided) return false;
  const encoder = new TextEncoder();
  const [left, right] = await Promise.all([
    crypto.subtle.digest('SHA-256', encoder.encode(provided)),
    crypto.subtle.digest('SHA-256', encoder.encode(expected)),
  ]);
  const a = new Uint8Array(left);
  const b = new Uint8Array(right);
  let diff = 0;
  for (let index = 0; index < a.length; index += 1) diff |= a[index] ^ b[index];
  return diff === 0;
}

function jsonError(status: number, code: string, message: string) {
  return new Response(JSON.stringify({ success: false, error: message, errorCode: code }), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': NO_STORE,
    },
  });
}

// Must match shortLinkPurgeToken in src/lib/short-link-cache.ts.
async function shortLinkPurgeToken(secret: string, code: string) {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const signature = await crypto.subtle.sign(
    'HMAC',
    key,
    new TextEncoder().encode(`short-link:${code.trim().toLowerCase()}`),
  );
  return [...new Uint8Array(signature)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

async function notifyShortLinkPurge(origin: string, secret: string, code: string) {
  const token = await shortLinkPurgeToken(secret, code);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 2500);
  try {
    await fetch(`${origin}/api/cache/short-link`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ code: code.trim().toLowerCase(), token }),
      signal: controller.signal,
      cache: 'no-store',
    });
  } catch (error) {
    console.error('Short link purge notify failed:', error);
  } finally {
    clearTimeout(timer);
  }
}

function toResponse(result: ServiceResult, extraHeaders: Record<string, string>) {
  const headers = new Headers(extraHeaders);
  for (const [key, value] of Object.entries(result.headers)) headers.set(key, value);
  if (!headers.has('content-type')) {
    headers.set(
      'content-type',
      typeof result.text === 'string' ? 'text/plain; charset=utf-8' : 'application/json; charset=utf-8',
    );
  }
  if ((headers.get('content-type') || '').includes('html') && !headers.has('content-security-policy')) {
    headers.set(
      'content-security-policy',
      'sandbox allow-scripts allow-forms allow-popups allow-modals allow-downloads',
    );
  }
  if (typeof result.text === 'string') {
    return new Response(result.text, { status: result.status, headers });
  }
  return new Response(JSON.stringify(result.json ?? {}), { status: result.status, headers });
}

Deno.serve(async (request) => {
  const supabaseUrl = Deno.env.get('SUPABASE_URL');
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!supabaseUrl || !serviceRoleKey) {
    return jsonError(500, 'MISSING_ENV', 'Missing Supabase environment variables.');
  }

  const supabase = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const requestOrigin = request.headers.get('origin');
  const allowed = originAllowed(requestOrigin, await corsEnabled(supabase));
  const extraHeaders = corsHeaders(requestOrigin, allowed);

  if (request.method === 'OPTIONS') {
    return new Response(null, {
      status: allowed ? 204 : 403,
      headers: { ...extraHeaders, 'cache-control': NO_STORE },
    });
  }

  if (!(await callerAuthorized(request))) {
    return jsonError(401, 'API_KEY_REQUIRED', 'This function requires Authorization: Bearer <HTMLCODE_API_KEY>.');
  }

  const url = new URL(request.url);
  const route = url.searchParams.get('x_route') || '';
  const publicOrigin = resolvePublicOrigin(url.searchParams.get('public_origin'));
  const contentType = request.headers.get('content-type') || '';

  try {
    let result: ServiceResult;
    if (request.method === 'GET' && route === '/api/deploy/content') {
      result = await getDeployContent({
        supabase,
        publicOrigin,
        code: url.searchParams.get('code'),
        url: url.searchParams.get('url'),
        version: url.searchParams.get('version'),
        download: url.searchParams.get('download') === '1',
      });
    } else if (request.method === 'POST' && route === '/api/deploy') {
      result = await postDeploy({
        supabase,
        contentType,
        rawBody: await request.text(),
        publicOrigin,
        createQrPng: async (target) => new Uint8Array(await QRCode.toBuffer(target)),
      });
    } else if (request.method === 'PATCH' && route === '/api/deploy/content') {
      result = await patchDeployContent({
        supabase,
        contentType,
        rawBody: await request.text(),
        publicOrigin,
      });
    } else if (request.method === 'PATCH') {
      const version = versionRoute(route);
      if (!version) return jsonError(404, 'NOT_FOUND', 'Unknown html-api route.');
      result = await patchDeployVersion({
        supabase,
        contentType,
        rawBody: await request.text(),
        publicOrigin,
        code: version.code,
        version: version.version,
      });
    } else {
      return jsonError(404, 'NOT_FOUND', 'Unknown html-api route.');
    }

    if (request.method !== 'GET' && result.status >= 200 && result.status < 300) {
      const code = typeof result.json?.code === 'string' ? result.json.code : '';
      if (code) await notifyShortLinkPurge(publicOrigin, serviceRoleKey, code);
    }

    return toResponse(result, extraHeaders);
  } catch (error) {
    console.error('html-api error:', error);
    const response = jsonError(500, 'INTERNAL_ERROR', '请求处理失败。');
    const headers = new Headers(response.headers);
    for (const [key, value] of Object.entries(extraHeaders)) headers.set(key, value);
    return new Response(response.body, { status: response.status, headers });
  }
});

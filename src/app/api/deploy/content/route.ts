import { NextRequest } from 'next/server';
import { supabase } from '@/lib/db';
import { getDeployContent, patchDeployContent } from '@/lib/deploy-service';
import { toNextResponse } from '@/lib/service-response';
import { purgePublishedPageFromResult } from '@/lib/purge-cache';
import { jsonError, publicOriginFromRequest, supabaseNotConfiguredResponse } from '@/lib/api-response';
import { isSupabaseConfigured, usesSupabaseBackend } from '@/lib/db';
import { getErrorMessage } from '@/lib/error';
import { mayReadInactive } from '@/lib/private-read';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  if (usesSupabaseBackend() && !isSupabaseConfigured()) return supabaseNotConfiguredResponse();

  try {
    const result = await getDeployContent({
      supabase,
      publicOrigin: publicOriginFromRequest(request),
      code: request.nextUrl.searchParams.get('code'),
      url: request.nextUrl.searchParams.get('url'),
      version: request.nextUrl.searchParams.get('version'),
      download: request.nextUrl.searchParams.get('download') === '1',
      allowInactive: await mayReadInactive(request),
    });
    return toNextResponse(result);
  } catch (error: unknown) {
    return jsonError({
      status: 500,
      code: 'INTERNAL_ERROR',
      message: '读取部署内容失败。',
      detail: getErrorMessage(error),
    });
  }
}

export async function PATCH(request: NextRequest) {
  if (usesSupabaseBackend() && !isSupabaseConfigured()) return supabaseNotConfiguredResponse();

  try {
    const result = await patchDeployContent({
      supabase,
      contentType: request.headers.get('content-type') || '',
      rawBody: await request.text(),
      publicOrigin: publicOriginFromRequest(request),
    });
    await purgePublishedPageFromResult(result);
    return toNextResponse(result);
  } catch (error: unknown) {
    return jsonError({
      status: 500,
      code: 'INTERNAL_ERROR',
      message: '更新部署内容失败。',
      detail: getErrorMessage(error),
    });
  }
}

import { NextRequest } from 'next/server';
import QRCode from 'qrcode';
import { supabase } from '@/lib/db';
import { postDeploy } from '@/lib/deploy-service';
import { toNextResponse } from '@/lib/service-response';
import { purgePublishedPageFromResult } from '@/lib/purge-cache';
import { jsonError, publicOriginFromRequest, supabaseNotConfiguredResponse } from '@/lib/api-response';
import { isSupabaseConfigured, usesSupabaseBackend } from '@/lib/db';
import { maybeRunHostedCleanup } from '@/lib/hosted-cleanup';
import { getErrorMessage } from '@/lib/error';

export async function POST(request: NextRequest) {
  if (usesSupabaseBackend() && !isSupabaseConfigured()) return supabaseNotConfiguredResponse();
  await maybeRunHostedCleanup().catch((error: unknown) => {
    console.error('Hosted cleanup failed:', error);
  });

  try {
    const result = await postDeploy({
      supabase,
      contentType: request.headers.get('content-type') || '',
      rawBody: await request.text(),
      publicOrigin: publicOriginFromRequest(request),
      createQrPng: async (url) => new Uint8Array(await QRCode.toBuffer(url)),
    });
    await purgePublishedPageFromResult(result);
    return toNextResponse(result);
  } catch (error: unknown) {
    console.error('Deployment error:', error);
    return jsonError({
      status: 500,
      code: 'INTERNAL_ERROR',
      message: '部署过程中发生未预期错误。',
      detail: getErrorMessage(error),
      stage: 'internal',
    });
  }
}

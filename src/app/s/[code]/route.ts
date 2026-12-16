import { NextRequest, NextResponse } from 'next/server';
import { optionalCursorViewer } from '@/lib/cursor-viewer';
import { mayReadInactive } from '@/lib/private-read';
import { storedHtmlIsPublic } from '@/lib/deploy-service';
import { isSupabaseConfigured, SUPABASE_NOT_CONFIGURED_MESSAGE, supabase, usesSupabaseBackend } from '@/lib/db';
import { maybeRunHostedCleanup } from '@/lib/hosted-cleanup';
import { getStoragePathFromFilePath } from '@/lib/storage';
import { DeploymentVersionRow } from '@/lib/db';
import { selectPrimaryVersion } from '@/lib/version-selection';
import { revisionFromStoragePath } from '@/lib/html-origin';
import { scheduleDeploymentViewCount } from '@/lib/schedule-view-count';
import { tagCachedResponse } from '@/lib/purge-cache';
import {
  CANONICAL_SHORT_LINK_EDGE_CACHE_CONTROL,
  NO_STORE_CACHE_CONTROL,
  SHORT_LINK_CACHE_CONTROL,
} from '@/lib/deploy-config';
import { canonicalShortLinkTarget, shortLinkCacheTag } from '@/lib/short-link-cache';
import { cachedPreviewRedirect, cachedRedirect, cachedShortLinkRedirect, proxyStoredHtml } from '@/lib/serve-html';

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ code: string }> }
) {
  try {
    const viewer = await optionalCursorViewer(request);
    if (viewer instanceof Response) return viewer;
    await maybeRunHostedCleanup().catch((cleanupError: unknown) => {
      console.error('Hosted cleanup failed:', cleanupError);
    });
    if (usesSupabaseBackend() && !isSupabaseConfigured()) {
      return new NextResponse(SUPABASE_NOT_CONFIGURED_MESSAGE, {
        status: 503,
        headers: { 'Cache-Control': 'private, no-store', 'Content-Type': 'text/plain; charset=utf-8' },
      });
    }

    const { code } = await params;
    const canonical = canonicalShortLinkTarget(request.url, code);
    if (canonical) {
      const preview = canonical.includes('preview=1');
      return cachedRedirect(
        canonical,
        SHORT_LINK_CACHE_CONTROL,
        CANONICAL_SHORT_LINK_EDGE_CACHE_CONTROL,
        preview ? { 'X-Robots-Tag': 'noindex, nofollow' } : undefined,
      );
    }

    const isPreview = request.nextUrl.searchParams.get('preview') === '1';
    const allowInactive = isPreview && await mayReadInactive(request);

    const query = supabase
      .from('deployments')
      .select('id, file_path, status, current_version_id, primary_version_strategy')
      .eq('code', code);

    if (!allowInactive) {
      query.eq('status', 'active');
    }

    const { data: deployment, error } = await query.single();

    if (error || !deployment) {
      const headers: Record<string, string> = { 'Cache-Control': NO_STORE_CACHE_CONTROL };
      if (isPreview) headers['X-Robots-Tag'] = 'noindex, nofollow';
      return new NextResponse('Deployment not found or inactive', { status: 404, headers });
    }

    const { data: versions, error: versionsError } = await supabase
      .from('deployment_versions')
      .select('id, version_number, file_path, like_count, status')
      .eq('deployment_id', deployment.id)
      .order('version_number', { ascending: false });

    if (versionsError) {
      console.error('Fetch versions error:', versionsError);
    }

    const primaryVersion = selectPrimaryVersion(
      (versions || []) as DeploymentVersionRow[],
      deployment.current_version_id,
      deployment.primary_version_strategy || 'likes',
    );

    if (primaryVersion && storedHtmlIsPublic({
      deploymentStatus: deployment.status,
      versionStatus: primaryVersion.status,
      allowInactive,
    })) {
      const storagePath = getStoragePathFromFilePath(primaryVersion.file_path, code);
      const revision = revisionFromStoragePath(storagePath, primaryVersion.id);
      const destination = new URL(`/s/${code}/v/${primaryVersion.version_number}`, request.url);
      destination.searchParams.set('rev', revision);

      // The CDN keeps this redirect for 60s (15 min for ?preview=1). A repeat
      // visit in that window does not run this function, so view_count
      // increments once per fill per region rather than once per visitor.
      // Likes, publishes, and strategy changes delete the tag and the next
      // visit counts again.
      await tagCachedResponse(shortLinkCacheTag(code));
      if (!isPreview) {
        if (viewer?.stage !== 'preview') {
          scheduleDeploymentViewCount(deployment.id);
        }
        return cachedShortLinkRedirect(destination, code);
      }

      return cachedPreviewRedirect(destination, code);
    }

    if (!allowInactive || !isPreview) {
      return new NextResponse('Deployment not found or inactive', {
        status: 404,
        headers: { 'Cache-Control': NO_STORE_CACHE_CONTROL },
      });
    }

    const storagePath = getStoragePathFromFilePath(primaryVersion?.file_path || deployment.file_path, code);
    return proxyStoredHtml(storagePath, isPreview, 'current');
  } catch (error: unknown) {
    console.error('Serve error:', error);
    return new NextResponse('Internal Server Error', {
      status: 500,
      headers: { 'Cache-Control': NO_STORE_CACHE_CONTROL },
    });
  }
}

import { NextRequest, NextResponse } from 'next/server';
import { optionalCursorViewer } from '@/lib/cursor-viewer';
import { storedHtmlIsPublic } from '@/lib/deploy-service';
import { mayReadInactive } from '@/lib/private-read';
import { isSupabaseConfigured, readSupabaseUrl, SUPABASE_NOT_CONFIGURED_MESSAGE, supabase, usesSupabaseBackend } from '@/lib/db';
import { getStoragePathFromFilePath } from '@/lib/storage';
import {
  buildEdgeHtmlUrl,
  htmlServeViaEdge,
  isPubliclyVisible,
  planVersionServe,
  revisionFromStoragePath,
} from '@/lib/html-origin';
import { scheduleDeploymentViewCount } from '@/lib/schedule-view-count';
import { cachedEdgeRedirect, noStoreRedirect, proxyStoredHtml } from '@/lib/serve-html';

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ code: string; version: string }> }
) {
  try {
    const viewer = await optionalCursorViewer(request);
    if (viewer instanceof Response) return viewer;
    if (usesSupabaseBackend() && !isSupabaseConfigured()) {
      return new NextResponse(SUPABASE_NOT_CONFIGURED_MESSAGE, {
        status: 503,
        headers: { 'Cache-Control': 'private, no-store', 'Content-Type': 'text/plain; charset=utf-8' },
      });
    }

    const { code, version } = await params;
    const isPreview = request.nextUrl.searchParams.get('preview') === '1';
    const allowInactive = isPreview && await mayReadInactive(request);
    const revision = request.nextUrl.searchParams.get('rev');
    const versionNumber = Number(version);

    if (!Number.isInteger(versionNumber) || versionNumber <= 0) {
      return new NextResponse('Invalid version', { status: 400 });
    }

    const query = supabase
      .from('deployments')
      .select('id, status')
      .eq('code', code);

    if (!allowInactive) {
      query.eq('status', 'active');
    }

    const { data: deployment, error: deploymentError } = await query.single();

    if (deploymentError || !deployment) {
      return new NextResponse('Deployment not found or inactive', { status: 404 });
    }

    const { data: selectedVersion, error: versionError } = await supabase
      .from('deployment_versions')
      .select('id, file_path, status')
      .eq('deployment_id', deployment.id)
      .eq('version_number', versionNumber)
      .maybeSingle();

    if (
      versionError
      || !selectedVersion
      || !storedHtmlIsPublic({
        deploymentStatus: deployment.status,
        versionStatus: selectedVersion.status,
        allowInactive,
      })
    ) {
      return new NextResponse('Deployment version not found', { status: 404 });
    }

    const storagePath = getStoragePathFromFilePath(selectedVersion.file_path, code);
    const expectedRevision = revisionFromStoragePath(storagePath, selectedVersion.id);
    const plan = planVersionServe({
      isPreview,
      revision,
      expectedRevision,
      publiclyVisible: isPubliclyVisible(deployment.status, selectedVersion.status),
      serveViaEdge: htmlServeViaEdge(),
    });

    if (plan.kind === 'redirect-revision') {
      if (plan.countView && viewer?.stage !== 'preview') {
        scheduleDeploymentViewCount(deployment.id);
      }
      const destination = new URL(request.url);
      destination.searchParams.delete('preview');
      destination.searchParams.set('rev', plan.revision);
      return noStoreRedirect(destination);
    }

    let servePreview = false;
    if (plan.kind === 'redirect-edge') {
      servePreview = plan.preview;
      const supabaseUrl = readSupabaseUrl();
      if (supabaseUrl) {
        const edgeUrl = buildEdgeHtmlUrl({
          supabaseUrl,
          code,
          version: versionNumber,
          revision: plan.revision,
          preview: plan.preview,
        });
        return plan.cacheable ? cachedEdgeRedirect(edgeUrl) : noStoreRedirect(edgeUrl);
      }
    } else {
      servePreview = plan.preview;
    }

    return proxyStoredHtml(storagePath, servePreview, 'version');
  } catch (error: unknown) {
    console.error('Serve version error:', error);
    return new NextResponse('Internal Server Error', { status: 500 });
  }
}

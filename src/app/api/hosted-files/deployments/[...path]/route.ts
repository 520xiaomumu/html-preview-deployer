import { NextRequest, NextResponse } from 'next/server';
import { usesSupabaseBackend } from '@/lib/data-backend';
import { isSafeStoragePath, readHostedFile } from '@/lib/hosted-client';
import { UPLOADED_HTML_CSP } from '@/lib/html-sandbox';

export const dynamic = 'force-dynamic';

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ path: string[] }> },
) {
  if (usesSupabaseBackend()) {
    return new NextResponse('Not found', { status: 404 });
  }

  const { path } = await params;
  const storagePath = path.join('/');
  if (!isSafeStoragePath(storagePath)) {
    return new NextResponse('Invalid path', { status: 400 });
  }

  const file = await readHostedFile(storagePath);
  if (!file) return new NextResponse('Not found', { status: 404 });

  const body = new ArrayBuffer(file.bytes.byteLength);
  new Uint8Array(body).set(file.bytes);
  const isHtml = /html/i.test(file.contentType) || /\.html?$/i.test(storagePath);
  const headers: Record<string, string> = {
    'Content-Type': isHtml ? 'text/html; charset=utf-8' : (file.contentType || 'application/octet-stream'),
    'Content-Length': String(file.bytes.byteLength),
    'Cache-Control': 'public, max-age=31536000, immutable',
    'X-Content-Type-Options': 'nosniff',
  };
  if (isHtml) headers['Content-Security-Policy'] = UPLOADED_HTML_CSP;
  return new NextResponse(body, { headers });
}

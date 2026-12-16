import { NextRequest, NextResponse } from 'next/server';
import { usesSupabaseBackend } from '@/lib/data-backend';
import { isSafeStoragePath, readHostedFile } from '@/lib/hosted-client';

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
  return new NextResponse(body, {
    headers: {
      'Content-Type': file.contentType || 'application/octet-stream',
      'Content-Length': String(file.bytes.byteLength),
      'Cache-Control': 'public, max-age=31536000, immutable',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}

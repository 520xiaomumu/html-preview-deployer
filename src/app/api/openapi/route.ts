import { NextRequest, NextResponse } from 'next/server';
import spec from '@/content/openapi.json';
import { publicOriginFromRequest } from '@/lib/api-response';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  const body = structuredClone(spec) as { servers?: Array<{ url: string }> };
  body.servers = [{ url: publicOriginFromRequest(request) }];
  return NextResponse.json(body);
}

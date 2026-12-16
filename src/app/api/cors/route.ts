import { NextRequest, NextResponse } from 'next/server';
import { attemptAllowed, clientAttemptKey, recordFailedAttempt } from '@/lib/attempt-limit';
import { isCorsEnabled, setCorsEnabled } from '@/lib/cors-state';
import { secretsMatch } from '@/lib/secret-compare';

export const dynamic = 'force-dynamic';

export async function GET() {
  return NextResponse.json(
    { enabled: await isCorsEnabled() },
    { headers: { 'Cache-Control': 'private, max-age=60' } },
  );
}

export async function POST(request: NextRequest) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: '请求格式错误' },
      { status: 400 },
    );
  }

  const { password, enabled } = (body ?? {}) as {
    password?: unknown;
    enabled?: unknown;
  };

  const toggleSecret = (process.env.HTMLCODE_CORS_SECRET || process.env.CORS_TOGGLE_PASSWORD || '').trim();

  if (!toggleSecret) {
    return NextResponse.json(
      { error: 'CORS 密钥未配置' },
      { status: 500 },
    );
  }

  const attemptKey = clientAttemptKey(request, 'cors');
  if (!attemptAllowed(attemptKey)) {
    return NextResponse.json({ error: '尝试过多，请稍后再试' }, { status: 429 });
  }

  const provided = typeof password === 'string' ? password : '';
  if (!provided || !(await secretsMatch(provided, toggleSecret))) {
    recordFailedAttempt(attemptKey);
    return NextResponse.json({ error: '密钥错误' }, { status: 401 });
  }

  if (typeof enabled !== 'boolean') {
    return NextResponse.json(
      { error: 'enabled 字段必须是布尔值' },
      { status: 400 },
    );
  }

  try {
    return NextResponse.json({ enabled: await setCorsEnabled(enabled) });
  } catch (error) {
    console.error('Update CORS setting failed:', error);
    return NextResponse.json({ error: 'CORS 状态更新失败' }, { status: 500 });
  }
}

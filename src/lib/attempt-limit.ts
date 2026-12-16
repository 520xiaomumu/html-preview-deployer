type Bucket = { failures: number; resetAt: number };

const buckets = new Map<string, Bucket>();

export function attemptAllowed(key: string, now = Date.now(), limit = 8) {
  const bucket = buckets.get(key);
  if (!bucket || bucket.resetAt <= now) return true;
  return bucket.failures < limit;
}

export function recordFailedAttempt(key: string, now = Date.now(), windowMs = 15 * 60 * 1000) {
  const bucket = buckets.get(key);
  if (!bucket || bucket.resetAt <= now) {
    buckets.set(key, { failures: 1, resetAt: now + windowMs });
    return;
  }
  bucket.failures += 1;
}

export function clientAttemptKey(request: { headers: { get(name: string): string | null } }, scope: string) {
  const forwarded = request.headers.get('x-forwarded-for')?.split(',')[0]?.trim();
  return `${scope}:${forwarded || 'unknown'}`;
}

type Bucket = { failures: number; resetAt: number };

const buckets = new Map<string, Bucket>();

export function clearFailedAttempts() {
  buckets.clear();
}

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

// One counter per action. Caller-supplied addresses, including X-Forwarded-For, are not used.
export function attemptScope(scope: string) {
  return scope;
}

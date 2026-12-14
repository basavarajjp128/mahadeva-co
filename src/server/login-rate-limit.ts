import "server-only";

/**
 * Small in-memory brute-force limiter shared by admin and customer sign-in.
 * A single process is enough here; a multi-instance deployment should replace
 * the map with a shared store.
 */
type Attempt = { count: number; resetAt: number };

const attempts = new Map<string, Attempt>();
const MAX_ATTEMPTS = 5;
const WINDOW_MS = 15 * 60 * 1000;

export function isLoginRateLimited(key: string, now = Date.now()): boolean {
  const entry = attempts.get(key);
  if (!entry) return false;
  if (entry.resetAt <= now) {
    attempts.delete(key);
    return false;
  }
  return entry.count >= MAX_ATTEMPTS;
}

export function recordLoginFailure(key: string, now = Date.now()): void {
  if (attempts.size > 10_000) {
    for (const [entryKey, entry] of attempts) {
      if (entry.resetAt <= now) attempts.delete(entryKey);
    }
  }

  const entry = attempts.get(key);
  if (!entry || entry.resetAt <= now) {
    attempts.set(key, { count: 1, resetAt: now + WINDOW_MS });
    return;
  }
  attempts.set(key, { count: entry.count + 1, resetAt: entry.resetAt });
}

export function clearLoginFailures(key: string): void {
  attempts.delete(key);
}

export function loginRateLimitKey(subject: string, scope: string, ip: string): string {
  return `${subject.toLowerCase()}|${scope}|${ip}`;
}

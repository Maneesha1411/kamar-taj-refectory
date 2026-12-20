export interface RateLimitResult {
  allowed: boolean;
  retryAfterSeconds: number;
}

const requestTimestamps = new Map<string, number[]>();

// Checks an in-memory sliding window for a given key and records the request if allowed.
// Can be bypassed only in test environments via RATE_LIMIT_DISABLED=true so race/load tests are not blocked.
export function checkRateLimit(
  key: string,
  maxRequests: number,
  windowMs: number,
  nowMs: number = Date.now()
): RateLimitResult {
  if (
    process.env.NODE_ENV === "test" &&
    process.env.RATE_LIMIT_DISABLED === "true"
  ) {
    return { allowed: true, retryAfterSeconds: 0 };
  }

  const windowStartMs = nowMs - windowMs;
  const existing = requestTimestamps.get(key) ?? [];
  const recent = existing.filter((timestamp) => timestamp > windowStartMs);

  if (recent.length >= maxRequests) {
    const oldestTimestamp = recent[0];
    const retryAfterMs = Math.max(1000, oldestTimestamp + windowMs - nowMs);
    const retryAfterSeconds = Math.ceil(retryAfterMs / 1000);
    requestTimestamps.set(key, recent);
    return { allowed: false, retryAfterSeconds };
  }

  recent.push(nowMs);
  requestTimestamps.set(key, recent);
  return { allowed: true, retryAfterSeconds: 0 };
}

// Extracts the client's IP address from x-forwarded-for when present.
export function getClientIp(request: Request): string {
  const forwardedFor = request.headers.get("x-forwarded-for");
  if (forwardedFor) {
    const firstIp = forwardedFor.split(",")[0]?.trim();
    if (firstIp) {
      return firstIp;
    }
  }

  const realIp = request.headers.get("x-real-ip")?.trim();
  if (realIp) {
    return realIp;
  }

  return "unknown";
}

// Reads SCAN_RATE_LIMIT_PER_MINUTE from env (default 60) so production benchmarks can tune it.
export function getScanRateLimitPerMinute(): number {
  const raw = process.env.SCAN_RATE_LIMIT_PER_MINUTE;
  if (!raw) {
    return 60;
  }
  const parsed = Number(raw);
  if (!Number.isInteger(parsed) || parsed <= 0) {
    return 60;
  }
  return parsed;
}

// Clears all stored rate-limit windows (used between unit tests).
export function resetRateLimits(): void {
  requestTimestamps.clear();
}

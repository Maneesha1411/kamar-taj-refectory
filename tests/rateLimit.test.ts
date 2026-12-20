import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  checkRateLimit,
  getClientIp,
  getScanRateLimitPerMinute,
  resetRateLimits,
} from "@/lib/rateLimit";

describe("In-memory sliding-window rate limiter", () => {
  const originalDisabled = process.env.RATE_LIMIT_DISABLED;

  beforeEach(() => {
    resetRateLimits();
    delete process.env.RATE_LIMIT_DISABLED;
  });

  afterEach(() => {
    if (originalDisabled === undefined) {
      delete process.env.RATE_LIMIT_DISABLED;
    } else {
      process.env.RATE_LIMIT_DISABLED = originalDisabled;
    }
  });

  it("allows up to maxRequests and blocks the next request with retryAfterSeconds", () => {
    const baseMs = 1_700_000_000_000;
    const key = "login:1.2.3.4:student1@kamartaj.edu";

    for (let i = 0; i < 5; i++) {
      expect(checkRateLimit(key, 5, 60_000, baseMs + i * 1000)).toEqual({
        allowed: true,
        retryAfterSeconds: 0,
      });
    }

    const blocked = checkRateLimit(key, 5, 60_000, baseMs + 10_000);
    expect(blocked.allowed).toBe(false);
    expect(blocked.retryAfterSeconds).toBe(50);
  });

  it("allows requests again once the oldest timestamp slides out of the window", () => {
    const baseMs = 1_700_000_000_000;
    const key = "booking:student:1";

    checkRateLimit(key, 2, 60_000, baseMs);
    checkRateLimit(key, 2, 60_000, baseMs + 10_000);

    expect(checkRateLimit(key, 2, 60_000, baseMs + 20_000).allowed).toBe(false);
    // At baseMs + 60_001, the first request at baseMs has expired.
    expect(checkRateLimit(key, 2, 60_000, baseMs + 60_001).allowed).toBe(true);
  });

  it("isolates limits per key and reads client IP from x-forwarded-for", () => {
    const nowMs = 1_700_000_000_000;
    expect(checkRateLimit("login:1.1.1.1:a@b.edu", 1, 60_000, nowMs).allowed).toBe(
      true
    );
    expect(checkRateLimit("login:1.1.1.1:a@b.edu", 1, 60_000, nowMs).allowed).toBe(
      false
    );
    expect(checkRateLimit("login:2.2.2.2:a@b.edu", 1, 60_000, nowMs).allowed).toBe(
      true
    );

    const request = new Request("http://localhost/api/auth/login", {
      headers: { "x-forwarded-for": "203.0.113.9, 10.0.0.1" },
    });
    expect(getClientIp(request)).toBe("203.0.113.9");
  });

  it("bypasses limits when RATE_LIMIT_DISABLED=true in test environment", () => {
    process.env.RATE_LIMIT_DISABLED = "true";
    const nowMs = 1_700_000_000_000;
    const key = "scan:staff:1";

    for (let i = 0; i < 100; i++) {
      expect(checkRateLimit(key, 5, 60_000, nowMs).allowed).toBe(true);
    }
  });

  it("reads SCAN_RATE_LIMIT_PER_MINUTE with a default of 60", () => {
    const original = process.env.SCAN_RATE_LIMIT_PER_MINUTE;
    try {
      delete process.env.SCAN_RATE_LIMIT_PER_MINUTE;
      expect(getScanRateLimitPerMinute()).toBe(60);

      process.env.SCAN_RATE_LIMIT_PER_MINUTE = "120";
      expect(getScanRateLimitPerMinute()).toBe(120);

      process.env.SCAN_RATE_LIMIT_PER_MINUTE = "invalid";
      expect(getScanRateLimitPerMinute()).toBe(60);
    } finally {
      if (original === undefined) {
        delete process.env.SCAN_RATE_LIMIT_PER_MINUTE;
      } else {
        process.env.SCAN_RATE_LIMIT_PER_MINUTE = original;
      }
    }
  });
});

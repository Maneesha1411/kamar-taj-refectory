import { beforeAll, describe, expect, it } from "vitest";
import { generateQrToken, QR_WINDOW_MS, verifyToken } from "@/lib/qr";

describe("QR token generation and verification", () => {
  beforeAll(() => {
    process.env.QR_HMAC_SECRET = "vitest-qr-hmac-secret-value";
  });

  it("accepts a valid token in the current 30-second window", () => {
    const nowMs = 1_700_000_000_000;
    const token = generateQrToken(7, 12, nowMs);

    const result = verifyToken(token, nowMs);

    expect(result).toEqual({
      ok: true,
      userId: 7,
      mealId: 12,
    });
  });

  it("accepts a token from 1 window before or 1 window after for clock skew", () => {
    const nowMs = 1_700_000_010_000;
    const prevWindowToken = generateQrToken(7, 12, nowMs - QR_WINDOW_MS);
    const nextWindowToken = generateQrToken(7, 12, nowMs + QR_WINDOW_MS);

    expect(verifyToken(prevWindowToken, nowMs).ok).toBe(true);
    expect(verifyToken(nextWindowToken, nowMs).ok).toBe(true);
  });

  it("rejects a tampered token", () => {
    const nowMs = 1_700_000_000_000;
    const token = generateQrToken(7, 12, nowMs);
    const parts = token.split(".");
    // Tamper with userId in the payload while keeping the original signature.
    const tamperedToken = `8.${parts[1]}.${parts[2]}.${parts[3]}`;

    const result = verifyToken(tamperedToken, nowMs);

    expect(result.ok).toBe(false);
    expect(result.reason).toBe("Invalid signature");
  });

  it("rejects an expired token from 2 windows ago", () => {
    const nowMs = 1_700_000_060_000;
    const oldToken = generateQrToken(7, 12, nowMs - 2 * QR_WINDOW_MS);

    const result = verifyToken(oldToken, nowMs);

    expect(result.ok).toBe(false);
    expect(result.reason).toBe("Token expired");
  });
});

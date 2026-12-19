import crypto from "crypto";

export const QR_WINDOW_MS = 30000;

export interface VerifyTokenResult {
  ok: boolean;
  userId?: number;
  mealId?: number;
  reason?: string;
}

// Reads QR_HMAC_SECRET from the environment so the signing key is never hard-coded.
function getQrHmacSecret(): string {
  const secret = process.env.QR_HMAC_SECRET;
  if (!secret) {
    throw new Error("QR_HMAC_SECRET environment variable is not set");
  }
  return secret;
}

// Computes the 30-second time window index from a UTC millisecond timestamp.
export function getQrWindow(nowMs: number = Date.now()): number {
  return Math.floor(nowMs / QR_WINDOW_MS);
}

// Computes the base64url HMAC-SHA256 signature for a QR payload string.
function signPayload(payload: string): string {
  return crypto
    .createHmac("sha256", getQrHmacSecret())
    .update(payload)
    .digest("base64url");
}

// Generates a rotating QR token of the form `${userId}.${mealId}.${window}.${signature}`.
export function generateQrToken(
  userId: number,
  mealId: number,
  nowMs: number = Date.now()
): string {
  const window = getQrWindow(nowMs);
  const payload = `${userId}.${mealId}.${window}`;
  const signature = signPayload(payload);
  return `${payload}.${signature}`;
}

// Verifies a QR token's HMAC signature with timingSafeEqual and checks that its
// 30-second window is within +/- 1 window of nowMs to tolerate small clock skew.
export function verifyToken(
  token: string,
  nowMs: number = Date.now()
): VerifyTokenResult {
  if (!token || typeof token !== "string") {
    return { ok: false, reason: "Missing token" };
  }

  const parts = token.split(".");
  if (parts.length !== 4) {
    return { ok: false, reason: "Malformed token" };
  }

  const [userIdText, mealIdText, windowText, providedSignature] = parts;
  const userId = Number(userIdText);
  const mealId = Number(mealIdText);
  const tokenWindow = Number(windowText);

  if (
    !Number.isInteger(userId) ||
    userId <= 0 ||
    !Number.isInteger(mealId) ||
    mealId <= 0 ||
    !Number.isInteger(tokenWindow) ||
    tokenWindow < 0
  ) {
    return { ok: false, reason: "Invalid token payload" };
  }

  const payload = `${userId}.${mealId}.${tokenWindow}`;
  const expectedSignature = signPayload(payload);

  const providedBuffer = Buffer.from(providedSignature, "utf8");
  const expectedBuffer = Buffer.from(expectedSignature, "utf8");

  // timingSafeEqual requires equal-length buffers to prevent length-based timing leaks.
  if (providedBuffer.length !== expectedBuffer.length) {
    return { ok: false, reason: "Invalid signature" };
  }

  if (!crypto.timingSafeEqual(providedBuffer, expectedBuffer)) {
    return { ok: false, reason: "Invalid signature" };
  }

  const currentWindow = getQrWindow(nowMs);
  if (Math.abs(tokenWindow - currentWindow) > 1) {
    return { ok: false, reason: "Token expired" };
  }

  return { ok: true, userId, mealId };
}

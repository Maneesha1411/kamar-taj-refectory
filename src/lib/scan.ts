import {
  BookingStatus,
  DietaryPreference,
  MealState,
} from "@/generated/prisma/client";
import { publishAdminLiveEvent } from "@/lib/liveEvents";
import { prisma } from "@/lib/prisma";
import { verifyToken } from "@/lib/qr";

const OFFLINE_SYNC_MAX_AGE_MS = 2 * 60 * 60 * 1000; // 2 hours

export type ScanOutcome =
  | {
      ok: true;
      status: "OK";
      studentName: string;
      dietaryPreference: DietaryPreference;
      redemptionId: number;
      scannedAtIso: string;
      processingMs: number;
    }
  | {
      ok: false;
      status: "INVALID" | "NOT_ELIGIBLE" | "ALREADY USED";
      reason: string;
      httpStatus: number;
      processingMs: number;
    };

export interface OfflineScanItem {
  token: string;
  scannedAtMs: number;
}

export interface OfflineSyncItemResult {
  token: string;
  scannedAtMs: number;
  ok: boolean;
  status: "OK" | "ALREADY USED" | "INVALID" | "NOT_ELIGIBLE";
  reason?: string;
  studentName?: string;
  dietaryPreference?: DietaryPreference;
}

export interface OfflineSyncResponse {
  results: OfflineSyncItemResult[];
  summary: {
    total: number;
    ok: number;
    alreadyUsed: number;
    rejected: number;
  };
}

// Verifies a QR token against verifyAtMs and atomically inserts a single Redemption
// using the UNIQUE constraint on Redemption.bookingId + INSERT IGNORE.
async function redeemTokenAtTime(
  token: string,
  staffUserId: number,
  verifyAtMs: number,
  recordedScannedAt: Date
): Promise<ScanOutcome> {
  const startedAtMs = Date.now();

  // 1. Verify the rotating HMAC-SHA256 QR token against the scan timestamp's window.
  const tokenResult = verifyToken(token, verifyAtMs);
  if (!tokenResult.ok || !tokenResult.userId || !tokenResult.mealId) {
    return {
      ok: false,
      status: "INVALID",
      reason: tokenResult.reason ?? "Invalid token",
      httpStatus: 400,
      processingMs: Date.now() - startedAtMs,
    };
  }

  // 2. Find the booking and check that the student opted in and the meal is SERVING.
  const booking = await prisma.booking.findUnique({
    where: {
      userId_mealId: {
        userId: tokenResult.userId,
        mealId: tokenResult.mealId,
      },
    },
    include: {
      user: {
        select: {
          name: true,
          dietaryPreference: true,
        },
      },
      meal: {
        select: {
          state: true,
          type: true,
        },
      },
    },
  });

  if (!booking || booking.status !== BookingStatus.OPTED_IN) {
    return {
      ok: false,
      status: "NOT_ELIGIBLE",
      reason: "Student is not opted in for this meal",
      httpStatus: 409,
      processingMs: Date.now() - startedAtMs,
    };
  }

  if (booking.meal.state !== MealState.SERVING) {
    return {
      ok: false,
      status: "NOT_ELIGIBLE",
      reason: "Meal is not currently serving",
      httpStatus: 409,
      processingMs: Date.now() - startedAtMs,
    };
  }

  // 3. Atomically attempt to insert the single allowed Redemption row for this booking.
  const affectedRows = await prisma.$executeRaw`
    INSERT IGNORE INTO \`Redemption\` (\`bookingId\`, \`scannedById\`, \`scannedAt\`)
    VALUES (${booking.id}, ${staffUserId}, ${recordedScannedAt})
  `;

  if (affectedRows === 0) {
    return {
      ok: false,
      status: "ALREADY USED",
      reason: "ALREADY USED",
      httpStatus: 409,
      processingMs: Date.now() - startedAtMs,
    };
  }

  const redemption = await prisma.redemption.findUnique({
    where: { bookingId: booking.id },
    select: { id: true, scannedAt: true },
  });

  publishAdminLiveEvent({
    type: "scan",
    mealId: booking.mealId,
    mealType: booking.meal.type,
    studentName: booking.user.name,
  });

  return {
    ok: true,
    status: "OK",
    studentName: booking.user.name,
    dietaryPreference: booking.user.dietaryPreference,
    redemptionId: redemption?.id ?? 0,
    scannedAtIso: (redemption?.scannedAt ?? recordedScannedAt).toISOString(),
    processingMs: Date.now() - startedAtMs,
  };
}

// Verifies and redeems a live QR scan using the current server clock.
export async function scanMealToken(
  token: string,
  staffUserId: number
): Promise<ScanOutcome> {
  const now = new Date();
  return redeemTokenAtTime(token, staffUserId, now.getTime(), now);
}

// Verifies and redeems a batch of offline-queued scans against each item's scan timestamp,
// rejecting timestamps in the future or older than 2 hours.
export async function syncOfflineScans(
  items: OfflineScanItem[],
  staffUserId: number,
  nowMs: number = Date.now()
): Promise<OfflineSyncResponse> {
  const results: OfflineSyncItemResult[] = [];
  let okCount = 0;
  let alreadyUsedCount = 0;
  let rejectedCount = 0;

  for (const item of items) {
    if (item.scannedAtMs > nowMs) {
      rejectedCount += 1;
      results.push({
        token: item.token,
        scannedAtMs: item.scannedAtMs,
        ok: false,
        status: "INVALID",
        reason: "Scan timestamp is in the future",
      });
      continue;
    }

    if (item.scannedAtMs < nowMs - OFFLINE_SYNC_MAX_AGE_MS) {
      rejectedCount += 1;
      results.push({
        token: item.token,
        scannedAtMs: item.scannedAtMs,
        ok: false,
        status: "INVALID",
        reason: "Scan timestamp is older than 2 hours",
      });
      continue;
    }

    const outcome = await redeemTokenAtTime(
      item.token,
      staffUserId,
      item.scannedAtMs,
      new Date(item.scannedAtMs)
    );

    if (outcome.ok) {
      okCount += 1;
      results.push({
        token: item.token,
        scannedAtMs: item.scannedAtMs,
        ok: true,
        status: "OK",
        studentName: outcome.studentName,
        dietaryPreference: outcome.dietaryPreference,
      });
    } else if (outcome.status === "ALREADY USED") {
      alreadyUsedCount += 1;
      results.push({
        token: item.token,
        scannedAtMs: item.scannedAtMs,
        ok: false,
        status: "ALREADY USED",
        reason: outcome.reason,
      });
    } else {
      rejectedCount += 1;
      results.push({
        token: item.token,
        scannedAtMs: item.scannedAtMs,
        ok: false,
        status: outcome.status,
        reason: outcome.reason,
      });
    }
  }

  return {
    results,
    summary: {
      total: items.length,
      ok: okCount,
      alreadyUsed: alreadyUsedCount,
      rejected: rejectedCount,
    },
  };
}

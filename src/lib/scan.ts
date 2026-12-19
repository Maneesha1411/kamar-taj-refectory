import {
  BookingStatus,
  DietaryPreference,
  MealState,
} from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { verifyToken } from "@/lib/qr";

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

// Verifies a student's QR token and atomically records a single meal redemption.
//
// Why check-then-insert fails under concurrency:
//   If two staff scanners call findFirst() at the same time before either has inserted,
//   both see "no redemption yet" and both proceed to INSERT, creating duplicate redemptions.
//
// Why a UNIQUE constraint on Redemption.bookingId + INSERT IGNORE fixes it:
//   MySQL enforces the unique index atomically inside the storage engine. When 20
//   concurrent requests run INSERT IGNORE for the same bookingId, the database
//   guarantees that exactly one insert wins (affectedRows = 1) and all others are
//   ignored without error (affectedRows = 0 -> "ALREADY USED").
export async function scanMealToken(
  token: string,
  staffUserId: number
): Promise<ScanOutcome> {
  const startedAtMs = Date.now();

  // 1. Verify the rotating HMAC-SHA256 QR token.
  const tokenResult = verifyToken(token);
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
    VALUES (${booking.id}, ${staffUserId}, UTC_TIMESTAMP(3))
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

  return {
    ok: true,
    status: "OK",
    studentName: booking.user.name,
    dietaryPreference: booking.user.dietaryPreference,
    redemptionId: redemption?.id ?? 0,
    scannedAtIso: (redemption?.scannedAt ?? new Date()).toISOString(),
    processingMs: Date.now() - startedAtMs,
  };
}

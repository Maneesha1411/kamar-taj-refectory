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

// Verifies a student's QR token and records a meal redemption on behalf of a staff member.
// Intentionally uses a naive check-then-insert (findFirst + create) without a transaction
// or unique constraint so a concurrent double-scan race condition can be demonstrated later.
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

  // 3. Naive check-then-insert gap: check if a Redemption already exists (findFirst).
  const existingRedemption = await prisma.redemption.findFirst({
    where: { bookingId: booking.id },
    select: { id: true },
  });

  if (existingRedemption) {
    return {
      ok: false,
      status: "ALREADY USED",
      reason: "ALREADY USED",
      httpStatus: 409,
      processingMs: Date.now() - startedAtMs,
    };
  }

  // 4. Create the Redemption row if none was found above.
  const redemption = await prisma.redemption.create({
    data: {
      bookingId: booking.id,
      scannedById: staffUserId,
    },
    select: {
      id: true,
      scannedAt: true,
    },
  });

  return {
    ok: true,
    status: "OK",
    studentName: booking.user.name,
    dietaryPreference: booking.user.dietaryPreference,
    redemptionId: redemption.id,
    scannedAtIso: redemption.scannedAt.toISOString(),
    processingMs: Date.now() - startedAtMs,
  };
}

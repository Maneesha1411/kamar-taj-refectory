import "dotenv/config";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  BookingStatus,
  DietaryPreference,
  MealState,
  MealType,
  Role,
} from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { generateQrToken } from "@/lib/qr";
import { scanMealToken } from "@/lib/scan";

describe("Double-scan race condition test", () => {
  const runId = Date.now();
  let studentId = 0;
  let staffId = 0;
  let mealId = 0;
  let bookingId = 0;

  beforeAll(async () => {
    const student = await prisma.user.create({
      data: {
        name: "Race Test Student",
        email: `race-student-${runId}@kamartaj.edu`,
        passwordHash: "not-used-in-test",
        role: Role.STUDENT,
        dietaryPreference: DietaryPreference.VEG,
      },
    });
    studentId = student.id;

    const staff = await prisma.user.create({
      data: {
        name: "Race Test Staff",
        email: `race-staff-${runId}@kamartaj.edu`,
        passwordHash: "not-used-in-test",
        role: Role.STAFF,
        dietaryPreference: DietaryPreference.VEG,
      },
    });
    staffId = staff.id;

    const nowMs = Date.now();
    // Pick a unique far-future date so this test never collides with seeded meals.
    const uniqueDay = (runId % 28) + 1;
    const uniqueMonth = Math.floor(runId / 28) % 12;
    const meal = await prisma.meal.create({
      data: {
        date: new Date(Date.UTC(2099, uniqueMonth, uniqueDay)),
        type: MealType.DINNER,
        cutoffAt: new Date(nowMs - 60_000),
        serveStartAt: new Date(nowMs - 60_000),
        serveEndAt: new Date(nowMs + 2 * 60 * 60 * 1000),
        state: MealState.SERVING,
        pricePaise: 7000,
      },
    });
    mealId = meal.id;

    const booking = await prisma.booking.create({
      data: {
        userId: studentId,
        mealId,
        status: BookingStatus.OPTED_IN,
      },
    });
    bookingId = booking.id;
  });

  afterAll(async () => {
    if (bookingId > 0) {
      await prisma.redemption.deleteMany({ where: { bookingId } });
      await prisma.booking.deleteMany({ where: { id: bookingId } });
    }
    if (mealId > 0) {
      await prisma.meal.deleteMany({ where: { id: mealId } });
    }
    const userIds = [studentId, staffId].filter((id) => id > 0);
    if (userIds.length > 0) {
      await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    }
    await prisma.$disconnect();
  });

  it("allows only 1 redemption when 20 concurrent scans arrive at the same time", async () => {
    const token = generateQrToken(studentId, mealId);

    const scanPromises = Array.from({ length: 20 }, () =>
      scanMealToken(token, staffId)
    );
    const outcomes = await Promise.all(scanPromises);

    const okCount = outcomes.filter((outcome) => outcome.ok).length;
    const redemptionCount = await prisma.redemption.count({
      where: { bookingId },
    });

    console.log(
      `RACE TEST -> OK responses: ${okCount}, Redemption rows: ${redemptionCount}`
    );

    expect(okCount).toBe(1);
    expect(redemptionCount).toBe(1);
  });
});

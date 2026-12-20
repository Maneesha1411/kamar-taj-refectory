import "dotenv/config";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  BookingStatus,
  DietaryPreference,
  MealState,
  MealType,
  Role,
} from "@/generated/prisma/client";
import { toggleBookingBeforeCutoff } from "@/lib/bookings";
import { advanceMealStates } from "@/lib/mealState";
import { prisma } from "@/lib/prisma";
import { generateQrToken, QR_WINDOW_MS, verifyToken } from "@/lib/qr";

vi.mock("@/lib/auth", () => ({
  requireRole: vi.fn().mockResolvedValue({
    user: { id: 1, role: "ADMIN" },
    errorResponse: null,
  }),
}));

describe("Cutoff, concurrency, idempotency, QR window, and admin validation", () => {
  const runId = Date.now();
  let student1Id = 0;
  let student2Id = 0;
  let futureMealId = 0;
  let pastMealId = 0;
  let lockTestMealId = 0;

  beforeAll(async () => {
    const s1 = await prisma.user.create({
      data: {
        name: "Cutoff Test Student 1",
        email: `cutoff-s1-${runId}@kamartaj.edu`,
        passwordHash: "not-used-in-test",
        role: Role.STUDENT,
        dietaryPreference: DietaryPreference.VEG,
      },
    });
    student1Id = s1.id;

    const s2 = await prisma.user.create({
      data: {
        name: "Cutoff Test Student 2",
        email: `cutoff-s2-${runId}@kamartaj.edu`,
        passwordHash: "not-used-in-test",
        role: Role.STUDENT,
        dietaryPreference: DietaryPreference.NON_VEG,
      },
    });
    student2Id = s2.id;

    const nowMs = Date.now();
    const baseDay = ((runId + 7) % 25) + 1;
    const baseMonth = Math.floor((runId + 7) / 25) % 12;

    const futureMeal = await prisma.meal.create({
      data: {
        date: new Date(Date.UTC(2097, baseMonth, baseDay)),
        type: MealType.BREAKFAST,
        cutoffAt: new Date(nowMs + 60_000),
        serveStartAt: new Date(nowMs + 120_000),
        serveEndAt: new Date(nowMs + 3600_000),
        state: MealState.OPEN,
        pricePaise: 4000,
      },
    });
    futureMealId = futureMeal.id;

    const pastMeal = await prisma.meal.create({
      data: {
        date: new Date(Date.UTC(2097, baseMonth, baseDay)),
        type: MealType.LUNCH,
        cutoffAt: new Date(nowMs - 1_000),
        serveStartAt: new Date(nowMs + 120_000),
        serveEndAt: new Date(nowMs + 3600_000),
        state: MealState.OPEN,
        pricePaise: 7000,
      },
    });
    pastMealId = pastMeal.id;

    const lockTestMeal = await prisma.meal.create({
      data: {
        date: new Date(Date.UTC(2097, baseMonth, baseDay)),
        type: MealType.DINNER,
        cutoffAt: new Date(nowMs - 5_000),
        serveStartAt: new Date(nowMs + 120_000),
        serveEndAt: new Date(nowMs + 3600_000),
        state: MealState.OPEN,
        pricePaise: 7000,
      },
    });
    lockTestMealId = lockTestMeal.id;

    await prisma.booking.createMany({
      data: [
        {
          userId: student1Id,
          mealId: lockTestMealId,
          status: BookingStatus.OPTED_IN,
        },
        {
          userId: student2Id,
          mealId: lockTestMealId,
          status: BookingStatus.OPTED_OUT,
        },
      ],
    });
  });

  afterAll(async () => {
    const mealIds = [futureMealId, pastMealId, lockTestMealId].filter(
      (id) => id > 0
    );
    if (mealIds.length > 0) {
      await prisma.ledgerEntry.deleteMany({
        where: { mealId: { in: mealIds } },
      });
      await prisma.booking.deleteMany({
        where: { mealId: { in: mealIds } },
      });
      await prisma.meal.deleteMany({
        where: { id: { in: mealIds } },
      });
    }

    const userIds = [student1Id, student2Id].filter((id) => id > 0);
    if (userIds.length > 0) {
      await prisma.user.deleteMany({
        where: { id: { in: userIds } },
      });
    }
    await prisma.$disconnect();
  });

  it("allows toggling 60s before cutoff and rejects 1s after cutoff", async () => {
    const futureResult = await toggleBookingBeforeCutoff(
      student1Id,
      futureMealId,
      BookingStatus.OPTED_IN
    );
    const pastResult = await toggleBookingBeforeCutoff(
      student1Id,
      pastMealId,
      BookingStatus.OPTED_IN
    );

    expect(futureResult).toBe(true);
    expect(pastResult).toBe(false);
  });

  it("leaves exactly one Booking row under 20 concurrent toggles", async () => {
    const toggles = Array.from({ length: 20 }, (_, index) =>
      toggleBookingBeforeCutoff(
        student2Id,
        futureMealId,
        index % 2 === 0 ? BookingStatus.OPTED_IN : BookingStatus.OPTED_OUT
      )
    );

    await Promise.all(toggles);

    const rowCount = await prisma.booking.count({
      where: {
        userId: student2Id,
        mealId: futureMealId,
      },
    });
    expect(rowCount).toBe(1);
  });

  it("creates ledger entries only once when advanceMealStates() runs twice", async () => {
    await advanceMealStates();
    const countAfterFirst = await prisma.ledgerEntry.count({
      where: { mealId: lockTestMealId },
    });

    await advanceMealStates();
    const countAfterSecond = await prisma.ledgerEntry.count({
      where: { mealId: lockTestMealId },
    });

    expect(countAfterFirst).toBe(2); // 1 MEAL_CHARGE + 1 REBATE
    expect(countAfterSecond).toBe(2);
  });

  it("rejects a QR token from 2 windows ago and accepts one from 1 window ago", () => {
    process.env.QR_HMAC_SECRET = "vitest-cutoff-qr-secret";
    const nowMs = 1_700_000_060_000;

    const oneWindowAgoToken = generateQrToken(7, 12, nowMs - QR_WINDOW_MS);
    const twoWindowsAgoToken = generateQrToken(
      7,
      12,
      nowMs - 2 * QR_WINDOW_MS
    );

    expect(verifyToken(oneWindowAgoToken, nowMs).ok).toBe(true);
    expect(verifyToken(twoWindowsAgoToken, nowMs)).toEqual({
      ok: false,
      reason: "Token expired",
    });
  });

  it("rejects admin meal creation when cutoff is after serve start", async () => {
    const { POST } = await import("@/app/api/admin/meals/route");

    const request = new Request("http://localhost/api/admin/meals", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        date: "2097-02-01",
        type: "LUNCH",
        cutoffIst: "2097-02-01T13:00",
        serveStartIst: "2097-02-01T12:30",
        serveEndIst: "2097-02-01T14:30",
        pricePaise: 7000,
      }),
    });

    const response = await POST(request);
    const body = (await response.json()) as { error?: string };

    expect(response.status).toBe(400);
    expect(body.error).toContain("cutoff < serve start < serve end");
  });
});

import "dotenv/config";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  BookingStatus,
  DietaryPreference,
  MealState,
  MealType,
  Role,
} from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { generateQrToken, QR_WINDOW_MS } from "@/lib/qr";
import { syncOfflineScans } from "@/lib/scan";

describe("Offline scan sync logic", () => {
  const runId = Date.now();
  let studentId = 0;
  let staffId = 0;
  let mealId = 0;
  let bookingId = 0;

  beforeAll(async () => {
    const student = await prisma.user.create({
      data: {
        name: "Sync Test Student",
        email: `sync-student-${runId}@kamartaj.edu`,
        passwordHash: "not-used-in-test",
        role: Role.STUDENT,
        dietaryPreference: DietaryPreference.VEG,
      },
    });
    studentId = student.id;

    const staff = await prisma.user.create({
      data: {
        name: "Sync Test Staff",
        email: `sync-staff-${runId}@kamartaj.edu`,
        passwordHash: "not-used-in-test",
        role: Role.STAFF,
        dietaryPreference: DietaryPreference.VEG,
      },
    });
    staffId = staff.id;

    const nowMs = Date.now();
    const uniqueDay = ((runId + 3) % 28) + 1;
    const uniqueMonth = Math.floor((runId + 3) / 28) % 12;
    const meal = await prisma.meal.create({
      data: {
        date: new Date(Date.UTC(2098, uniqueMonth, uniqueDay)),
        type: MealType.LUNCH,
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

  beforeEach(async () => {
    if (bookingId > 0) {
      await prisma.redemption.deleteMany({ where: { bookingId } });
    }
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

  it("accepts a valid offline scan from within the last 2 hours", async () => {
    const nowMs = 1_700_000_600_000;
    const scannedAtMs = nowMs - 5 * 60 * 1000;
    const token = generateQrToken(studentId, mealId, scannedAtMs);

    const response = await syncOfflineScans(
      [{ token, scannedAtMs }],
      staffId,
      nowMs
    );

    expect(response.summary).toEqual({
      total: 1,
      ok: 1,
      alreadyUsed: 0,
      rejected: 0,
    });
    expect(response.results[0]?.status).toBe("OK");
  });

  it("rejects an expired token whose window does not match scannedAtMs", async () => {
    const nowMs = 1_700_000_600_000;
    const scannedAtMs = nowMs - 5 * 60 * 1000;
    const expiredToken = generateQrToken(
      studentId,
      mealId,
      scannedAtMs - 2 * QR_WINDOW_MS
    );

    const response = await syncOfflineScans(
      [{ token: expiredToken, scannedAtMs }],
      staffId,
      nowMs
    );

    expect(response.summary).toEqual({
      total: 1,
      ok: 0,
      alreadyUsed: 0,
      rejected: 1,
    });
    expect(response.results[0]?.reason).toBe("Token expired");
  });

  it("marks duplicate scans in the same sync batch as ALREADY USED", async () => {
    const nowMs = 1_700_000_600_000;
    const scannedAtMs = nowMs - 60_000;
    const token = generateQrToken(studentId, mealId, scannedAtMs);

    const response = await syncOfflineScans(
      [
        { token, scannedAtMs },
        { token, scannedAtMs: scannedAtMs + 1000 },
      ],
      staffId,
      nowMs
    );

    expect(response.summary).toEqual({
      total: 2,
      ok: 1,
      alreadyUsed: 1,
      rejected: 0,
    });
    expect(response.results[0]?.status).toBe("OK");
    expect(response.results[1]?.status).toBe("ALREADY USED");
  });

  it("rejects future timestamps and timestamps older than 2 hours", async () => {
    const nowMs = 1_700_000_600_000;
    const futureMs = nowMs + 60_000;
    const tooOldMs = nowMs - 2 * 60 * 60 * 1000 - 1000;

    const response = await syncOfflineScans(
      [
        {
          token: generateQrToken(studentId, mealId, futureMs),
          scannedAtMs: futureMs,
        },
        {
          token: generateQrToken(studentId, mealId, tooOldMs),
          scannedAtMs: tooOldMs,
        },
      ],
      staffId,
      nowMs
    );

    expect(response.summary).toEqual({
      total: 2,
      ok: 0,
      alreadyUsed: 0,
      rejected: 2,
    });
    expect(response.results[0]?.reason).toBe("Scan timestamp is in the future");
    expect(response.results[1]?.reason).toBe(
      "Scan timestamp is older than 2 hours"
    );
  });
});

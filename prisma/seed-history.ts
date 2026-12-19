import "dotenv/config";
import { PrismaMariaDb } from "@prisma/adapter-mariadb";
import {
  BookingStatus,
  MealState,
  MealType,
  PrismaClient,
  Role,
} from "../src/generated/prisma/client";

const IST_OFFSET_MINUTES = 330;

// Creates a PrismaClient using the MariaDB adapter for this dev-only history script.
function createHistoryPrismaClient(): PrismaClient {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    throw new Error("DATABASE_URL environment variable is not set");
  }
  const adapter = new PrismaMariaDb(connectionString);
  return new PrismaClient({ adapter });
}

// Converts an IST wall-clock date/time into a UTC Date.
function istToUtc(
  year: number,
  monthIndex: number,
  day: number,
  hourIst: number,
  minuteIst: number
): Date {
  const utcMsIfIstWereUtc = Date.UTC(year, monthIndex, day, hourIst, minuteIst, 0, 0);
  return new Date(utcMsIfIstWereUtc - IST_OFFSET_MINUTES * 60 * 1000);
}

// Seeds 14 days of CLOSED historical meals, bookings, and redemptions before the
// earliest non-CLOSED meal so charts and no-show forecasts have realistic demo data.
async function main(): Promise<void> {
  if (process.env.NODE_ENV === "production") {
    console.error("Refusing to run seed:history in production.");
    process.exit(1);
  }

  const prisma = createHistoryPrismaClient();
  try {
    const students = await prisma.user.findMany({
      where: { role: Role.STUDENT },
      orderBy: { id: "asc" },
      select: { id: true },
    });

    const staffUser = await prisma.user.findFirst({
      where: { role: Role.STAFF },
      orderBy: { id: "asc" },
      select: { id: true },
    });

    if (students.length === 0 || !staffUser) {
      throw new Error("Seeded students and staff are required. Run npx prisma db seed first.");
    }

    // Anchor on the earliest non-CLOSED meal so re-running this script targets the same 14 days.
    const earliestActiveMeal = await prisma.meal.findFirst({
      where: { state: { not: MealState.CLOSED } },
      orderBy: { date: "asc" },
      select: { date: true },
    });

    const istNow = new Date(Date.now() + IST_OFFSET_MINUTES * 60 * 1000);
    const fallbackTodayUtc = new Date(
      Date.UTC(istNow.getUTCFullYear(), istNow.getUTCMonth(), istNow.getUTCDate())
    );
    const anchorDate = earliestActiveMeal ? earliestActiveMeal.date : fallbackTodayUtc;
    const anchorYear = anchorDate.getUTCFullYear();
    const anchorMonth = anchorDate.getUTCMonth();
    const anchorDay = anchorDate.getUTCDate();

    let mealCount = 0;
    let bookingCount = 0;
    let redemptionCount = 0;

    for (let daysBack = 1; daysBack <= 14; daysBack++) {
      const mealDate = new Date(Date.UTC(anchorYear, anchorMonth, anchorDay - daysBack));
      const year = mealDate.getUTCFullYear();
      const month = mealDate.getUTCMonth();
      const day = mealDate.getUTCDate();

      const dayMeals = [
        {
          type: MealType.BREAKFAST,
          cutoffAt: istToUtc(year, month, day - 1, 22, 0),
          serveStartAt: istToUtc(year, month, day, 7, 30),
          serveEndAt: istToUtc(year, month, day, 9, 30),
          pricePaise: 4000,
        },
        {
          type: MealType.LUNCH,
          cutoffAt: istToUtc(year, month, day, 9, 0),
          serveStartAt: istToUtc(year, month, day, 12, 30),
          serveEndAt: istToUtc(year, month, day, 14, 30),
          pricePaise: 7000,
        },
        {
          type: MealType.DINNER,
          cutoffAt: istToUtc(year, month, day, 15, 0),
          serveStartAt: istToUtc(year, month, day, 19, 30),
          serveEndAt: istToUtc(year, month, day, 21, 30),
          pricePaise: 7000,
        },
      ];

      for (const spec of dayMeals) {
        const meal = await prisma.meal.upsert({
          where: {
            date_type: {
              date: mealDate,
              type: spec.type,
            },
          },
          update: {
            cutoffAt: spec.cutoffAt,
            serveStartAt: spec.serveStartAt,
            serveEndAt: spec.serveEndAt,
            state: MealState.CLOSED,
            pricePaise: spec.pricePaise,
            plannedPortions: students.length,
          },
          create: {
            date: mealDate,
            type: spec.type,
            cutoffAt: spec.cutoffAt,
            serveStartAt: spec.serveStartAt,
            serveEndAt: spec.serveEndAt,
            state: MealState.CLOSED,
            pricePaise: spec.pricePaise,
            plannedPortions: students.length,
          },
        });
        mealCount += 1;

        for (let i = 0; i < students.length; i++) {
          const student = students[i];
          const deterministicScore = (daysBack * 7 + i * 3 + spec.type.length) % 10;

          // ~20% opt-out, ~80% opt-in; among opt-ins, ~10-20% no-show depending on meal type.
          const isOptedIn = deterministicScore >= 2;
          const status = isOptedIn
            ? BookingStatus.OPTED_IN
            : BookingStatus.OPTED_OUT;

          const booking = await prisma.booking.upsert({
            where: {
              userId_mealId: {
                userId: student.id,
                mealId: meal.id,
              },
            },
            update: { status },
            create: {
              userId: student.id,
              mealId: meal.id,
              status,
            },
          });
          bookingCount += 1;

          const noShowThreshold =
            spec.type === MealType.BREAKFAST
              ? 4
              : spec.type === MealType.DINNER
                ? 3
                : 3;

          if (isOptedIn && deterministicScore >= noShowThreshold) {
            await prisma.redemption.upsert({
              where: { bookingId: booking.id },
              update: {},
              create: {
                bookingId: booking.id,
                scannedById: staffUser.id,
                scannedAt: spec.serveStartAt,
              },
            });
            redemptionCount += 1;
          }
        }
      }
    }

    console.log(
      `seed:history completed: ${mealCount} CLOSED meals, ${bookingCount} bookings, ${redemptionCount} redemptions.`
    );

    // Compute the actual no-show rate per meal type from the last 14 CLOSED meals.
    const noShowRateByType: Record<MealType, number> = {
      BREAKFAST: 0,
      LUNCH: 0,
      DINNER: 0,
    };
    for (const mealType of [MealType.BREAKFAST, MealType.LUNCH, MealType.DINNER]) {
      const closedForType = await prisma.meal.findMany({
        where: { type: mealType, state: MealState.CLOSED },
        orderBy: { date: "desc" },
        take: 14,
        include: {
          bookings: {
            where: { status: BookingStatus.OPTED_IN },
            select: { redemption: { select: { id: true } } },
          },
        },
      });
      const valid = closedForType.filter((m) => m.bookings.length > 0);
      if (valid.length > 0) {
        const sumRates = valid.reduce((acc, m) => {
          const opted = m.bookings.length;
          const redeemed = m.bookings.filter((b) => b.redemption !== null).length;
          return acc + (opted - redeemed) / opted;
        }, 0);
        noShowRateByType[mealType] = sumRates / valid.length;
      }
    }

    // Opt in 60-90% of students for upcoming OPEN meals and set plannedPortions
    // within +-10% of forecast for most meals, with ~1 in 4 over-planned by +30%.
    const upcomingOpenMeals = await prisma.meal.findMany({
      where: {
        state: MealState.OPEN,
        date: { gte: fallbackTodayUtc },
      },
      orderBy: [{ date: "asc" }, { type: "asc" }],
      select: { id: true, type: true },
    });

    let upcomingMealUpdates = 0;
    let upcomingBookings = 0;

    for (let mealIdx = 0; mealIdx < upcomingOpenMeals.length; mealIdx++) {
      const meal = upcomingOpenMeals[mealIdx];
      const targetPercent = 60 + ((mealIdx * 10 + meal.type.length * 10) % 40);
      const targetCount = Math.max(
        1,
        Math.round((students.length * targetPercent) / 100)
      );

      for (let i = 0; i < students.length; i++) {
        const status =
          i < targetCount ? BookingStatus.OPTED_IN : BookingStatus.OPTED_OUT;
        await prisma.booking.upsert({
          where: {
            userId_mealId: {
              userId: students[i].id,
              mealId: meal.id,
            },
          },
          update: { status },
          create: {
            userId: students[i].id,
            mealId: meal.id,
            status,
          },
        });
        upcomingBookings += 1;
      }

      const forecast = Math.round(targetCount * (1 - noShowRateByType[meal.type]));
      // Roughly 1 in 4 meals is over-planned by 30% (triggers surplus risk);
      // the rest stay within +-10% of forecast.
      const isOverPlanned = mealIdx % 4 === 1;
      const multiplier = isOverPlanned
        ? 1.35
        : mealIdx % 2 === 0
          ? 1.05
          : 0.95;
      const plannedPortions = Math.max(1, Math.round(forecast * multiplier));

      await prisma.meal.update({
        where: { id: meal.id },
        data: { plannedPortions },
      });
      upcomingMealUpdates += 1;
    }

    console.log(
      `seed:history upcoming OPEN meals updated: ${upcomingMealUpdates} meals, ${upcomingBookings} bookings.`
    );
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error) => {
  console.error("seed:history failed:", error);
  process.exit(1);
});

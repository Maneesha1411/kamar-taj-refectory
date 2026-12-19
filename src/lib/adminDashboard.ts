import { BookingStatus, MealState, MealType } from "@/generated/prisma/client";
import {
  computeHeadcountForecast,
  computeNoShowRate,
  MealHistorySample,
  NoShowStats,
} from "@/lib/forecast";
import { prisma } from "@/lib/prisma";

const IST_OFFSET_MINUTES = 330;

export interface AdminMealSummary {
  id: number;
  dateIso: string;
  type: MealType;
  state: MealState;
  cutoffAtIso: string;
  serveStartAtIso: string;
  serveEndAtIso: string;
  pricePaise: number;
  plannedPortions: number;
  optedInCount: number;
  redeemedCount: number;
  noShowRate: number;
  hasHistory: boolean;
  forecastHeadcount: number;
}

export interface AdminDashboardData {
  todayDateIso: string;
  todaysMeals: AdminMealSummary[];
  upcomingMeals: AdminMealSummary[];
  allMeals: AdminMealSummary[];
}

// Loads no-show statistics for a single MealType from its last 14 CLOSED meals.
async function getNoShowStatsForType(mealType: MealType): Promise<NoShowStats> {
  const closedMeals = await prisma.meal.findMany({
    where: {
      type: mealType,
      state: MealState.CLOSED,
    },
    orderBy: [{ date: "desc" }],
    take: 14,
    include: {
      bookings: {
        where: { status: BookingStatus.OPTED_IN },
        select: {
          id: true,
          redemption: {
            select: { id: true },
          },
        },
      },
    },
  });

  const samples: MealHistorySample[] = closedMeals.map((meal) => {
    const optedIn = meal.bookings.length;
    const redeemed = meal.bookings.filter((b) => b.redemption !== null).length;
    return { optedIn, redeemed };
  });

  return computeNoShowRate(samples);
}

// Loads today's meals and upcoming meals with opted-in counts, redeemed counts, and forecasts.
export async function getAdminDashboardData(): Promise<AdminDashboardData> {
  const istNow = new Date(Date.now() + IST_OFFSET_MINUTES * 60 * 1000);
  const todayDate = new Date(
    Date.UTC(istNow.getUTCFullYear(), istNow.getUTCMonth(), istNow.getUTCDate())
  );
  const todayDateIso = todayDate.toISOString().slice(0, 10);

  const [breakfastStats, lunchStats, dinnerStats] = await Promise.all([
    getNoShowStatsForType(MealType.BREAKFAST),
    getNoShowStatsForType(MealType.LUNCH),
    getNoShowStatsForType(MealType.DINNER),
  ]);

  const statsByType: Record<MealType, NoShowStats> = {
    BREAKFAST: breakfastStats,
    LUNCH: lunchStats,
    DINNER: dinnerStats,
  };

  const meals = await prisma.meal.findMany({
    include: {
      bookings: {
        where: { status: BookingStatus.OPTED_IN },
        select: {
          id: true,
          redemption: {
            select: { id: true },
          },
        },
      },
    },
    orderBy: [{ date: "asc" }, { type: "asc" }],
  });

  const summaries: AdminMealSummary[] = meals.map((meal) => {
    const optedInCount = meal.bookings.length;
    const redeemedCount = meal.bookings.filter(
      (b) => b.redemption !== null
    ).length;
    const stats = statsByType[meal.type];
    const forecastHeadcount = computeHeadcountForecast(
      optedInCount,
      stats.noShowRate
    );

    return {
      id: meal.id,
      dateIso: meal.date.toISOString().slice(0, 10),
      type: meal.type,
      state: meal.state,
      cutoffAtIso: meal.cutoffAt.toISOString(),
      serveStartAtIso: meal.serveStartAt.toISOString(),
      serveEndAtIso: meal.serveEndAt.toISOString(),
      pricePaise: meal.pricePaise,
      plannedPortions: meal.plannedPortions,
      optedInCount,
      redeemedCount,
      noShowRate: stats.noShowRate,
      hasHistory: stats.hasHistory,
      forecastHeadcount,
    };
  });

  return {
    todayDateIso,
    todaysMeals: summaries.filter((meal) => meal.dateIso === todayDateIso),
    upcomingMeals: summaries.filter((meal) => meal.dateIso >= todayDateIso),
    allMeals: summaries,
  };
}

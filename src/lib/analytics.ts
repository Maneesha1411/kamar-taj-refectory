import { BookingStatus, MealState, MealType } from "@/generated/prisma/client";
import { computeHeadcountForecast, computeNoShowRate } from "@/lib/forecast";
import { prisma } from "@/lib/prisma";

const IST_OFFSET_MINUTES = 330;

export interface DailyProjectionPoint {
  dateIso: string;
  dateLabel: string;
  projected: number;
  consumed: number;
  wasted: number;
}

export interface MealTypeWastePoint {
  mealType: MealType;
  label: string;
  wastePercent: number;
  optedIn: number;
  redeemed: number;
}

export interface SurplusAlert {
  mealId: number;
  dateIso: string;
  type: MealType;
  plannedPortions: number;
  forecastHeadcount: number;
  belowPlanPercent: number;
}

export interface AnalyticsSummary {
  mealsServed: number;
  averageWastePercent: number;
  wastedMeals: number;
  estimatedWasteCostPaise: number;
  insightSentence: string;
}

export interface AdminAnalyticsData {
  summary: AnalyticsSummary;
  dailySeries: DailyProjectionPoint[];
  wasteByType: MealTypeWastePoint[];
  surplusAlerts: SurplusAlert[];
}

const MEAL_TYPE_LABELS: Record<MealType, string> = {
  BREAKFAST: "Breakfast",
  LUNCH: "Lunch",
  DINNER: "Dinner",
};

// Formats a YYYY-MM-DD date string into a short label like "6 Dec".
function formatShortDateLabel(dateIso: string): string {
  const date = new Date(`${dateIso}T00:00:00.000Z`);
  return new Intl.DateTimeFormat("en-IN", {
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  }).format(date);
}

// Builds a single plain-English insight sentence from the meal-type waste breakdown.
function buildInsightSentence(wasteByType: MealTypeWastePoint[]): string {
  const withData = wasteByType.filter((item) => item.optedIn > 0);
  if (withData.length === 0) {
    return "No closed meal history yet to generate waste insights.";
  }

  const sorted = [...withData].sort(
    (a, b) => b.wastePercent - a.wastePercent
  );
  const highest = sorted[0];
  const lowest = sorted[sorted.length - 1];

  if (highest.wastePercent === 0) {
    return "All meal types had 0% waste over the last 14 closed days.";
  }

  if (lowest && lowest.mealType !== highest.mealType && lowest.wastePercent > 0) {
    const ratio = highest.wastePercent / lowest.wastePercent;
    if (ratio >= 1.3) {
      const roundedRatio =
        ratio >= 1.75 ? `${Math.round(ratio)}×` : `${ratio.toFixed(1)}×`;
      return `${highest.label} has the highest waste (${highest.wastePercent}%), about ${roundedRatio} ${lowest.label.toLowerCase()}.`;
    }
  }

  return `${highest.label} has the highest waste (${highest.wastePercent}%) over the last 14 closed days.`;
}

// Aggregates the last 14 fully CLOSED days for charts, summary cards, and surplus alerts.
export async function getAdminAnalyticsData(): Promise<AdminAnalyticsData> {
  const istNow = new Date(Date.now() + IST_OFFSET_MINUTES * 60 * 1000);
  const todayDate = new Date(
    Date.UTC(istNow.getUTCFullYear(), istNow.getUTCMonth(), istNow.getUTCDate())
  );
  const todayDateIso = todayDate.toISOString().slice(0, 10);

  // Fetch recent past/current meals so we can exclude today and any incomplete days.
  const recentMeals = await prisma.meal.findMany({
    where: { date: { lte: todayDate } },
    orderBy: [{ date: "desc" }, { type: "asc" }],
    take: 90,
    include: {
      bookings: {
        where: { status: BookingStatus.OPTED_IN },
        select: {
          id: true,
          redemption: { select: { id: true } },
        },
      },
    },
  });

  // Group all fetched meals by calendar date to verify every meal on that day is CLOSED.
  const mealsByDate = new Map<string, typeof recentMeals>();
  for (const meal of recentMeals) {
    const dateIso = meal.date.toISOString().slice(0, 10);
    const list = mealsByDate.get(dateIso) ?? [];
    list.push(meal);
    mealsByDate.set(dateIso, list);
  }

  const closedDayEntries = Array.from(mealsByDate.entries())
    .filter(
      ([dateIso, meals]) =>
        dateIso < todayDateIso &&
        meals.length > 0 &&
        meals.every((meal) => meal.state === MealState.CLOSED)
    )
    .sort(([a], [b]) => a.localeCompare(b))
    .slice(-14);

  const dailySeries: DailyProjectionPoint[] = [];
  const typeTotals: Record<MealType, { optedIn: number; redeemed: number }> = {
    BREAKFAST: { optedIn: 0, redeemed: 0 },
    LUNCH: { optedIn: 0, redeemed: 0 },
    DINNER: { optedIn: 0, redeemed: 0 },
  };
  const historySamplesByType: Record<
    MealType,
    Array<{ optedIn: number; redeemed: number }>
  > = {
    BREAKFAST: [],
    LUNCH: [],
    DINNER: [],
  };

  let totalOptedIn = 0;
  let totalRedeemed = 0;
  let estimatedWasteCostPaise = 0;

  for (const [dateIso, meals] of closedDayEntries) {
    let dayProjected = 0;
    let dayConsumed = 0;

    for (const meal of meals) {
      const optedIn = meal.bookings.length;
      const redeemed = meal.bookings.filter((b) => b.redemption !== null).length;
      const wasted = Math.max(0, optedIn - redeemed);

      dayProjected += optedIn;
      dayConsumed += redeemed;
      totalOptedIn += optedIn;
      totalRedeemed += redeemed;
      estimatedWasteCostPaise += wasted * meal.pricePaise;

      typeTotals[meal.type].optedIn += optedIn;
      typeTotals[meal.type].redeemed += redeemed;
      historySamplesByType[meal.type].push({ optedIn, redeemed });
    }

    dailySeries.push({
      dateIso,
      dateLabel: formatShortDateLabel(dateIso),
      projected: dayProjected,
      consumed: dayConsumed,
      wasted: Math.max(0, dayProjected - dayConsumed),
    });
  }

  const mealTypes: MealType[] = [
    MealType.BREAKFAST,
    MealType.LUNCH,
    MealType.DINNER,
  ];
  const wasteByType: MealTypeWastePoint[] = mealTypes.map((mealType) => {
    const totals = typeTotals[mealType];
    const wastePercent =
      totals.optedIn > 0
        ? Number(
            (((totals.optedIn - totals.redeemed) / totals.optedIn) * 100).toFixed(
              1
            )
          )
        : 0;
    return {
      mealType,
      label: MEAL_TYPE_LABELS[mealType],
      wastePercent,
      optedIn: totals.optedIn,
      redeemed: totals.redeemed,
    };
  });

  const wastedMeals = Math.max(0, totalOptedIn - totalRedeemed);
  const averageWastePercent =
    totalOptedIn > 0
      ? Number(((wastedMeals / totalOptedIn) * 100).toFixed(1))
      : 0;

  const summary: AnalyticsSummary = {
    mealsServed: totalRedeemed,
    averageWastePercent,
    wastedMeals,
    estimatedWasteCostPaise,
    insightSentence: buildInsightSentence(wasteByType),
  };

  // Check upcoming non-CLOSED meals where forecast < plannedPortions * 0.85 (>15% below plan).
  const upcomingMeals = await prisma.meal.findMany({
    where: {
      date: { gte: todayDate },
      state: { not: MealState.CLOSED },
      plannedPortions: { gt: 0 },
    },
    include: {
      bookings: {
        where: { status: BookingStatus.OPTED_IN },
        select: { id: true },
      },
    },
    orderBy: [{ date: "asc" }, { type: "asc" }],
  });

  const surplusAlerts: SurplusAlert[] = [];
  for (const meal of upcomingMeals) {
    const optedInCount = meal.bookings.length;
    const { noShowRate } = computeNoShowRate(
      historySamplesByType[meal.type].slice(-14)
    );
    const forecastHeadcount = computeHeadcountForecast(
      optedInCount,
      noShowRate
    );

    if (forecastHeadcount < meal.plannedPortions * 0.85) {
      const belowPlanPercent = Math.round(
        ((meal.plannedPortions - forecastHeadcount) / meal.plannedPortions) * 100
      );
      surplusAlerts.push({
        mealId: meal.id,
        dateIso: meal.date.toISOString().slice(0, 10),
        type: meal.type,
        plannedPortions: meal.plannedPortions,
        forecastHeadcount,
        belowPlanPercent,
      });
    }
  }

  return {
    summary,
    dailySeries,
    wasteByType,
    surplusAlerts,
  };
}

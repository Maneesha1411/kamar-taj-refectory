export interface MealHistorySample {
  optedIn: number;
  redeemed: number;
}

export interface NoShowStats {
  noShowRate: number;
  hasHistory: boolean;
}

// Computes the average no-show rate across past CLOSED meals of the same type.
// Returns noShowRate = 0 and hasHistory = false when there are no eligible meals yet.
export function computeNoShowRate(history: MealHistorySample[]): NoShowStats {
  const validSamples = history.filter((sample) => sample.optedIn > 0);
  if (validSamples.length === 0) {
    return { noShowRate: 0, hasHistory: false };
  }

  let rateSum = 0;
  for (const sample of validSamples) {
    const rawRate = (sample.optedIn - sample.redeemed) / sample.optedIn;
    const clampedRate = Math.min(1, Math.max(0, rawRate));
    rateSum += clampedRate;
  }

  return {
    noShowRate: rateSum / validSamples.length,
    hasHistory: true,
  };
}

// Forecasts expected head-count using optedIn * (1 - noShowRate), rounded to a whole person.
export function computeHeadcountForecast(
  optedIn: number,
  noShowRate: number
): number {
  const clampedRate = Math.min(1, Math.max(0, noShowRate));
  return Math.round(optedIn * (1 - clampedRate));
}

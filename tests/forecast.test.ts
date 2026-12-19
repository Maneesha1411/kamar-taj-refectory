import { describe, expect, it } from "vitest";
import { computeHeadcountForecast, computeNoShowRate } from "@/lib/forecast";

describe("Head-count forecast calculation", () => {
  it("returns noShowRate = 0 and hasHistory = false when there is no history", () => {
    const stats = computeNoShowRate([]);

    expect(stats).toEqual({
      noShowRate: 0,
      hasHistory: false,
    });
    expect(computeHeadcountForecast(120, stats.noShowRate)).toBe(120);
  });

  it("averages (optedIn - redeemed) / optedIn across closed meals", () => {
    const stats = computeNoShowRate([
      { optedIn: 100, redeemed: 80 }, // 0.20 no-show
      { optedIn: 100, redeemed: 90 }, // 0.10 no-show
    ]);

    expect(stats.hasHistory).toBe(true);
    expect(stats.noShowRate).toBeCloseTo(0.15, 5);
    expect(computeHeadcountForecast(100, stats.noShowRate)).toBe(85);
  });

  it("ignores historical meals with zero opted-in bookings", () => {
    const stats = computeNoShowRate([
      { optedIn: 0, redeemed: 0 },
      { optedIn: 50, redeemed: 45 }, // 0.10 no-show
    ]);

    expect(stats.hasHistory).toBe(true);
    expect(stats.noShowRate).toBeCloseTo(0.1, 5);
    expect(computeHeadcountForecast(60, stats.noShowRate)).toBe(54);
  });
});

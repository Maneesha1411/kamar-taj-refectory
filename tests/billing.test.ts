import { describe, expect, it } from "vitest";
import { calculateMonthlyStatement } from "@/lib/billingMath";

describe("Monthly billing statement calculation", () => {
  it("subtracts total rebates from the fixed monthly fee", () => {
    const result = calculateMonthlyStatement(450000, [
      { amountPaise: 4000 },
      { amountPaise: 7000 },
      { amountPaise: 7000 },
    ]);

    expect(result).toEqual({
      monthlyFeePaise: 450000,
      totalRebatesPaise: 18000,
      finalAmountDuePaise: 432000,
    });
  });

  it("returns the full monthly fee when there are no rebates", () => {
    const result = calculateMonthlyStatement(450000, []);

    expect(result).toEqual({
      monthlyFeePaise: 450000,
      totalRebatesPaise: 0,
      finalAmountDuePaise: 450000,
    });
  });

  it("clamps final amount due to 0 so it never goes negative", () => {
    const result = calculateMonthlyStatement(10000, [
      { amountPaise: 7000 },
      { amountPaise: 7000 },
    ]);

    expect(result).toEqual({
      monthlyFeePaise: 10000,
      totalRebatesPaise: 14000,
      finalAmountDuePaise: 0,
    });
  });
});

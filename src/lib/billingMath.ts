export interface MonthlyStatementSummary {
  monthlyFeePaise: number;
  totalRebatesPaise: number;
  finalAmountDuePaise: number;
}

// Calculates a student's monthly statement from the fixed fee and rebates.
// The final amount due is clamped to 0 so it can never go negative.
export function calculateMonthlyStatement(
  monthlyFeePaise: number,
  rebates: Array<{ amountPaise: number }>
): MonthlyStatementSummary {
  let totalRebatesPaise = 0;
  for (const rebate of rebates) {
    totalRebatesPaise += rebate.amountPaise;
  }

  const finalAmountDuePaise = Math.max(0, monthlyFeePaise - totalRebatesPaise);

  return {
    monthlyFeePaise,
    totalRebatesPaise,
    finalAmountDuePaise,
  };
}

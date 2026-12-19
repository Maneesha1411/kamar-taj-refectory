import { LedgerEntryType, Role } from "@/generated/prisma/client";
import {
  calculateMonthlyStatement,
  type MonthlyStatementSummary,
} from "@/lib/billingMath";
import { prisma } from "@/lib/prisma";

export { calculateMonthlyStatement, type MonthlyStatementSummary };

const IST_OFFSET_MINUTES = 330;

export interface RebateItem {
  id: number;
  mealDateIso: string;
  mealType: string;
  amountPaise: number;
}

export interface StudentMonthlyStatement extends MonthlyStatementSummary {
  monthKey: string;
  rebates: RebateItem[];
}

export interface AdminStudentBillingRow extends MonthlyStatementSummary {
  userId: number;
  name: string;
  email: string;
  rebateCount: number;
}

// Reads MONTHLY_FEE_PAISE from the environment so billing rates are never hard-coded.
export function getMonthlyFeePaise(): number {
  const raw = process.env.MONTHLY_FEE_PAISE;
  const parsed = Number(raw);
  if (!Number.isInteger(parsed) || parsed < 0) {
    throw new Error("MONTHLY_FEE_PAISE environment variable must be a non-negative integer");
  }
  return parsed;
}

// Returns the current YYYY-MM month string in Asia/Kolkata (IST).
export function getCurrentIstMonthKey(): string {
  const istNow = new Date(Date.now() + IST_OFFSET_MINUTES * 60 * 1000);
  return istNow.toISOString().slice(0, 7);
}

// Validates and parses a YYYY-MM month key into inclusive UTC date bounds for Meal.date.
function getMonthDateRange(monthKey: string): {
  validMonthKey: string;
  startDate: Date;
  endDate: Date;
} {
  const match = /^(\d{4})-(\d{2})$/.exec(monthKey);
  if (!match) {
    const fallback = getCurrentIstMonthKey();
    return getMonthDateRange(fallback);
  }

  const year = Number(match[1]);
  const monthIndex = Number(match[2]) - 1;
  const startDate = new Date(Date.UTC(year, monthIndex, 1));
  const endDate = new Date(Date.UTC(year, monthIndex + 1, 0));

  return {
    validMonthKey: `${match[1]}-${match[2]}`,
    startDate,
    endDate,
  };
}

// Loads a single student's monthly statement (fixed fee, rebates, final amount due).
export async function getStudentMonthlyStatement(
  userId: number,
  monthKey: string
): Promise<StudentMonthlyStatement> {
  const { validMonthKey, startDate, endDate } = getMonthDateRange(monthKey);
  const monthlyFeePaise = getMonthlyFeePaise();

  const entries = await prisma.ledgerEntry.findMany({
    where: {
      userId,
      type: LedgerEntryType.REBATE,
      meal: {
        date: {
          gte: startDate,
          lte: endDate,
        },
      },
    },
    include: {
      meal: {
        select: {
          date: true,
          type: true,
        },
      },
    },
    orderBy: [{ meal: { date: "asc" } }, { id: "asc" }],
  });

  const rebates: RebateItem[] = entries.map((entry) => ({
    id: entry.id,
    mealDateIso: entry.meal
      ? entry.meal.date.toISOString().slice(0, 10)
      : entry.createdAt.toISOString().slice(0, 10),
    mealType: entry.meal ? entry.meal.type : "ADJUSTMENT",
    amountPaise: entry.amountPaise,
  }));

  const summary = calculateMonthlyStatement(monthlyFeePaise, rebates);

  return {
    monthKey: validMonthKey,
    ...summary,
    rebates,
  };
}

// Loads monthly billing totals for every student in the chosen month for /admin/billing.
export async function getAdminMonthlyBilling(monthKey: string): Promise<{
  monthKey: string;
  monthlyFeePaise: number;
  rows: AdminStudentBillingRow[];
}> {
  const { validMonthKey, startDate, endDate } = getMonthDateRange(monthKey);
  const monthlyFeePaise = getMonthlyFeePaise();

  const students = await prisma.user.findMany({
    where: { role: Role.STUDENT },
    orderBy: { name: "asc" },
    select: {
      id: true,
      name: true,
      email: true,
      ledgerEntries: {
        where: {
          type: LedgerEntryType.REBATE,
          meal: {
            date: {
              gte: startDate,
              lte: endDate,
            },
          },
        },
        select: {
          amountPaise: true,
        },
      },
    },
  });

  const rows: AdminStudentBillingRow[] = students.map((student) => {
    const summary = calculateMonthlyStatement(
      monthlyFeePaise,
      student.ledgerEntries
    );
    return {
      userId: student.id,
      name: student.name,
      email: student.email,
      rebateCount: student.ledgerEntries.length,
      ...summary,
    };
  });

  return {
    monthKey: validMonthKey,
    monthlyFeePaise,
    rows,
  };
}

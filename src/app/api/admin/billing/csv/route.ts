import { NextResponse } from "next/server";
import { Role } from "@/generated/prisma/client";
import { requireRole } from "@/lib/auth";
import {
  getAdminMonthlyBilling,
  getCurrentIstMonthKey,
} from "@/lib/billing";

// Escapes a single CSV cell so commas or quotes in names do not break columns.
function escapeCsvCell(value: string | number): string {
  const text = String(value);
  if (text.includes(",") || text.includes('"') || text.includes("\n")) {
    return `"${text.replace(/"/g, '""')}"`;
  }
  return text;
}

// Exports monthly student billing totals as a downloadable CSV file for admins.
export async function GET(request: Request): Promise<NextResponse> {
  const { errorResponse } = await requireRole(Role.ADMIN);
  if (errorResponse) {
    return errorResponse;
  }

  const { searchParams } = new URL(request.url);
  const requestedMonth = searchParams.get("month") ?? getCurrentIstMonthKey();
  const billing = await getAdminMonthlyBilling(requestedMonth);

  const lines = [
    "userId,name,email,month,monthlyFeePaise,rebateCount,totalRebatesPaise,finalAmountDuePaise",
    ...billing.rows.map((row) =>
      [
        row.userId,
        row.name,
        row.email,
        billing.monthKey,
        row.monthlyFeePaise,
        row.rebateCount,
        row.totalRebatesPaise,
        row.finalAmountDuePaise,
      ]
        .map(escapeCsvCell)
        .join(",")
    ),
  ];

  const csvBody = lines.join("\n");

  return new NextResponse(csvBody, {
    status: 200,
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="billing-${billing.monthKey}.csv"`,
    },
  });
}

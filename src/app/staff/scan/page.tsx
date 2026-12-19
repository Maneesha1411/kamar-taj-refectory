import { redirect } from "next/navigation";
import { StaffScannerClient } from "@/components/StaffScannerClient";
import { getCurrentUser } from "@/lib/auth";
import { prisma } from "@/lib/prisma";

const IST_OFFSET_MINUTES = 330;

// Computes the UTC Date corresponding to 00:00:00 today in Asia/Kolkata (IST).
function getTodayIstStartUtc(): Date {
  const istNow = new Date(Date.now() + IST_OFFSET_MINUTES * 60 * 1000);
  const istMidnightUtcMs =
    Date.UTC(istNow.getUTCFullYear(), istNow.getUTCMonth(), istNow.getUTCDate()) -
    IST_OFFSET_MINUTES * 60 * 1000;
  return new Date(istMidnightUtcMs);
}

// Renders the mobile-first staff QR scanner page with today's initial redemption count.
export default async function StaffScanPage() {
  const user = await getCurrentUser();
  if (!user || user.role !== "STAFF") {
    redirect("/login");
  }

  const todayScanCount = await prisma.redemption.count({
    where: {
      scannedAt: {
        gte: getTodayIstStartUtc(),
      },
    },
  });

  return <StaffScannerClient initialTodayScanCount={todayScanCount} />;
}

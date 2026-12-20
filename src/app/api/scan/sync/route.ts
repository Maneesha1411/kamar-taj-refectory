import { NextResponse } from "next/server";
import { z } from "zod";
import { Role } from "@/generated/prisma/client";
import { requireRole } from "@/lib/auth";
import { checkRateLimit, getScanRateLimitPerMinute } from "@/lib/rateLimit";
import { syncOfflineScans } from "@/lib/scan";

const syncRequestSchema = z.object({
  items: z
    .array(
      z.object({
        token: z.string().min(1, "QR token is required"),
        scannedAtMs: z.number().finite("scannedAtMs must be a valid timestamp"),
      })
    )
    .max(500, "Too many queued items in a single sync"),
});

// Syncs offline-queued staff QR scans and returns per-item redemption results.
export async function POST(request: Request): Promise<NextResponse> {
  const { user, errorResponse } = await requireRole(Role.STAFF);
  if (errorResponse) {
    return errorResponse;
  }

  const rateLimit = checkRateLimit(
    `scan:staff:${user.id}`,
    getScanRateLimitPerMinute(),
    60_000
  );
  if (!rateLimit.allowed) {
    return NextResponse.json(
      {
        error: `Too many requests, try again in ${rateLimit.retryAfterSeconds} seconds`,
      },
      {
        status: 429,
        headers: { "Retry-After": String(rateLimit.retryAfterSeconds) },
      }
    );
  }

  try {
    const body = await request.json();
    const parsed = syncRequestSchema.safeParse(body);

    if (!parsed.success) {
      const message = parsed.error.issues[0]?.message ?? "Invalid sync payload";
      return NextResponse.json({ error: message }, { status: 400 });
    }

    const syncResult = await syncOfflineScans(parsed.data.items, user.id);
    return NextResponse.json(syncResult);
  } catch (error) {
    console.error("Failed to sync offline scans:", error);
    return NextResponse.json(
      { error: "Failed to sync offline scans" },
      { status: 500 }
    );
  }
}

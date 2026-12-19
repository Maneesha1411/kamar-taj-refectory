import { NextResponse } from "next/server";
import { z } from "zod";
import { Role } from "@/generated/prisma/client";
import { requireRole } from "@/lib/auth";
import { scanMealToken } from "@/lib/scan";

const scanRequestSchema = z.object({
  token: z.string().min(1, "QR token is required"),
});

// Allows dining hall staff to scan and redeem a student's rotating QR token.
export async function POST(request: Request): Promise<NextResponse> {
  const { user, errorResponse } = await requireRole(Role.STAFF);
  if (errorResponse) {
    return errorResponse;
  }

  try {
    const body = await request.json();
    const parsed = scanRequestSchema.safeParse(body);

    if (!parsed.success) {
      const message = parsed.error.issues[0]?.message ?? "Invalid scan request";
      return NextResponse.json({ error: message }, { status: 400 });
    }

    const result = await scanMealToken(parsed.data.token, user.id);

    if (!result.ok) {
      return NextResponse.json(
        {
          status: result.status,
          error: result.reason,
          processingMs: result.processingMs,
        },
        { status: result.httpStatus }
      );
    }

    return NextResponse.json({
      status: result.status,
      studentName: result.studentName,
      dietaryPreference: result.dietaryPreference,
      redemptionId: result.redemptionId,
      scannedAtIso: result.scannedAtIso,
      processingMs: result.processingMs,
    });
  } catch (error) {
    console.error("Failed to scan QR token:", error);
    return NextResponse.json(
      { error: "Failed to process scan" },
      { status: 500 }
    );
  }
}

import { NextResponse } from "next/server";
import { Role } from "@/generated/prisma/client";
import { requireRole } from "@/lib/auth";
import { advanceMealStates } from "@/lib/mealState";

// Allows an admin to manually trigger meal state transitions during demos or testing.
export async function POST(): Promise<NextResponse> {
  const { errorResponse } = await requireRole(Role.ADMIN);
  if (errorResponse) {
    return errorResponse;
  }

  try {
    const result = await advanceMealStates();
    return NextResponse.json(result);
  } catch (error) {
    console.error("Failed to advance meal states:", error);
    return NextResponse.json(
      { error: "Failed to advance meal states" },
      { status: 500 }
    );
  }
}

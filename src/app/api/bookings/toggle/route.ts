import { NextResponse } from "next/server";
import { z } from "zod";
import { BookingStatus, Role } from "@/generated/prisma/client";
import { requireRole } from "@/lib/auth";
import { toggleBookingBeforeCutoff } from "@/lib/bookings";

const toggleBookingSchema = z.object({
  mealId: z.number().int().positive("mealId must be a positive integer"),
  status: z.enum([BookingStatus.OPTED_IN, BookingStatus.OPTED_OUT]),
});

// Toggles a student's booking for a meal, enforcing the cutoff in MySQL via UTC_TIMESTAMP().
export async function POST(request: Request): Promise<NextResponse> {
  const { user, errorResponse } = await requireRole(Role.STUDENT);
  if (errorResponse) {
    return errorResponse;
  }

  try {
    const body = await request.json();
    const parsed = toggleBookingSchema.safeParse(body);

    if (!parsed.success) {
      const message = parsed.error.issues[0]?.message ?? "Invalid booking request";
      return NextResponse.json({ error: message }, { status: 400 });
    }

    const { mealId, status } = parsed.data;
    const updated = await toggleBookingBeforeCutoff(user.id, mealId, status);

    if (!updated) {
      return NextResponse.json(
        { error: "Cutoff has passed" },
        { status: 409 }
      );
    }

    return NextResponse.json({ mealId, status });
  } catch (error) {
    console.error("Failed to toggle booking:", error);
    return NextResponse.json(
      { error: "Failed to update booking" },
      { status: 500 }
    );
  }
}

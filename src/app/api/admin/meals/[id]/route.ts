import { NextResponse } from "next/server";
import { z } from "zod";
import { MealType, Role } from "@/generated/prisma/client";
import { requireRole } from "@/lib/auth";
import { prisma } from "@/lib/prisma";

const istDateTimeRegex = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/;
const dateRegex = /^\d{4}-\d{2}-\d{2}$/;

const updateMealSchema = z.object({
  date: z.string().regex(dateRegex, "Date must be YYYY-MM-DD"),
  type: z.enum([MealType.BREAKFAST, MealType.LUNCH, MealType.DINNER]),
  cutoffIst: z.string().regex(istDateTimeRegex, "Invalid IST cutoff time"),
  serveStartIst: z.string().regex(istDateTimeRegex, "Invalid IST serve start"),
  serveEndIst: z.string().regex(istDateTimeRegex, "Invalid IST serve end"),
  pricePaise: z.number().int().positive("Price must be a positive integer in paise"),
  plannedPortions: z
    .number()
    .int()
    .min(0, "Planned portions cannot be negative")
    .optional()
    .default(0),
});

// Converts an IST datetime-local string (YYYY-MM-DDTHH:mm) into a UTC Date.
function parseIstDateTimeToUtc(istDateTime: string): Date {
  const date = new Date(`${istDateTime}:00+05:30`);
  if (Number.isNaN(date.getTime())) {
    throw new Error("Invalid IST datetime");
  }
  return date;
}

// Updates an existing meal's schedule or price, converting IST inputs to UTC.
export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> }
): Promise<NextResponse> {
  const { errorResponse } = await requireRole(Role.ADMIN);
  if (errorResponse) {
    return errorResponse;
  }

  const { id } = await context.params;
  const mealId = Number(id);
  if (!Number.isInteger(mealId) || mealId <= 0) {
    return NextResponse.json({ error: "Invalid meal ID" }, { status: 400 });
  }

  try {
    const body = await request.json();
    const parsed = updateMealSchema.safeParse(body);

    if (!parsed.success) {
      const message = parsed.error.issues[0]?.message ?? "Invalid meal input";
      return NextResponse.json({ error: message }, { status: 400 });
    }

    const {
      date,
      type,
      cutoffIst,
      serveStartIst,
      serveEndIst,
      pricePaise,
      plannedPortions,
    } = parsed.data;

    const mealDate = new Date(`${date}T00:00:00.000Z`);
    const cutoffAt = parseIstDateTimeToUtc(cutoffIst);
    const serveStartAt = parseIstDateTimeToUtc(serveStartIst);
    const serveEndAt = parseIstDateTimeToUtc(serveEndIst);

    if (cutoffAt >= serveStartAt || serveStartAt >= serveEndAt) {
      return NextResponse.json(
        { error: "Times must satisfy: cutoff < serve start < serve end" },
        { status: 400 }
      );
    }

    const meal = await prisma.meal.update({
      where: { id: mealId },
      data: {
        date: mealDate,
        type,
        cutoffAt,
        serveStartAt,
        serveEndAt,
        pricePaise,
        plannedPortions,
      },
    });

    return NextResponse.json({ meal });
  } catch (error) {
    console.error("Failed to update meal:", error);
    return NextResponse.json(
      { error: "Failed to update meal" },
      { status: 500 }
    );
  }
}

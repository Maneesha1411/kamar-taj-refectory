import { NextResponse } from "next/server";
import { z } from "zod";
import { MealState, MealType, Role } from "@/generated/prisma/client";
import { requireRole } from "@/lib/auth";
import { prisma } from "@/lib/prisma";

const istDateTimeRegex = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/;
const dateRegex = /^\d{4}-\d{2}-\d{2}$/;

const createMealSchema = z.object({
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

// Creates a new meal slot with IST inputs converted and stored in UTC.
export async function POST(request: Request): Promise<NextResponse> {
  const { errorResponse } = await requireRole(Role.ADMIN);
  if (errorResponse) {
    return errorResponse;
  }

  try {
    const body = await request.json();
    const parsed = createMealSchema.safeParse(body);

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

    const existing = await prisma.meal.findUnique({
      where: { date_type: { date: mealDate, type } },
      select: { id: true },
    });

    if (existing) {
      return NextResponse.json(
        { error: "A meal already exists for this date and type" },
        { status: 409 }
      );
    }

    const meal = await prisma.meal.create({
      data: {
        date: mealDate,
        type,
        cutoffAt,
        serveStartAt,
        serveEndAt,
        state: MealState.OPEN,
        pricePaise,
        plannedPortions,
      },
    });

    return NextResponse.json({ meal }, { status: 201 });
  } catch (error) {
    console.error("Failed to create meal:", error);
    return NextResponse.json(
      { error: "Failed to create meal" },
      { status: 500 }
    );
  }
}

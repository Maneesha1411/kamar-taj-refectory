import { BookingStatus, MealState, MealType } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";

const IST_OFFSET_MINUTES = 330;

export interface StudentMealSlot {
  mealId: number;
  dateIso: string; // YYYY-MM-DD in IST
  type: MealType;
  cutoffAtIso: string;
  serveStartAtIso: string;
  serveEndAtIso: string;
  state: MealState;
  pricePaise: number;
  status: BookingStatus;
}

// Upserts a student's meal booking in a single SQL statement only if UTC_TIMESTAMP() < cutoffAt.
// Keeping the cutoff check inside the SQL query prevents a check-then-act race condition
// between reading cutoffAt and writing the booking, and relies on MySQL's UTC server clock.
export async function toggleBookingBeforeCutoff(
  userId: number,
  mealId: number,
  status: BookingStatus
): Promise<boolean> {
  const affectedRows = await prisma.$executeRaw`
    INSERT INTO \`Booking\` (\`userId\`, \`mealId\`, \`status\`, \`updatedAt\`)
    SELECT ${userId}, m.\`id\`, ${status}, UTC_TIMESTAMP(3)
    FROM \`Meal\` m
    WHERE m.\`id\` = ${mealId}
      AND UTC_TIMESTAMP() < m.\`cutoffAt\`
    ON DUPLICATE KEY UPDATE
      \`status\` = VALUES(\`status\`),
      \`updatedAt\` = UTC_TIMESTAMP(3)
  `;

  return affectedRows > 0;
}

// Loads the next 7 IST days of meals and the student's current booking status for each meal.
export async function getStudentMealsForNext7Days(
  userId: number
): Promise<StudentMealSlot[]> {
  const istNow = new Date(Date.now() + IST_OFFSET_MINUTES * 60 * 1000);
  const startDate = new Date(
    Date.UTC(istNow.getUTCFullYear(), istNow.getUTCMonth(), istNow.getUTCDate())
  );
  const endDate = new Date(
    Date.UTC(
      istNow.getUTCFullYear(),
      istNow.getUTCMonth(),
      istNow.getUTCDate() + 6
    )
  );

  const meals = await prisma.meal.findMany({
    where: {
      date: {
        gte: startDate,
        lte: endDate,
      },
    },
    include: {
      bookings: {
        where: { userId },
        select: { status: true },
      },
    },
    orderBy: [{ date: "asc" }, { type: "asc" }],
  });

  return meals.map((meal) => {
    const existingBooking = meal.bookings[0];
    return {
      mealId: meal.id,
      dateIso: meal.date.toISOString().slice(0, 10),
      type: meal.type,
      cutoffAtIso: meal.cutoffAt.toISOString(),
      serveStartAtIso: meal.serveStartAt.toISOString(),
      serveEndAtIso: meal.serveEndAt.toISOString(),
      state: meal.state,
      pricePaise: meal.pricePaise,
      status: existingBooking ? existingBooking.status : BookingStatus.OPTED_OUT,
    };
  });
}

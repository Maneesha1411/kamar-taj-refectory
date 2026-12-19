import "dotenv/config";
import { PrismaMariaDb } from "@prisma/adapter-mariadb";
import {
  BookingStatus,
  MealState,
  MealType,
  PrismaClient,
} from "../src/generated/prisma/client";

const IST_OFFSET_MINUTES = 330;

// Creates a PrismaClient using the MariaDB adapter for this dev-only demo script.
function createDemoPrismaClient(): PrismaClient {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    throw new Error("DATABASE_URL environment variable is not set");
  }
  const adapter = new PrismaMariaDb(connectionString);
  return new PrismaClient({ adapter });
}

// Moves today's DINNER meal to SERVING and opts in student1 through student5 for demos.
// When --reset is passed, also deletes existing Redemptions for that meal's bookings.
async function main(): Promise<void> {
  if (process.env.NODE_ENV === "production") {
    console.error("Refusing to run demo:serve-now in production.");
    process.exit(1);
  }

  const shouldReset = process.argv.includes("--reset");
  const prisma = createDemoPrismaClient();
  try {
    const nowMs = Date.now();
    const istNow = new Date(nowMs + IST_OFFSET_MINUTES * 60 * 1000);
    const todayIstDate = new Date(
      Date.UTC(istNow.getUTCFullYear(), istNow.getUTCMonth(), istNow.getUTCDate())
    );

    const cutoffAt = new Date(nowMs - 60 * 1000);
    const serveStartAt = new Date(nowMs - 60 * 1000);
    const serveEndAt = new Date(nowMs + 2 * 60 * 60 * 1000);

    const meal = await prisma.meal.upsert({
      where: {
        date_type: {
          date: todayIstDate,
          type: MealType.DINNER,
        },
      },
      update: {
        cutoffAt,
        serveStartAt,
        serveEndAt,
        state: MealState.SERVING,
      },
      create: {
        date: todayIstDate,
        type: MealType.DINNER,
        cutoffAt,
        serveStartAt,
        serveEndAt,
        state: MealState.SERVING,
        pricePaise: 7000,
      },
    });

    const demoEmails = [
      "student1@kamartaj.edu",
      "student2@kamartaj.edu",
      "student3@kamartaj.edu",
      "student4@kamartaj.edu",
      "student5@kamartaj.edu",
    ];

    const students = await prisma.user.findMany({
      where: { email: { in: demoEmails } },
      select: { id: true, email: true },
    });

    for (const student of students) {
      await prisma.booking.upsert({
        where: {
          userId_mealId: {
            userId: student.id,
            mealId: meal.id,
          },
        },
        update: {
          status: BookingStatus.OPTED_IN,
        },
        create: {
          userId: student.id,
          mealId: meal.id,
          status: BookingStatus.OPTED_IN,
        },
      });
    }

    let deletedRedemptions = 0;
    if (shouldReset) {
      const deleted = await prisma.redemption.deleteMany({
        where: {
          booking: {
            mealId: meal.id,
          },
        },
      });
      deletedRedemptions = deleted.count;
    }

    console.log(
      `Meal #${meal.id} (${meal.date.toISOString().slice(0, 10)} ${meal.type}) set to SERVING:`
    );
    console.log(`  cutoffAt     = ${meal.cutoffAt.toISOString()}`);
    console.log(`  serveStartAt = ${meal.serveStartAt.toISOString()}`);
    console.log(`  serveEndAt   = ${meal.serveEndAt.toISOString()}`);
    console.log(
      `Upserted OPTED_IN bookings for: ${students.map((s) => s.email).join(", ")}`
    );
    if (shouldReset) {
      console.log(`Reset (--reset): deleted ${deletedRedemptions} Redemption row(s).`);
    }
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error) => {
  console.error("demo:serve-now failed:", error);
  process.exit(1);
});

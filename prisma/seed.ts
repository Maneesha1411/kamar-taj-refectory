import "dotenv/config";
import bcrypt from "bcryptjs";
import { PrismaMariaDb } from "@prisma/adapter-mariadb";
import {
  DietaryPreference,
  MealState,
  MealType,
  PrismaClient,
  Role,
} from "../src/generated/prisma/client";

const IST_OFFSET_MINUTES = 330;

// Creates a PrismaClient using the MariaDB driver adapter and DATABASE_URL from .env.
function createSeedPrismaClient(): PrismaClient {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    throw new Error("DATABASE_URL environment variable is not set");
  }
  const adapter = new PrismaMariaDb(connectionString);
  return new PrismaClient({ adapter });
}

// Converts an IST wall-clock date/time into a UTC Date so all timestamps are stored in UTC.
function istToUtc(
  year: number,
  monthIndex: number,
  day: number,
  hourIst: number,
  minuteIst: number
): Date {
  const utcMsIfIstWereUtc = Date.UTC(year, monthIndex, day, hourIst, minuteIst, 0, 0);
  const utcMs = utcMsIfIstWereUtc - IST_OFFSET_MINUTES * 60 * 1000;
  return new Date(utcMs);
}

// Seeds 1 admin, 2 staff, and 10 students with the shared initial password.
async function seedUsers(prisma: PrismaClient): Promise<void> {
  const passwordHash = await bcrypt.hash("password123", 10);

  const usersToSeed: Array<{
    name: string;
    email: string;
    role: Role;
    dietaryPreference: DietaryPreference;
  }> = [
    {
      name: "Wong (Admin)",
      email: "admin@kamartaj.edu",
      role: Role.ADMIN,
      dietaryPreference: DietaryPreference.VEG,
    },
    {
      name: "Master Hamir (Staff)",
      email: "staff1@kamartaj.edu",
      role: Role.STAFF,
      dietaryPreference: DietaryPreference.VEG,
    },
    {
      name: "Master Tina (Staff)",
      email: "staff2@kamartaj.edu",
      role: Role.STAFF,
      dietaryPreference: DietaryPreference.NON_VEG,
    },
  ];

  const studentPreferences: DietaryPreference[] = [
    DietaryPreference.VEG,
    DietaryPreference.NON_VEG,
    DietaryPreference.JAIN,
  ];

  for (let i = 1; i <= 10; i++) {
    const preference = studentPreferences[(i - 1) % studentPreferences.length];
    usersToSeed.push({
      name: `Student ${i}`,
      email: `student${i}@kamartaj.edu`,
      role: Role.STUDENT,
      dietaryPreference: preference,
    });
  }

  for (const user of usersToSeed) {
    await prisma.user.upsert({
      where: { email: user.email },
      update: {
        name: user.name,
        role: user.role,
        dietaryPreference: user.dietaryPreference,
      },
      create: {
        name: user.name,
        email: user.email,
        passwordHash,
        role: user.role,
        dietaryPreference: user.dietaryPreference,
      },
    });
  }
}

// Seeds Breakfast, Lunch, and Dinner for the next 7 IST days with UTC-converted cutoffs and serve windows.
async function seedMeals(prisma: PrismaClient): Promise<void> {
  const istNow = new Date(Date.now() + IST_OFFSET_MINUTES * 60 * 1000);
  const baseYear = istNow.getUTCFullYear();
  const baseMonth = istNow.getUTCMonth();
  const baseDay = istNow.getUTCDate();

  for (let dayOffset = 0; dayOffset < 7; dayOffset++) {
    const mealDate = new Date(Date.UTC(baseYear, baseMonth, baseDay + dayOffset));
    const year = mealDate.getUTCFullYear();
    const month = mealDate.getUTCMonth();
    const day = mealDate.getUTCDate();

    const mealsForDay = [
      {
        type: MealType.BREAKFAST,
        // Breakfast cutoff is 10:00 PM IST on the previous night.
        cutoffAt: istToUtc(year, month, day - 1, 22, 0),
        serveStartAt: istToUtc(year, month, day, 7, 30),
        serveEndAt: istToUtc(year, month, day, 9, 30),
        pricePaise: 4000,
      },
      {
        type: MealType.LUNCH,
        // Lunch cutoff is 9:00 AM IST on the same day.
        cutoffAt: istToUtc(year, month, day, 9, 0),
        serveStartAt: istToUtc(year, month, day, 12, 30),
        serveEndAt: istToUtc(year, month, day, 14, 30),
        pricePaise: 7000,
      },
      {
        type: MealType.DINNER,
        // Dinner cutoff is 3:00 PM IST on the same day.
        cutoffAt: istToUtc(year, month, day, 15, 0),
        serveStartAt: istToUtc(year, month, day, 19, 30),
        serveEndAt: istToUtc(year, month, day, 21, 30),
        pricePaise: 7000,
      },
    ];

    for (const meal of mealsForDay) {
      await prisma.meal.upsert({
        where: {
          date_type: {
            date: mealDate,
            type: meal.type,
          },
        },
        update: {
          cutoffAt: meal.cutoffAt,
          serveStartAt: meal.serveStartAt,
          serveEndAt: meal.serveEndAt,
          state: MealState.OPEN,
          pricePaise: meal.pricePaise,
        },
        create: {
          date: mealDate,
          type: meal.type,
          cutoffAt: meal.cutoffAt,
          serveStartAt: meal.serveStartAt,
          serveEndAt: meal.serveEndAt,
          state: MealState.OPEN,
          pricePaise: meal.pricePaise,
        },
      });
    }
  }
}

// Entry point for seeding users and upcoming meals into the database.
async function main(): Promise<void> {
  const prisma = createSeedPrismaClient();
  try {
    await seedUsers(prisma);
    await seedMeals(prisma);
    console.log("Seed completed: 1 admin, 2 staff, 10 students, and 21 meals (7 days).");
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error) => {
  console.error("Seed failed:", error);
  process.exit(1);
});

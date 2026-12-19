import cron from "node-cron";
import { advanceMealStates } from "@/lib/mealState";

const globalForCron = globalThis as unknown as {
  mealStateCronStarted: boolean | undefined;
};

// Starts the once-per-minute meal state cron job, using a global flag so
// Next.js hot reloads do not register duplicate schedules.
export function startMealStateCron(): void {
  if (globalForCron.mealStateCronStarted) {
    return;
  }
  globalForCron.mealStateCronStarted = true;

  cron.schedule("* * * * *", async () => {
    try {
      await advanceMealStates();
    } catch (error) {
      console.error("Failed to advance meal states in cron:", error);
    }
  });
}

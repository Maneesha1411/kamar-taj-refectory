import { execSync } from "child_process";

// Dev-only helper that restores the base seed (upcoming meals, prices, cutoffs, OPEN state)
// and re-runs seed:history so demo data is clean before a viva.
function main(): void {
  if (process.env.NODE_ENV === "production") {
    console.error("Refusing to run demo:reset in production.");
    process.exit(1);
  }

  console.log("Running base seed (prisma/seed.ts)...");
  execSync("npx tsx prisma/seed.ts", { stdio: "inherit" });

  console.log("Running history & upcoming seed (prisma/seed-history.ts)...");
  execSync("npx tsx prisma/seed-history.ts", { stdio: "inherit" });

  console.log("demo:reset completed.");
}

main();

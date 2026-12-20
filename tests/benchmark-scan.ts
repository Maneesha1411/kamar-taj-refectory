import "dotenv/config";
import fs from "fs";
import path from "path";
import {
  BookingStatus,
  DietaryPreference,
  MealState,
  MealType,
  Role,
} from "../src/generated/prisma/client";
import { AUTH_COOKIE_NAME, signAuthToken } from "../src/lib/auth";
import { prisma } from "../src/lib/prisma";
import { generateQrToken } from "../src/lib/qr";

const STAFF_SCANNER_COUNT = 5;
const UNIQUE_SCANS = Number(process.env.BENCHMARK_SCANS ?? "200");
const CONCURRENCY = Number(process.env.BENCHMARK_CONCURRENCY ?? "50");
const DUPLICATE_FLOOD_COUNT = 100;
const BASE_URL = process.env.BASE_URL ?? "http://localhost:3000";

// Computes a percentile value from an already-sorted array of millisecond timings.
function percentile(sortedMs: number[], p: number): number {
  if (sortedMs.length === 0) {
    return 0;
  }
  const index = Math.min(
    sortedMs.length - 1,
    Math.ceil((p / 100) * sortedMs.length) - 1
  );
  return Math.round(sortedMs[index]);
}

// Writes the benchmark results table to docs/benchmark-latest.md.
function writeBenchmarkMarkdown(summary: {
  dateIso: string;
  isProductionBuild: boolean;
  uniqueScans: number;
  concurrency: number;
  uniqueOk: number;
  unique429: number;
  uniqueFailures: number;
  uniqueReqPerSec: string;
  p50Ms: number;
  p95Ms: number;
  p99Ms: number;
  dupOk: number;
  dupAlreadyUsed: number;
  dup429: number;
  dupFailures: number;
  dbRedemptionRows: number;
  dbCheckPassed: boolean;
}): void {
  const docsDir = path.resolve(process.cwd(), "docs");
  fs.mkdirSync(docsDir, { recursive: true });

  const markdown = `# Scan Benchmark Results

- **Date (UTC):** ${summary.dateIso}
- **Production build:** ${summary.isProductionBuild ? "Yes" : "No (dev server)"}
- **Staff scanners:** ${STAFF_SCANNER_COUNT}

## 1. Unique-Scan Test (${summary.uniqueScans} scans, concurrency ${summary.concurrency})

| Metric | Value |
| --- | ---: |
| OK (200) | ${summary.uniqueOk} |
| Rate-limited (429) | ${summary.unique429} |
| Other failures | ${summary.uniqueFailures} |
| Throughput | ${summary.uniqueReqPerSec} req/s |
| p50 latency | ${summary.p50Ms} ms |
| p95 latency | ${summary.p95Ms} ms |
| p99 latency | ${summary.p99Ms} ms |

## 2. Duplicate-Flood Test (${DUPLICATE_FLOOD_COUNT} concurrent scans of 1 token)

| Metric | Value |
| --- | ---: |
| OK (200) | ${summary.dupOk} |
| ALREADY USED (409) | ${summary.dupAlreadyUsed} |
| Rate-limited (429) | ${summary.dup429} |
| Other failures | ${summary.dupFailures} |

## 3. Database Integrity Check

| Check | Value |
| --- | --- |
| Redemption rows in DB | ${summary.dbRedemptionRows} |
| Zero double redemptions | **${summary.dbCheckPassed ? "PASS" : "FAIL"}** |
`;

  fs.writeFileSync(path.join(docsDir, "benchmark-latest.md"), markdown, "utf8");
}

// Runs unique-scan and duplicate-flood benchmarks against POST /api/scan, verifies DB integrity,
// writes docs/benchmark-latest.md, and cleans up all temporary rows.
async function main(): Promise<void> {
  if (process.env.NODE_ENV === "production") {
    console.error("Refusing to run benchmark script in production DB mode.");
    process.exit(1);
  }

  const runId = Date.now();
  const createdUserIds: number[] = [];
  let mealId = 0;
  let exitCode = 0;

  try {
    const staffCookies: string[] = [];
    for (let s = 1; s <= STAFF_SCANNER_COUNT; s++) {
      const staff = await prisma.user.create({
        data: {
          name: `Bench Staff ${s}`,
          email: `bench-staff-${runId}-${s}@kamartaj.edu`,
          passwordHash: "not-used-in-benchmark",
          role: Role.STAFF,
          dietaryPreference: DietaryPreference.VEG,
        },
      });
      createdUserIds.push(staff.id);
      const token = signAuthToken({ userId: staff.id, role: Role.STAFF });
      staffCookies.push(`${AUTH_COOKIE_NAME}=${token}`);
    }

    const nowMs = Date.now();
    const uniqueDay = ((runId + 11) % 28) + 1;
    const uniqueMonth = Math.floor((runId + 11) / 28) % 12;
    const meal = await prisma.meal.create({
      data: {
        date: new Date(Date.UTC(2096, uniqueMonth, uniqueDay)),
        type: MealType.DINNER,
        cutoffAt: new Date(nowMs - 60_000),
        serveStartAt: new Date(nowMs - 60_000),
        serveEndAt: new Date(nowMs + 2 * 60 * 60 * 1000),
        state: MealState.SERVING,
        pricePaise: 7000,
      },
    });
    mealId = meal.id;

    // Create UNIQUE_SCANS students + 1 extra student for the duplicate-flood test.
    const uniqueJobs: Array<{ token: string; cookie: string }> = [];
    for (let i = 1; i <= UNIQUE_SCANS; i++) {
      const student = await prisma.user.create({
        data: {
          name: `Bench Student ${i}`,
          email: `bench-student-${runId}-${i}@kamartaj.edu`,
          passwordHash: "not-used-in-benchmark",
          role: Role.STUDENT,
          dietaryPreference: DietaryPreference.VEG,
        },
      });
      createdUserIds.push(student.id);

      await prisma.booking.create({
        data: { userId: student.id, mealId, status: BookingStatus.OPTED_IN },
      });

      uniqueJobs.push({
        token: generateQrToken(student.id, mealId),
        cookie: staffCookies[(i - 1) % staffCookies.length],
      });
    }

    const floodStudent = await prisma.user.create({
      data: {
        name: "Bench Flood Student",
        email: `bench-flood-${runId}@kamartaj.edu`,
        passwordHash: "not-used-in-benchmark",
        role: Role.STUDENT,
        dietaryPreference: DietaryPreference.VEG,
      },
    });
    createdUserIds.push(floodStudent.id);
    await prisma.booking.create({
      data: { userId: floodStudent.id, mealId, status: BookingStatus.OPTED_IN },
    });
    const floodToken = generateQrToken(floodStudent.id, mealId);

    // 1. Unique-scan benchmark with CONCURRENCY concurrent workers.
    let nextIndex = 0;
    let uniqueOk = 0;
    let unique429 = 0;
    let uniqueFailures = 0;
    const latenciesMs: number[] = [];
    const uniqueStartedAtMs = performance.now();

    // Pulls unique scan jobs from the queue so CONCURRENCY requests run concurrently.
    async function uniqueWorker(): Promise<void> {
      while (nextIndex < uniqueJobs.length) {
        const job = uniqueJobs[nextIndex];
        nextIndex += 1;

        const reqStart = performance.now();
        try {
          const response = await fetch(`${BASE_URL}/api/scan`, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Cookie: job.cookie,
            },
            body: JSON.stringify({ token: job.token }),
          });
          latenciesMs.push(performance.now() - reqStart);

          if (response.status === 200) {
            uniqueOk += 1;
          } else if (response.status === 429) {
            unique429 += 1;
          } else {
            uniqueFailures += 1;
          }
        } catch {
          latenciesMs.push(performance.now() - reqStart);
          uniqueFailures += 1;
        }
      }
    }

    await Promise.all(Array.from({ length: CONCURRENCY }, () => uniqueWorker()));
    const uniqueDurationSec = (performance.now() - uniqueStartedAtMs) / 1000;
    latenciesMs.sort((a, b) => a - b);

    const uniqueReqPerSec = (UNIQUE_SCANS / uniqueDurationSec).toFixed(1);
    const p50Ms = percentile(latenciesMs, 50);
    const p95Ms = percentile(latenciesMs, 95);
    const p99Ms = percentile(latenciesMs, 99);

    // 2. Duplicate-flood test: 100 concurrent scans of ONE valid token across 5 staff cookies.
    let dupOk = 0;
    let dupAlreadyUsed = 0;
    let dup429 = 0;
    let dupFailures = 0;

    await Promise.all(
      Array.from({ length: DUPLICATE_FLOOD_COUNT }, (_, idx) =>
        fetch(`${BASE_URL}/api/scan`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Cookie: staffCookies[idx % staffCookies.length],
          },
          body: JSON.stringify({ token: floodToken }),
        })
          .then(async (response) => {
            if (response.status === 200) {
              dupOk += 1;
              return;
            }
            if (response.status === 429) {
              dup429 += 1;
              return;
            }
            const body = (await response.json()) as { status?: string };
            if (body.status === "ALREADY USED") {
              dupAlreadyUsed += 1;
            } else {
              dupFailures += 1;
            }
          })
          .catch(() => {
            dupFailures += 1;
          })
      )
    );

    // 3. Database integrity check: Redemption rows must equal unique bookings redeemed.
    const dbRedemptionRows = await prisma.redemption.count({
      where: { booking: { mealId } },
    });
    const expectedRedemptions = uniqueOk + dupOk;
    const dbCheckPassed =
      dupOk === 1 && dbRedemptionRows === expectedRedemptions;

    const isProductionBuild =
      process.env.BENCHMARK_PROD_BUILD === "true" ||
      fs.existsSync(path.resolve(process.cwd(), ".next/BUILD_ID"));

    console.log(
      `1. Unique-scan (${UNIQUE_SCANS} scans, concurrency=${CONCURRENCY}):`
    );
    console.log(
      `   OK=${uniqueOk}, 429=${unique429}, failures=${uniqueFailures}, throughput=${uniqueReqPerSec} req/s, p50=${p50Ms}ms, p95=${p95Ms}ms, p99=${p99Ms}ms`
    );
    console.log(
      `2. Duplicate-flood (${DUPLICATE_FLOOD_COUNT} concurrent scans of 1 token):`
    );
    console.log(
      `   OK=${dupOk}, ALREADY USED=${dupAlreadyUsed}, 429=${dup429}, failures=${dupFailures}`
    );
    console.log(
      `3. Database check: Redemption rows=${dbRedemptionRows}, expected=${expectedRedemptions} -> ${dbCheckPassed ? "PASS" : "FAIL"}`
    );

    writeBenchmarkMarkdown({
      dateIso: new Date().toISOString(),
      isProductionBuild,
      uniqueScans: UNIQUE_SCANS,
      concurrency: CONCURRENCY,
      uniqueOk,
      unique429,
      uniqueFailures,
      uniqueReqPerSec,
      p50Ms,
      p95Ms,
      p99Ms,
      dupOk,
      dupAlreadyUsed,
      dup429,
      dupFailures,
      dbRedemptionRows,
      dbCheckPassed,
    });

    if (!dbCheckPassed) {
      exitCode = 1;
    }
  } finally {
    if (mealId > 0) {
      await prisma.redemption.deleteMany({
        where: { booking: { mealId } },
      });
      await prisma.booking.deleteMany({ where: { mealId } });
      await prisma.meal.deleteMany({ where: { id: mealId } });
    }
    if (createdUserIds.length > 0) {
      await prisma.user.deleteMany({
        where: { id: { in: createdUserIds } },
      });
    }
    await prisma.$disconnect();
  }

  if (exitCode !== 0) {
    process.exit(exitCode);
  }
}

main().catch((error) => {
  console.error("Benchmark failed:", error);
  process.exit(1);
});

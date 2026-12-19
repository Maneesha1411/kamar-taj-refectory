// Runs when Next.js boots. Next.js bundles instrumentation.ts for both Edge and
// Node.js runtimes, so we guard on NEXT_RUNTIME and dynamically import ./lib/cron
// to keep Node-only modules (node-cron, mariadb) out of the Edge bundle.
export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { startMealStateCron } = await import("./lib/cron");
    startMealStateCron();
  }
}

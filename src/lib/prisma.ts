import { PrismaMariaDb } from "@prisma/adapter-mariadb";
import { PrismaClient } from "@/generated/prisma/client";

const globalForPrisma = globalThis as unknown as {
  prisma: PrismaClient | undefined;
  hasLoggedDbError: boolean | undefined;
};

// Creates a single PrismaClient configured with the MariaDB adapter, a pool of 20
// connections, and allowPublicKeyRetrieval enabled by default for local/dev MySQL 8
// caching_sha2_password handshakes (production deployments should use SSL instead).
function createPrismaClient(): PrismaClient {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    throw new Error("DATABASE_URL environment variable is not set");
  }

  const parsedUrl = new URL(connectionString);
  const allowPublicKeyRetrieval =
    process.env.DB_ALLOW_PUBLIC_KEY_RETRIEVAL !== "false";

  const adapter = new PrismaMariaDb({
    host: parsedUrl.hostname,
    port: parsedUrl.port ? Number(parsedUrl.port) : 3306,
    user: decodeURIComponent(parsedUrl.username),
    password: decodeURIComponent(parsedUrl.password),
    database: parsedUrl.pathname.replace(/^\//, ""),
    connectionLimit: 20,
    allowPublicKeyRetrieval,
  });

  const client = new PrismaClient({ adapter });

  // Log the first underlying connection error once so pool errors do not hide the root cause.
  void client.$connect().catch((error) => {
    if (!globalForPrisma.hasLoggedDbError) {
      globalForPrisma.hasLoggedDbError = true;
      console.error("Initial MySQL connection error:", error);
    }
  });

  return client;
}

export const prisma = globalForPrisma.prisma ?? createPrismaClient();

if (process.env.NODE_ENV !== "production") {
  globalForPrisma.prisma = prisma;
}

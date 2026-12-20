import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: "standalone",
  serverExternalPackages: ["mariadb", "@prisma/adapter-mariadb", "node-cron"],
};

export default nextConfig;

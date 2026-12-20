#!/bin/sh
set -e

echo "Waiting for MySQL and running Prisma migrations..."
until npx prisma migrate deploy; do
  echo "Database not ready yet, retrying in 2s..."
  sleep 2
done

echo "Checking if database needs initial seed..."
USER_COUNT=$(node -e '
  const mariadb = require("mariadb");
  const url = new URL(process.env.DATABASE_URL);
  mariadb.createConnection({
    host: url.hostname,
    port: Number(url.port || 3306),
    user: decodeURIComponent(url.username),
    password: decodeURIComponent(url.password),
    database: url.pathname.replace(/^\//, ""),
    allowPublicKeyRetrieval: process.env.DB_ALLOW_PUBLIC_KEY_RETRIEVAL !== "false"
  }).then(async (conn) => {
    const rows = await conn.query("SELECT COUNT(*) AS cnt FROM `User`");
    await conn.end();
    console.log(Number(rows[0].cnt));
  }).catch((err) => {
    console.error(err);
    process.exit(1);
  });
')

if [ "$USER_COUNT" = "0" ]; then
  echo "Empty database detected; running npx prisma db seed..."
  npx prisma db seed
else
  echo "Database already has $USER_COUNT user(s); skipping seed."
fi

echo "Starting Kamar-Taj Refectory on port 3000..."
exec node server.js

PROJECT: Kamar-Taj Refectory – a mess (dining hall) management web app for a college hackathon.
Students opt in/out of meals before a cutoff, get a rotating cryptographic QR code, and staff scan it
at the dining hall. Each meal can be redeemed exactly once. Admins see head-count forecasts,
rebates and food-waste analytics.

STACK (do not add other frameworks without asking):
- Next.js 15 App Router, TypeScript, Tailwind CSS
- MySQL 8 + Prisma ORM (use Prisma migrations, never db push). In raw SQL use UTC_TIMESTAMP(), never NOW()
- Auth: email + password, bcrypt hashing, JWT in an httpOnly cookie
- QR: "qrcode" to generate, "html5-qrcode" to scan; HMAC-SHA256 via Node's built-in crypto
- node-cron for scheduled jobs, Recharts for charts, Vitest for tests

RULES:
1. Keep code simple and readable – I must explain every line in a viva. No clever one-liners.
2. Add a short comment above every function saying what it does and why.
3. All business rules (cutoffs, single-use redemption, rebates) are enforced on the SERVER and in the
   DATABASE, never only in the browser.
4. Store all timestamps in UTC; convert to Asia/Kolkata only for display.
5. Secrets go in .env (and a .env.example with dummy values). Never hard-code secrets.
6. Folder layout: src/app (pages + API routes), src/lib (business logic), prisma/ (schema, seed),
   tests/ (Vitest).
7. After each task, list the files you created or changed and tell me how to test the change manually.
8. Do not do work beyond the task I give you.

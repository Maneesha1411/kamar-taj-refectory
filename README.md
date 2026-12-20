# Kamar-Taj Refectory

**Webster 2026 – E2: The Kamar-Taj Refectory**

A dining-hall management web app where students opt in or out of meals before a server-enforced cutoff, present rotating cryptographic QR passes at the counter, and administrators track live redemptions, head-count forecasts, automated rebates, and food waste.

---

## 1. Problem & Users

College dining halls routinely suffer from four connected problems:

- **Food waste:** Kitchens cook for full enrollment even when many students skip a meal.
- **Last-minute cancellations:** Without hard cutoffs, kitchen prep counts cannot be locked reliably.
- **Double-dipping:** Static meal cards or screenshots allow a single meal entitlement to be scanned more than once.
- **Manual rebates:** Tracking who opted out on time and calculating monthly deductions by hand is error-prone.

**User roles:**
- **Students (`/student`):** Opt in/out of upcoming meals, view a rotating QR pass during service, and check monthly rebate statements.
- **Staff (`/staff/scan`):** Scan student QR passes continuously on a phone/tablet, including offline queueing when Wi-Fi drops.
- **Admin (`/admin`):** Monitor live check-ins, manage meal schedules and planned portions, view head-count forecasts, export monthly billing CSVs, and inspect 14-day food-waste analytics.

---

## 2. Features

- **Cutoff-enforced opt-in/out:** 7-day meal grid with live countdowns and atomic MySQL `UTC_TIMESTAMP()` cutoff enforcement.
- **Head-count forecasting:** Predicts expected turnout per meal from the last 14 `CLOSED` meals of the same type, flagging surplus risk when planned portions exceed forecast by >15%.
- **Rotating HMAC QR passes:** 30-second server-synced QR tokens signed with HMAC-SHA256.
- **Race-proof single redemption:** Database `UNIQUE(bookingId)` constraint + atomic `INSERT IGNORE` prevents concurrent double scans.
- **Mobile-first staff scanner:** Continuous rear-camera scanning (`html5-qrcode`) with `useRef` frame locking and 2.5-second high-contrast feedback.
- **Offline queue & sync:** Service worker caches `/staff/scan`, queues offline scans in IndexedDB, and syncs via `/api/scan/sync` (within a 2-hour window).
- **Live admin dashboard (SSE):** Real-time `EventSource` stream updates redemption counts and shows check-in toasts without refreshing.
- **Automated rebates & monthly billing:** Fixed monthly fee minus opt-out rebates (clamped to `>= 0`) with student statements and admin CSV export.
- **Waste analytics:** 14-day projected vs. consumed chart with shaded waste gap, meal-type waste % breakdown, summary KPIs, and surplus alerts.
- **Rate limiting:** In-memory sliding-window limits on login, scan/sync, and booking toggles.
- **One-command Docker:** Multi-stage Next.js standalone build + MySQL 8 with automatic migrations and initial seed.

---

## 3. Architecture

```mermaid
flowchart LR
    Student["Student Browser (/student, /student/qr)"] -->|"HTTPS / Cookie JWT"| Next["Next.js 15 App Router API"]
    Staff["Staff Phone (/staff/scan)"] -->|"POST /api/scan"| Next
    Staff -.->|"Offline"| SW["Service Worker + IndexedDB Queue"]
    SW -.->|"Back Online: POST /api/scan/sync"| Next
    Admin["Admin Browser (/admin, /analytics, /billing)"] -->|"GET /api/admin/live (SSE)"| Next
    Next -->|"Prisma 7 + MariaDB Adapter"| DB[("MySQL 8 (UTC)")]
    Cron["node-cron (every minute)"] -->|"advanceMealStates()"| Next
```

---

## 4. Meal Cutoff State Machine

Each meal advances automatically (`node-cron` every minute, or manually via `POST /api/admin/advance-states`) through four states using idempotent conditional `UPDATE` queries against MySQL `UTC_TIMESTAMP()`:

```mermaid
stateDiagram-v2
    [*] --> OPEN: Meal created
    OPEN --> LOCKED: cutoffAt <= UTC_TIMESTAMP() (creates MEAL_CHARGE & REBATE)
    LOCKED --> SERVING: serveStartAt <= UTC_TIMESTAMP()
    SERVING --> CLOSED: serveEndAt <= UTC_TIMESTAMP()
    CLOSED --> [*]
```

- **Server-clock cutoff enforcement:** Booking toggles (`POST /api/bookings/toggle`) run a single atomic `INSERT INTO Booking ... SELECT ... FROM Meal WHERE id = ? AND UTC_TIMESTAMP() < cutoffAt ON DUPLICATE KEY UPDATE ...` statement. Because the cutoff check lives inside the SQL write, there is no check-then-act race condition and browser clock tampering has no effect.

---

## 5. QR Cryptographic Flow

- **Token format:** `${userId}.${mealId}.${window}.${signature}`, where `window = Math.floor(Date.now() / 30000)` (server UTC clock).
- **Signing:** `signature = HMAC-SHA256(QR_HMAC_SECRET, "${userId}.${mealId}.${window}")` encoded as `base64url`.
- **Verification:** The server recomputes the HMAC, compares signatures with `crypto.timingSafeEqual` (after checking equal byte lengths), and accepts only `Math.abs(tokenWindow - currentWindow) <= 1` (±1 window tolerance for minor clock skew).
- **Why it cannot be forged or reused:** `QR_HMAC_SECRET` never leaves the server, signatures expire after ~60–90 seconds, and each booking can only be redeemed once in the database.

---

## 6. Double-Scan Protection

Under concurrency, a naive `findFirst()` check followed by `create()` allows multiple simultaneous requests to pass the check before any row is written. Adding a `UNIQUE` constraint on `Redemption.bookingId` and replacing the check-then-insert with a single atomic `INSERT IGNORE INTO Redemption (...) VALUES (...)` guarantees only one insert wins (`affectedRows = 1` → `"OK"`, `affectedRows = 0` → `"ALREADY USED"`).

| 20 concurrent scans (`npm run test:race`) | OK responses | Redemption rows |
| --- | ---: | ---: |
| Before (naive `findFirst` + `create`) | 20 | 20 |
| After (`UNIQUE` on `bookingId` + `INSERT IGNORE`) | 1 | 1 |

---

## 7. Performance & Load Testing

Benchmarked on a **developer laptop, Windows, local Docker MySQL** against a production build (`npm run build && npm start`) using 5 staff scanners, 200 unique scans, and a 100-request duplicate flood:

| Scenario | Concurrency | Throughput | p50 | p95 | p99 | Failures | Duplicate flood | DB check |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | --- | --- |
| Realistic (5 counters) | 5 | 71.6 req/s | 69 ms | 85 ms | 96 ms | 0 | OK=1, ALREADY USED=99 | PASS |
| Stress test | 50 | 52.3 req/s | 925 ms | 1162 ms | 1182 ms | 0 | OK=1, ALREADY USED=99 | PASS |

- **Sub-100 ms realistic target:** At realistic load (5 counters), `p95 = 85 ms`, meeting the sub-100 ms scan target.
- **Zero double redemptions:** Every run passed the DB integrity check (`OK=1, ALREADY USED=99` on the 100-request duplicate flood), confirming `INSERT IGNORE` + `UNIQUE(bookingId)` holds under load.
- **Queueing at high concurrency:** The higher latency at concurrency 50 is queueing rather than errors, matching Little's Law (`requests in flight ≈ throughput × latency` → `50 ≈ 52 req/s × ~1 s`).
- **Hardware sensitivity:** An earlier run showed 49 failures when the laptop was overloaded with other apps; on a clean machine there were 0 failures — results depend on hardware.
- **How to reproduce** (PowerShell):
  ```powershell
  npm run build
  $env:SCAN_RATE_LIMIT_PER_MINUTE="100"; npm start
  # In a second terminal:
  $env:BENCHMARK_CONCURRENCY="5"; npm run benchmark
  $env:BENCHMARK_CONCURRENCY="50"; npm run benchmark
  ```
- See [docs/benchmark.md](docs/benchmark.md) for the saved benchmark summary.

---

## 8. Money Flow, Rate Limiting & Live Dashboard

- **Money flow & rebates:** Every student has a fixed monthly fee (`MONTHLY_FEE_PAISE`). When a meal moves `OPEN → LOCKED`, a single transaction uses `INSERT IGNORE` + `UNIQUE(userId, mealId, type)` to create `MEAL_CHARGE` entries for `OPTED_IN` bookings and `REBATE` entries for `OPTED_OUT` bookings. Students with no `Booking` row receive neither. Final monthly due is `max(0, MONTHLY_FEE_PAISE - sum(REBATE))` (never negative).
- **Rate limiting:** `src/lib/rateLimit.ts` enforces an in-memory sliding window (`POST /api/auth/login`: 5/min per IP + email; `POST /api/scan` & `/api/scan/sync`: `SCAN_RATE_LIMIT_PER_MINUTE`, default `60`/min per staff user; `POST /api/bookings/toggle`: 30/min per student). In-memory limits reset on restart and do not share across multiple servers (production would use Redis). Set `RATE_LIMIT_DISABLED=true` in `NODE_ENV=test` to bypass limits during tests.
- **Live admin dashboard:** `/admin` subscribes to `GET /api/admin/live` (`EventSource`, 25 s heartbeat) backed by an in-process `EventEmitter` (`src/lib/liveEvents.ts`). This works for a single server; multiple servers would require Redis pub/sub.

---

## 9. Testing

- **Full test suite (25 tests across 7 files):**
  ```bash
  npm test
  ```
  Covers QR signing/expiry (`tests/qr.test.ts`), double-scan race protection (`tests/doubleScan.test.ts`), cutoff/idempotency/validation (`tests/cutoff.test.ts`), forecast math (`tests/forecast.test.ts`), billing math (`tests/billing.test.ts`), offline sync (`tests/scanSync.test.ts`), and rate limiting (`tests/rateLimit.test.ts`).
- **Concurrency race test alone:**
  ```bash
  npm run test:race
  ```
- **Load benchmark (against `npm run build && npm start`):**
  ```bash
  npm run benchmark
  ```

---

## 10. Failure Modes & Recovery

- **Server down during a meal cutoff:** `advanceMealStates()` compares `cutoffAt`, `serveStartAt`, and `serveEndAt` against `UTC_TIMESTAMP()` using idempotent conditional updates, so missed `node-cron` ticks catch up automatically on the next run without duplicating ledger entries.
- **Scanner loses Wi-Fi mid-service:** `/staff/scan` is cached by `public/sw.js` (active in production builds after the first online visit). Offline scans are stored in IndexedDB with `scannedAtMs` and shown as amber **"Queued – will verify when online"**, then auto-synced via `POST /api/scan/sync` (accepting timestamps from the last 2 hours and rejecting future timestamps).
- **MySQL container restarts (`caching_sha2_password`):** After a restart, MySQL's `caching_sha2_password` authentication cache is empty, so the first login needs a full handshake, which requires SSL or RSA public-key retrieval. `src/lib/prisma.ts` enables `allowPublicKeyRetrieval: true` (configurable via `DB_ALLOW_PUBLIC_KEY_RETRIEVAL`, with SSL recommended in production) and logs the first connection error once.
- **Camera decodes duplicate QR frames:** `StaffScannerClient` uses synchronous `useRef` locks (`isBusyRef` and a 10-second `lastScannedRef` cooldown) and pauses `html5-qrcode` during the 2.5-second overlay so repeated frames never trigger a second `/api/scan`.
- **Phone testing over HTTPS:** Camera `getUserMedia` requires HTTPS or `localhost`. For mobile testing against a local server, use `cloudflared tunnel --url http://localhost:3000` or `ngrok http 3000`.

---

## 11. Quick Start

### Option A: One-command Docker
```powershell
# Optional: customize secrets without overwriting your local dev .env
Copy-Item .env.docker.example .env.docker   # or: cp .env.docker.example .env.docker
docker compose up --build
```
This starts MySQL 8 (`kamar-taj-mysql`) and the Next.js app (`kamar-taj-app`), waits for MySQL to be healthy, runs `npx prisma migrate deploy`, seeds the database if empty, and serves the app at [http://localhost:3000](http://localhost:3000).

### Option B: Local Development
```bash
cp .env.example .env
docker compose up -d mysql
npm install
npx prisma migrate deploy
npx prisma db seed
npm run dev
```

Optional dev demo helpers:
- `npm run seed:history` — Populates 14 closed historical days and realistic upcoming bookings/planned portions.
- `npm run demo:serve-now` — Moves today's dinner to `SERVING` and opts in `student1`–`student5` (pass `-- --reset` to clear redemptions).
- `npm run demo:reset` — Restores base seed + history before a demo.

### Demo Accounts (password: `password123`)
- **Admin:** `admin@kamartaj.edu` → `/admin`
- **Staff:** `staff1@kamartaj.edu`, `staff2@kamartaj.edu` → `/staff`
- **Students:** `student1@kamartaj.edu` … `student10@kamartaj.edu` → `/student`

---

## 12. Project Structure

```text
├── docker/             # MySQL init grant script and container entrypoint.sh
├── docs/               # Benchmark results (benchmark.md)
├── prisma/             # Prisma schema, migrations, seed, and dev demo scripts
├── public/             # Static assets and offline service worker (sw.js)
├── src/
│   ├── app/            # Next.js 15 App Router pages and API routes
│   ├── components/     # Client UI components (meal grid, scanner, admin charts)
│   └── lib/            # Business logic (auth, bookings, qr, scan, mealState, billing, forecast, rateLimit, liveEvents)
└── tests/              # Vitest unit/integration tests and load benchmark
```

---

## 13. Problems Faced During Development

See [PROBLEMS.md](PROBLEMS.md) for a log of 16 real issues encountered and resolved during development.

---

## 14. Tool & Library Disclosure

- **Core:** Next.js 15 (`next`), React 19 (`react`, `react-dom`), TypeScript, Tailwind CSS (`tailwindcss`, `@tailwindcss/postcss`), ESLint
- **Database:** MySQL 8, Prisma 7 (`prisma`, `@prisma/client`), MariaDB driver adapter (`@prisma/adapter-mariadb`, `mariadb`), `dotenv`
- **Auth & Validation:** `bcryptjs`, `jsonwebtoken`, `zod`
- **QR, Scheduling, Charts & Testing:** `qrcode`, `html5-qrcode`, Node.js built-in `crypto`, `node-cron`, `recharts`, `vitest`, `tsx`
- **AI Assistance:** Built with Google Antigravity IDE using Gemini Hydrogen, with Claude used for planning and review.
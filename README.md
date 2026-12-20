# Kamar-Taj Refectory

## Quick start (Docker)

Run the entire stack (MySQL 8 + Next.js app + automatic migrations & initial seed) with one command:

```bash
cp .env.docker.example .env   # optional: customize secrets before starting
docker compose up --build
```

Then open [http://localhost:3000/login](http://localhost:3000/login) and sign in with any demo account (password for all accounts: `password123`):

- **Admin**: `admin@kamartaj.edu` → `/admin`
- **Staff**: `staff1@kamartaj.edu`, `staff2@kamartaj.edu` → `/staff`
- **Students**: `student1@kamartaj.edu` … `student10@kamartaj.edu` → `/student`

## How to Run Locally (Development)

1. Copy `.env.example` to `.env` and fill in your secrets:
   ```bash
   cp .env.example .env
   ```
2. Start the local MySQL 8 database:
   ```bash
   docker compose up -d
   ```
3. Install dependencies:
   ```bash
   npm install
   ```
4. Run the development server:
   ```bash
   npm run dev
   ```
5. Open [http://localhost:3000](http://localhost:3000) in your browser.

## Meal State Machine

Each meal advances automatically through four states based on UTC timestamps (`node-cron` every minute, or manually via `POST /api/admin/advance-states`):

```mermaid
stateDiagram-v2
    [*] --> OPEN: Meal created
    OPEN --> LOCKED: cutoffAt <= UTC_TIMESTAMP() (creates MEAL_CHARGE entries)
    LOCKED --> SERVING: serveStartAt <= UTC_TIMESTAMP()
    SERVING --> CLOSED: serveEndAt <= UTC_TIMESTAMP()
    CLOSED --> [*]
```

## Double-scan protection

Each meal booking can be redeemed at most once, even under concurrent scans. `Redemption.bookingId` has a `UNIQUE` database constraint and `scanMealToken` uses a single atomic `INSERT IGNORE INTO Redemption ...` statement so MySQL guarantees only one insert succeeds (`affectedRows = 1`) and all concurrent duplicates are rejected (`affectedRows = 0`, `"ALREADY USED"`).

| 20 concurrent scans (`npm run test:race`) | OK responses | Redemption rows |
| --- | ---: | ---: |
| Before (naive `findFirst` + `create`) | 20 | 20 |
| After (`UNIQUE` on `bookingId` + `INSERT IGNORE`) | 1 | 1 |

## Testing the Staff QR Scanner on a Phone

Browser camera access (`getUserMedia` used by `html5-qrcode` on `/staff/scan`) **only works on HTTPS or `localhost`**. Opening `http://<your-laptop-ip>:3000/staff/scan` on a phone over plain HTTP will fail to start the camera.

To test on a phone, expose your local Next.js server over an HTTPS tunnel:

- **Cloudflare Tunnel (`cloudflared`)**:
  ```bash
  cloudflared tunnel --url http://localhost:3000
  ```
- **ngrok**:
  ```bash
  ngrok http 3000
  ```

Open the generated `https://...` URL on your phone, log in as `staff1@kamartaj.edu` / `password123`, and navigate to `/staff/scan`.

## Money Flow & Rebates

- Every student has a fixed monthly mess fee (`MONTHLY_FEE_PAISE` in `.env`).
- When a meal transitions from `OPEN` to `LOCKED` at `cutoffAt`, a single database transaction creates:
  - A `MEAL_CHARGE` ledger entry (`pricePaise`) for each `OPTED_IN` booking.
  - A `REBATE` ledger entry (`pricePaise`) for each `OPTED_OUT` booking.
- Ledger entries use a `UNIQUE` constraint on `(userId, mealId, type)` with `INSERT IGNORE`, so re-running state transitions never creates duplicate entries.
- **No booking row**: A student with no `Booking` row for a meal receives neither a charge nor a rebate.
- **Monthly statement**: `finalAmountDue = max(0, MONTHLY_FEE_PAISE - sum(REBATE))` — the final amount due can never go below `0`. Opted-in no-shows earn no rebate.

## Offline Staff Scanner & Trade-offs

- `/staff/scan` registers `/sw.js` to cache the scanner page and static assets so it keeps loading when Wi-Fi drops. (Service workers work best on a production build: run `npm run build && npm start`, open `/staff/scan`, then toggle **Offline** in Chrome DevTools → Network.)
- **Why offline scans are queued**: `QR_HMAC_SECRET` must stay on the server, so the client cannot verify HMAC signatures offline. Instead, offline scans are trusted temporarily, saved with `scannedAtMs` in IndexedDB, and shown as amber **"Queued – will verify when online"**.
- **Sync & 2-hour window**: When connectivity returns, `/api/scan/sync` verifies each token against its recorded `scannedAtMs` window and redeems atomically via `INSERT IGNORE`. Scan timestamps are restricted to the **last 2 hours** (and never in the future) to limit the replay/clock-backdating window while still covering a full meal service.

## Rate Limiting

- `src/lib/rateLimit.ts` uses an in-memory sliding window (`POST /api/auth/login`: 5/min per IP + email; `POST /api/scan` & `/api/scan/sync`: configurable via `SCAN_RATE_LIMIT_PER_MINUTE`, default `60`/min per staff user; `POST /api/bookings/toggle`: 30/min per student).
- **Trade-off**: In-memory rate limits reset on server restart and are not shared across multiple server instances; a multi-server production deployment would back the limiter with Redis.
- In test environments (`NODE_ENV === "test"`), set `RATE_LIMIT_DISABLED=true` to bypass limits during unit/race tests. For benchmarks against a production build (`npm run build && npm start`), set `SCAN_RATE_LIMIT_PER_MINUTE` (or spread scans across multiple staff scanners via `npm run benchmark`).

## Performance & Load Testing

Benchmarked on a **developer laptop, Windows, local Docker MySQL** against a production build (`npm run build && npm start`) using 5 staff scanners, 200 unique scans, and a 100-request duplicate flood:

| Scenario | Concurrency | Throughput | p50 | p95 | p99 | Failures | Duplicate flood | DB check |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | --- | --- |
| Realistic (5 counters) | 5 | 71.6 req/s | 69 ms | 85 ms | 96 ms | 0 | OK=1, ALREADY USED=99 | PASS |
| Stress test | 50 | 52.3 req/s | 925 ms | 1162 ms | 1182 ms | 0 | OK=1, ALREADY USED=99 | PASS |

- **Sub-100 ms realistic target**: At realistic load (5 counters), `p95 = 85 ms`, meeting the sub-100 ms scan target.
- **Zero double redemptions**: Every run passed the DB integrity check (`OK=1, ALREADY USED=99` on the 100-request duplicate flood), confirming `INSERT IGNORE` + `UNIQUE (bookingId)` holds under load.
- **Queueing at high concurrency**: The higher latency at concurrency 50 is queueing rather than errors, matching Little's Law (`requests in flight ≈ throughput × latency` → `50 ≈ 52 req/s × ~1 s`).
- **Hardware sensitivity**: An earlier run showed 49 failures when the laptop was overloaded with other apps; on a clean machine there were 0 failures — results depend on hardware.
- **How to reproduce** (PowerShell):
  ```powershell
  npm run build
  $env:SCAN_RATE_LIMIT_PER_MINUTE="100"; npm start
  # In a second terminal:
  $env:BENCHMARK_CONCURRENCY="5"; npm run benchmark
  $env:BENCHMARK_CONCURRENCY="50"; npm run benchmark
  ```

## Live Admin Dashboard (Server-Sent Events)

- `/admin` subscribes to `GET /api/admin/live` (`EventSource`) for real-time scan check-in toasts and meal-state updates without refreshing.
- **Trade-off**: `src/lib/liveEvents.ts` uses an in-process Node.js `EventEmitter`, which works for a single server instance; running multiple app servers behind a load balancer would require Redis pub/sub.

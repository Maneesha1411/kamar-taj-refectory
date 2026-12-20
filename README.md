# Kamar-Taj Refectory

## How to Run Locally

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

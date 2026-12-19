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

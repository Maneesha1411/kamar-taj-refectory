# Problems & Lessons Learned

This log records the real engineering issues encountered while building Kamar-Taj Refectory.
The three most important problems were **#6** (the concurrent double-scan race condition), **#16** (MySQL 8 `caching_sha2_password` connection failures after container restart), and **#5** (Next.js Edge runtime bundling of Node-only modules).

---

### 1. Docker container name conflict after renaming the project folder
- **Symptom:** `docker compose up` failed because a container named `kamar-taj-mysql` already existed.
- **Cause:** Renaming the project directory created a new Compose project while the old `kamar-taj-mysql` container was still running.
- **Fix:** Removed the old container (`docker rm -f kamar-taj-mysql`) and started Compose again.
- **Lesson:** Explicit `container_name` values collide across directories until the old container is removed.

### 2. Prisma `migrate dev` failed with `P3014`
- **Symptom:** `npx prisma migrate dev` errored with `P3014` because the shadow database could not be created.
- **Cause:** The non-root MySQL user (`refectory`) lacked privileges to create temporary shadow databases.
- **Fix:** Granted the app user privileges with a manual `docker exec ... GRANT ALL PRIVILEGES` command, then added `docker/mysql-init/01-grant.sql` so new setups get the same grant.
- **Lesson:** Prisma's shadow database needs `CREATE`/`DROP` privileges for the migration user in development.

### 3. Broken `docker-compose.yml` indentation and missing `volumes` section
- **Symptom:** `docker compose up` rejected `docker-compose.yml` with a YAML/schema validation error.
- **Cause:** The top-level `volumes:` section was missing and service keys were misaligned.
- **Fix:** Corrected the YAML indentation and declared `volumes: mysql_data:` at the root level.
- **Lesson:** Always validate `docker-compose.yml` structure after editing nested service keys.

### 4. Prisma Studio showed meal times 5.5 hours early
- **Symptom:** Cutoff and serving times in Prisma Studio appeared 5 hours 30 minutes earlier than expected IST times.
- **Cause:** Timestamps were stored in UTC as designed, and Prisma Studio displayed raw UTC values without IST conversion.
- **Fix:** Verified via API responses and tests that stored UTC values were exact; no database change needed.
- **Lesson:** Verify stored UTC timestamps through the app or API before assuming a timezone bug in a database viewer.

### 5. Edge runtime bundling error after adding `node-cron`
- **Symptom:** Next.js crashed with `Can't resolve 'string_decoder'`, `node:crypto UnhandledSchemeError`, and `Can't resolve 'child_process'` traced through `src/instrumentation.ts`.
- **Cause:** Next.js bundles `instrumentation.ts` for both Edge and Node.js runtimes, so static imports of `node-cron`, `mealState.ts`, and `mariadb` leaked into the Edge bundle.
- **Fix:** Moved cron setup into `src/lib/cron.ts`, dynamically imported it inside `register()` only when `process.env.NEXT_RUNTIME === "nodejs"`, and added `mariadb`, `@prisma/adapter-mariadb`, and `node-cron` to `serverExternalPackages` in `next.config.ts`.
- **Lesson:** Never statically import Node-only modules in `instrumentation.ts`; gate with `NEXT_RUNTIME` and dynamic `import()`.

### 6. Double-scan race condition
- **Symptom:** Firing 20 concurrent scans of one QR token produced 20 `OK` responses and 20 `Redemption` rows.
- **Cause:** The naive `findFirst` check-then-insert allowed all 20 requests to pass the check before any row was inserted.
- **Fix:** Added a `UNIQUE` constraint on `Redemption.bookingId` and replaced `findFirst` + `create` with a single atomic `INSERT IGNORE`, yielding `1 OK` and `1` row.
- **Lesson:** Enforce single-use invariants in the database with constraints and atomic statements, never in application-level read-then-write checks.

### 7. Scans returned HTTP 500 after adding the `UNIQUE` constraint
- **Symptom:** `POST /api/scan` inserted the `Redemption` row and then crashed with HTTP 500 (partial failure).
- **Cause:** The running `next dev` server still held a stale Prisma client generated before the schema migration.
- **Fix:** Ran `npx prisma generate` and restarted the dev server.
- **Lesson:** Always regenerate the Prisma client and restart the dev server after schema migrations.

### 8. OneDrive broke the `.next` folder (`EINVAL readlink`)
- **Symptom:** Next.js dev/build failed with `EINVAL: invalid argument, readlink` inside `.next`.
- **Cause:** OneDrive's cloud-placeholder sync interfered with symlinks/junctions inside `.next`.
- **Fix:** Deleted `.next` and enabled **Always keep on this device** for the project folder.
- **Lesson:** Keep build output directories pinned locally when working inside a OneDrive-synced folder.

### 9. Scanner flashed green then immediately red (`ALREADY USED`)
- **Symptom:** Holding a valid QR in front of `/staff/scan` flashed green `OK` and immediately turned red `ALREADY USED`.
- **Cause:** `html5-qrcode` decoded the same frame repeatedly and the client's duplicate guard relied on asynchronous React state.
- **Fix:** Added synchronous `useRef` locks (`isBusyRef` and `lastScannedRef` with a 10-second cooldown) and paused/resumed the scanner during the 2.5-second overlay.
- **Lesson:** Use `useRef` instead of React state for high-frequency camera frame locks.

### 10. Phone couldn't reach the dev server
- **Symptom:** Opening the laptop's LAN address (http://192.168.1.115:3000) on my phone timed out.
- **Cause:** Windows Firewall was blocking inbound connections to port 3000 because the Wi-Fi was set to a Public network profile. Also, browsers only allow the camera on HTTPS or localhost, so a phone can't be the scanner over plain http.
- **Fix:** Set the Wi-Fi network profile to Private and allowed inbound TCP port 3000 in Windows Firewall. For testing, the phone showed the student QR (over the LAN) and the laptop webcam ran the staff scanner on localhost, where the camera is allowed.
- **Lesson:** Check the firewall and network profile when other devices can't reach a dev server, and remember that camera access needs HTTPS or localhost.

### 11. Form text invisible in Windows dark mode
- **Symptom:** Typed text in `/login`, `/register`, and `/admin` inputs appeared white on a white background.
- **Cause:** Starter `globals.css` had a `@media (prefers-color-scheme: dark)` rule setting `--foreground` to light text.
- **Fix:** Removed the dark-mode override, set `color-scheme: light`, and added explicit `bg-white text-gray-900` and `placeholder:text-gray-400` classes.
- **Lesson:** Set `color-scheme: light` and explicit input text/background colors instead of relying on OS defaults.

### 12. `node-cron` logged ~500 "missed execution" warnings after laptop sleep
- **Symptom:** After waking the laptop from sleep, `node-cron` printed hundreds of missed-execution warnings.
- **Cause:** The system clock jumped forward while the process was suspended.
- **Fix:** No code change needed because `advanceMealStates()` uses idempotent `UTC_TIMESTAMP()` conditional updates.
- **Lesson:** Idempotent, timestamp-driven state transitions recover cleanly from missed cron ticks.

### 13. Reloading `/staff/scan` while offline showed Chrome's offline page
- **Symptom:** Hard-reloading `/staff/scan` while offline in dev showed Chrome's offline error page.
- **Cause:** The service worker only caches assets after an initial online visit and is intended for production builds (`npm run build && npm start`).
- **Fix:** Documented production testing; when connectivity drops while the page is open, offline queueing and sync work as designed (3 offline scans → `1 OK`, `2 already used`).
- **Lesson:** Test service worker offline caching against a production build after at least one online load.

### 14. Load test showed failures on an overloaded laptop vs. 0 failures on a clean machine
- **Symptom:** An initial concurrency-50 run had 49 failures and `p95 ≈ 1.5 s`; a clean run had `0` failures (`p50 = 925 ms`, `p95 = 1162 ms`), and realistic concurrency-5 load achieved `p95 = 85 ms`.
- **Cause:** Background apps starved the first run, and the higher latency at concurrency 50 is queueing predicted by Little's Law (`requests in flight ≈ throughput × latency`, `50 ≈ 52 req/s × ~1 s`).
- **Fix:** Closed competing apps, used 5 staff scanners to match real counters, and documented both runs in `README.md` and `docs/benchmark.md`.
- **Lesson:** Benchmark on a clean machine and distinguish queueing latency from server errors.

### 15. Docker build failed at `npm ci` (`Could not find Prisma Schema`)
- **Symptom:** `RUN npm ci` in the `deps` stage failed because `postinstall` (`prisma generate`) could not find `prisma/schema.prisma`.
- **Cause:** `deps` only copied `package.json` and `package-lock.json` before running `npm ci`.
- **Fix:** Used `npm ci --ignore-scripts` in `deps` and ran `npx prisma generate` explicitly in `builder` after `COPY . .`.
- **Lesson:** Skip `postinstall` in Docker dependency-caching stages and run codegen after copying the source.

### 16. App couldn't connect after MySQL container restart
- **Symptom:** After restarting MySQL, the MariaDB adapter failed with `pool failed to retrieve a connection (active=0)` until `npx prisma migrate status` ran first.
- **Cause:** After a restart, MySQL's `caching_sha2_password` authentication cache is empty, so the first login needs a full handshake, which requires SSL or RSA public-key retrieval.
- **Fix:** Passed `allowPublicKeyRetrieval: true` (configurable via `DB_ALLOW_PUBLIC_KEY_RETRIEVAL`, recommending SSL in production) and logged the first underlying connection error once in `src/lib/prisma.ts`.
- **Lesson:** Configure `allowPublicKeyRetrieval` for local/dev MySQL 8 with `mariadb` and use SSL in production.

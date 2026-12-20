# Performance & Load Testing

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

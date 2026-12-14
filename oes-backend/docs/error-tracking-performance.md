# Error tracking overhead (docs/error-tracking-api.md)

Measured on a developer laptop (Intel Core i7-1165G7, 8 logical cores, 16 GB, Windows 11, Node
22.17), not on production-like infrastructure. The laptop was also running the load generator
processes and an editor, so latency figures at 1,000 connections are dominated by the machine, not
by the tracker (see the notes). The Sentry transport is a stub: no network was used, and no real
Sentry server was involved. What this evidence supports: the tracker's cost per call, that it stays
bounded in an error storm, and that a failing or hanging transport never fails a request. It does
not measure Sentry's own ingestion or any network effect.

## 1. Cost per call (CPU time, `npx tsx scripts/error-tracking-microbench.ts`)

Three runs of a tight loop (CPU microseconds per call, user + system):

| Call | Run 1 | Run 2 | Run 3 |
| --- | ---: | ---: | ---: |
| `captureException`, tracker off (no DSN) | 0.07 | 0.16 | 0.00 |
| `addBreadcrumb`, tracker off | 0.00 | 0.00 | 0.15 |
| `captureException`, rate limited (the storm case) | 12.8 | 13.3 | 12.8 |
| `captureException`, sent (context built, event queued) | 541 | 847 | 572 |
| `addBreadcrumb`, tracker on | 3.9 | 6.9 | 3.3 |
| `sanitizeForTracking`, small object | 3.8 | 5.5 | 4.5 |

Reading it:

- **Without a DSN the tracker costs nothing measurable** (the calls return at once).
- **A reported error costs about 0.5 to 0.85 ms of CPU** (building tags and contexts, the SDK's stack
  parsing and scope work, sanitizing). That is paid at most `ERROR_TRACKING_MAX_EVENTS_PER_MINUTE`
  times a minute per process (default 30), so the worst case is about 25 ms of CPU a minute.
- **Once the limit is reached an error costs about 13 microseconds** (the sliding-window check), so a
  storm of thousands of identical errors cannot turn the tracker into the load.
- A breadcrumb (one per instrumented operation, kept per request) costs about 3 to 7 microseconds.

## 2. Request load at 1,000 concurrent connections (`npm run error-tracking:load-test`)

12,000 requests, 1,000 concurrent keep-alive connections from 4 client processes over a local
named pipe, the real correlation / request-logger / error-logger / error-handler middleware and the
real instrumented service wrapper, no database. One pass (the machine is saturated at this
concurrency, p95 and p99 are queueing time):

| Run | req/s | p50 ms | p95 ms | p99 ms | 5xx answered | failed | reported | dropped | CPU us/req |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| off (tracker disabled) | 556 | 677 | 9,332 | 12,719 | 0 | 0 | 0 | 0 | 1,052 |
| idle (on, no errors) | 759 | 637 | 5,526 | 7,583 | 0 | 0 | 0 | 0 | 941 |
| errors-5pct | 524 | 795 | 7,782 | 14,221 | 600 | 0 | 10 | 590 | 1,112 |
| storm-off (all fail, tracker disabled) | 550 | 1,022 | 6,322 | 10,046 | 12,000 | 0 | 0 | 0 | 1,324 |
| error-storm (all fail, tracker on) | 495 | 1,152 | 5,490 | 9,854 | 12,000 | 0 | 10 | 11,990 | 1,359 |
| transport-failing (storm, every send rejected) | 433 | 1,573 | 6,714 | 9,498 | 12,000 | 0 | 10 | 11,990 | 1,503 |
| transport-hanging (storm, sends never answer) | 554 | 1,040 | 7,082 | 9,777 | 12,000 | 0 | 10 | 11,990 | 1,293 |

What it shows:

- **No request failed in any run** (`failed` = 0: a request either got its 200 or the 500 the test
  asked for). That includes a transport that rejects every send and one that never answers: tracking
  never blocks or fails an exam request. A storm of 12,000 errors produced **10** reports; the
  rest were dropped by the rate limit and counted.
- **Compare a storm with a storm**, not with the error-free run: a failing request is more expensive
  by itself (an ERROR log line with the stack). `storm-off` (1,324 CPU us/request) against
  `error-storm` (1,359) puts the tracker at about 35 microseconds a request in a storm, inside the
  run-to-run noise of this machine (the three storm runs span 1,293 to 1,503).
- **The throughput and latency columns are not a precise overhead measurement.** The laptop is
  saturated (p95 of 5 to 9 seconds is queueing, and `idle` came out faster than `off`), so
  differences of a few hundred microseconds a request cannot be separated from noise at this
  concurrency. The CPU-per-call table above is the reliable number; a proper overhead figure for
  the expected 1,000+ concurrent exam workload needs a run against a deployed, production-sized
  environment.

## 3. Behavior under failure (also covered by tests)

- A tracker with a transport that rejects every send answers 30 parallel failing requests normally
  and `captureException` returns without waiting (`tests/unit/error-tracker.test.ts`,
  `tests/integration/error-tracking.test.ts`).
- The SDK's own flush timers are unref'd. During the load test that let Node exit while a never-
  answering transport was being flushed at shutdown; the script now keeps the loop alive, and in the
  application the shutdown hook waits at most 2 seconds for the flush
  (`app.onClose` in `server.ts`).
- The SDK buffers a bounded number of events; with the rate limits above, memory use stays flat in a
  storm (the dropped counter, not a queue, absorbs it).

## How to reproduce

```
npx tsx scripts/error-tracking-microbench.ts
REQUESTS=12000 npx tsx scripts/error-tracking-load-test.ts   # all seven runs
ONLY=storm-off,error-storm npx tsx scripts/error-tracking-load-test.ts
```

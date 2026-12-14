# Structured logging: performance evidence

What the correlation middleware, the request/error loggers and the sanitizer cost an exam-time request.
Reproduce with `npm run logging:load-test` (no database, no network beyond local sockets).

**Machine:** Windows 11 laptop, Node v22.17.1, one process for the server and four client processes on
the same machine (so the numbers are conservative: the load generator competes for the same CPU).
Connections: a Windows named pipe (loopback TCP on Windows refuses more than a few hundred simultaneous
connects, which would measure the operating system).

## 1. Cost of one log line (micro-benchmark, 200,000 lines, request context active)

| Case                                     | Per line | Lines per second |
| ---------------------------------------- | -------- | ---------------- |
| level `silent` (call is skipped)         | 0.01 µs  | > 90 million     |
| INFO to a null sink                      | 5.3 µs   | 187,000          |
| INFO to an asynchronous file (SonicBoom) | 7.5 µs   | 134,000          |
| plain pino, no context, for reference    | 1.8 µs   | 550,000          |
| sanitizer, small clean object            | 0.5 µs   |                  |
| sanitizer, nested object with a secret   | 8.9 µs   |                  |

The first implementation used pino's `redact` with wildcard paths, which alone cost about 12 µs per
line (17 µs per line in total). The central sanitizer masks the same keys, at any depth, faster, so
`redact` was removed. A busy exam API writes one request line and one or two events per request:
about 20 µs of CPU per request, far below the cost of the database round trip that request makes.

## 2. 1,000 concurrent connections (20,000 answer-save style requests, three runs)

Each request goes through the real correlation, request-logger, context and error-logger middleware and
logs one business event plus the request line. Modes: `silent` (level silent), `info` (asynchronous file
sink), `debug` (two more lines per request), `failing-sink` (INFO, the sink throws on every write).

| Run | Mode         | Req/s | p50 ms | p95 ms | Failed |
| --- | ------------ | ----- | ------ | ------ | ------ |
| 1   | silent       | 1,556 | 300    | 1,243  | 0      |
| 1   | info         | 1,672 | 336    | 1,177  | 0      |
| 1   | debug        | 1,600 | 325    | 1,240  | 0      |
| 1   | failing-sink | 1,491 | 379    | 1,205  | 0      |
| 2   | silent       | 1,496 | 308    | 1,364  | 0      |
| 2   | info         | 1,585 | 313    | 1,262  | 0      |
| 2   | debug        | 1,608 | 326    | 1,261  | 0      |
| 2   | failing-sink | 1,369 | 385    | 1,617  | 0      |
| 3   | silent       | 1,508 | 297    | 1,332  | 0      |
| 3   | info         | 1,584 | 323    | 1,279  | 0      |
| 3   | debug        | 1,652 | 332    | 1,170  | 0      |
| 3   | failing-sink | 1,303 | 411    | 1,415  | 0      |

Reading it honestly:

- INFO and DEBUG are **indistinguishable from silent** at this load: throughput is 105 to 107% of silent
  in all three runs, which is run-to-run noise (the box is saturated by 1,000 connections and five
  processes). INFO wrote 13.6 MB for 20,000 requests (about 680 bytes per request, two lines).
- **A failing sink never failed a request**: 0 failures in every run, with the sink throwing on every
  write. Its lower throughput (86 to 96% of silent) is most likely the cost of throwing and catching an exception
  for every line, which a real sink failure would not do on every write (not isolated here).
- The absolute latency (p50 about 300 ms) is the saturated test machine, not the logger: the same run with
  logging off has the same latency. Do not read it as a production figure.
- This test does not include the database. The only database-side cost of correlation is one
  `set_config` statement at the start of each transaction opened inside an operation (one more round
  trip to the database; not measured under load here).

## 3. What was not measured

The log shipper and the platform (OpenSearch/Loki/CloudWatch) were not run: they are separate processes
that read stdout, so they cannot slow a request. Sizing the platform for 1,000+ concurrent exams is a
capacity question for the platform team. Measured here: about 680 bytes and two lines per answer save at
INFO.

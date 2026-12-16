# Browser support matrix and cross-browser testing

The single source of truth for which browsers OES supports and how that is verified. Keep these
four in step: this table, `browserslist` in `package.json`, the projects in
`playwright.config.ts`, and `oes-backend/tests/integration/browser-compat.test.ts`.

## Support policy

| Tier                      | Meaning                                                        | Verified by                            |
| ------------------------- | -------------------------------------------------------------- | -------------------------------------- |
| **Tier 1 (supported)**    | Every feature works. A defect here blocks release.             | Automated on every PR (Playwright, CI) |
| **Tier 2 (best effort)**  | Expected to work; defects are fixed but do not block release.  | Manual spot check before major release |
| **Unsupported**           | Not tested. A "browser not supported" notice is acceptable.    | None                                   |

Versions are the **minimum**; the latest two stable releases are always expected to work.

## Matrix

| Browser (engine)            | Desktop (Win / macOS / Linux) | Mobile                  | Tier | Automated project |
| --------------------------- | ----------------------------- | ----------------------- | ---- | ----------------- |
| Chrome (Chromium)           | 111+                          | Android 111+ (Pixel 7)  | 1    | `chromium`, `mobile-chrome` |
| Edge (Chromium)             | 111+                          | n/a                     | 1    | covered by `chromium` (same engine) |
| Firefox (Gecko)             | 115 ESR+                      | Android: Tier 2         | 1    | `firefox`         |
| Safari (WebKit)             | 16.4+ (macOS)                 | iOS / iPadOS 16.4+      | 1    | `webkit`, `mobile-safari` |
| Samsung Internet            | n/a                           | 21+                     | 2    | manual            |
| Opera, Brave, Vivaldi       | current                       | current                 | 2    | manual (Chromium) |
| Internet Explorer, legacy Edge, Opera Mini, UC Browser | n/a | n/a              | Unsupported | none |

Why these floors: Chrome/Edge 111, Firefox 115 and Safari 16.4 are the first versions that all
ship CSS container queries, `:has()`, `color-mix()` and `AbortSignal.timeout`, which the app
relies on. Safari 16.4 is also the first iOS release that allows web-push and stable
`structuredClone`/`crypto.randomUUID` behaviour. The smoke suite asserts these capabilities in
every engine, so a floor cannot drift unnoticed.

### Exam-taking constraints

The exam runner (`features/student-exam-runner`) uses fullscreen and visibility events for
proctoring. Fullscreen on **iPhone Safari** is not available for arbitrary elements, so
fullscreen-dependent proctoring rules must be validated per device class. Until that is
decided, students on iPhone should be directed to a desktop browser or iPad for proctored
exams. This is an open product question, not something the test suite can settle.

## What is automated

`npm run build && npm run test:browsers` runs `e2e/cross-browser/*.pw.ts` against the production
bundle in Chromium, Firefox, WebKit and two mobile emulations. The API is stubbed at the network
layer, so no backend or database is required. The suite checks:

- the bundle boots and public routes render with no uncaught script errors;
- an unknown route still renders a heading, not a blank page;
- required platform APIs and CSS features exist (the floors above);
- session storage works;
- every API call carries `X-Correlation-ID`.
- responsive layout: see `docs/responsive-design.md`.

The backend contract each browser depends on is covered separately by
`oes-backend/tests/integration/browser-compat.test.ts`: CORS preflights shaped like Chromium,
Firefox and Safari send them, credentialed CORS (never `*`), exposed troubleshooting headers and
baseline security headers.

CI: `.github/workflows/frontend-cross-browser.yml` runs the suite on every pull request touching
`oes-frontend/`, and nightly against the default branch. The HTML report and traces upload as an
artifact on failure.

## Running locally

```
npm run test:browsers:install     # once; downloads the three engines
npm run build
npm run test:browsers                          # all projects
npm run test:browsers -- --project=webkit      # one engine
npm run test:browsers -- --ui                  # debug
```

## Limits (what this does not prove)

- Playwright's WebKit is the engine, not Safari the product; real-device iOS behaviour (the
  on-screen keyboard, fullscreen, background tab throttling) needs a manual pass or a device cloud.
- Mobile projects are emulations (viewport, user agent, touch), not real devices.
- Samsung Internet and other Tier 2 browsers are manual.
- The suite is a smoke test. Visual regression and per-feature flows are not included.

## Changing the matrix

1. Edit the table above.
2. Update `browserslist` in `package.json` and `build.target` in `vite.config.ts`.
3. Add or remove the matching project in `playwright.config.ts`.
4. If the change affects what the API must allow, update the backend test.

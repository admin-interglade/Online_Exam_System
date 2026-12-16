# Responsive design: breakpoints, rules and tests

## Breakpoints

The project's design-system values (`src/styles/tokens.css`, mirrored in
`src/constants/breakpoints.ts`) are the source of truth. The ticket's device categories map onto
them like this:

| Category     | Width        | Layout                                                 | Token / media query        |
| ------------ | ------------ | ------------------------------------------------------ | -------------------------- |
| Small mobile | 320 to 374   | One column, logo-only header, compact navigation       | base styles (no query)     |
| Mobile       | 375 to 767   | One column, navigation drawer, stacked components      | base styles                |
| Tablet       | 768 to 1023  | Adaptive columns, navigation still a drawer            | `min-width: 768px` (`md`)  |
| Laptop       | 1024 to 1439 | Persistent sidebar, multi-column                       | `min-width: 1024px` (`lg`) |
| Desktop      | 1440+        | Same as laptop; content capped by `--size-content-max` | `min-width: 1280px` (`xl`) |

Decision to confirm with UI/UX: the ticket's 375 and 1440 boundaries do not have tokens of their
own (the system uses 640/768/1024/1280/1536). Nothing needs them today, because 320 to 767 share
one layout and 1024 up share another, so no new breakpoint was added. The tests still check both
sides of every ticket boundary (374/375, 767/768, 1023/1024, 1439/1440).

## Rules

- Mobile first: base styles are the narrowest layout; wider layouts add `min-width` queries.
- Grid tracks that hold arbitrary content use `minmax(0, 1fr)`, never bare `1fr`, otherwise one
  wide child widens the whole page. (This was the cause of the signed-in header overflow.)
- Wide tables scroll inside their own wrapper; the page itself never scrolls sideways.
- Interactive controls use `--size-touch-target` and are at least 24x24 CSS px (WCAG 2.2 AA).
- State lives in React / the server, never in the viewport: a resize or rotation re-renders, it
  never remounts a form or an exam attempt.

## Defects found and fixed by the audit

| Defect                                                                                                                                                             | Where         | Fix                                                                                                                                                                  |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Every signed-in page scrolled sideways at 414px and below: the header (menu, name, bell, theme, account) needs about 450px, and the `1fr` shell column grew to fit | `AdminLayout` | `minmax(0, 1fr)` shell columns; header `min-width: 0`; `BrandMark compactOnSmall` shows the logo only below 480px (name kept for screen readers); tighter action gap |

## Mobile exam access

See backend `docs/exam-device-access-api.md`. Per-exam setting `mobileExamAllowed` (default
`true`). When `false`: the instructions page shows "This exam cannot be taken on a phone" and
disables Start on a phone; `POST /student/exams/:id/start` refuses with 403
`MOBILE_EXAM_NOT_ALLOWED` whatever the frontend does. Tablets are never restricted. Running
attempts are not interrupted when a policy changes or the device rotates.

## Tests

`npm run build && npm run test:browsers` runs `e2e/cross-browser/responsive.pw.ts`:

- 45 routes (15 public, 12 student, 18 admin) with a stubbed API and session, each checked at 14
  widths (320 to 1920, both sides of every boundary) and 4 landscape sizes for horizontal overflow;
  failures name the elements that stick out;
- form input survives resizing and rotation;
- the navigation drawer opens, stays inside the viewport and closes with Escape, and the sidebar
  returns at 1280px;
- touch targets on the login and registration forms (mobile projects).

Screenshots, traces and the HTML report are kept for failures (CI artifact, 7 days).

### Not covered yet

- **Exam player layout in a real browser.** It needs a running attempt (paper, timer, session);
  the runner already collapses to one column at 60rem and its logic is covered by Vitest. A
  Playwright flow with a stubbed attempt is the next step.
- **Page content with data.** The audit runs against empty states; tables, charts, dialogs and
  date pickers with real rows need fixtures per screen.
- **Real devices**, and Firefox/WebKit runs on this machine (CI runs all five projects).
- **Admin screen to edit `mobileExamAllowed`**: no exam create/edit screen exists in the frontend
  yet; the field is in the service and types and the API.

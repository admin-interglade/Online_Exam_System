# OES Frontend

The frontend foundation of the Online Examination System (OES): one platform for a central
organization, its schools, and every user role. This repository contains **only the
foundation**: project setup, design system, component library, layouts, routing, access control,
API layer, session scaffolding, and global feedback. It contains no business modules yet. Feature
teams build those under `src/features/`.

---

## Contents

1. [Tech stack and decisions](#tech-stack-and-decisions)
2. [Getting started](#getting-started)
3. [Scripts](#scripts)
4. [Folder structure](#folder-structure)
5. [Coding standards and naming](#coding-standards-and-naming)
6. [Design tokens and theming](#design-tokens-and-theming)
7. [Component library](#component-library)
8. [Routing and access control](#routing-and-access-control)
9. [API layer](#api-layer)
10. [Authentication and session](#authentication-and-session)
11. [Notifications and errors](#notifications-and-errors)
12. [Forms](#forms)
13. [Adding a feature module](#adding-a-feature-module)
14. [Pending API contracts](#pending-api-contracts)
15. [Known limitations](#known-limitations)

---

## Tech stack and decisions

| Concern      | Choice                                                                         |
| ------------ | ------------------------------------------------------------------------------ |
| Build        | Vite 8                                                                         |
| Framework    | React 19                                                                       |
| Language     | TypeScript 6 (`strict`, `noUncheckedIndexedAccess`)                            |
| Styling      | CSS Modules + plain CSS custom properties. No CSS-in-JS, no utility frameworks |
| Routing      | React Router 7 (data router, `createBrowserRouter`)                            |
| Server state | Axios + TanStack React Query 5                                                 |
| Client state | Redux Toolkit 2 (session, notifications, shell UI only)                        |
| Forms        | Custom `useForm` hook with manual validators. No form library                  |
| Icons        | **lucide-react**, the only icon library in the project                         |
| Font         | Inter (self-hosted via `@fontsource-variable/inter`, no third-party CDN)       |
| Quality      | ESLint (typescript-eslint strict, jsx-a11y), Stylelint, Prettier, Vitest       |

**Assumptions made, to confirm with the team:**

- **Auth strategy:** HttpOnly session cookie (`withCredentials: true`). No token is read, stored,
  or attached by frontend code. See [Authentication and session](#authentication-and-session).
- **Default theme:** light. Users can choose dark or "match system" (`prefers-color-scheme`).
- **TypeScript is pinned to `~6.0`** because typescript-eslint does not support TS 7 yet.
  **ESLint is pinned to 9** for the same reason with `eslint-plugin-jsx-a11y`.
- The app lives in `oes-frontend/` inside the repository, leaving room for other services.

---

## Getting started

Requirements: **Node.js 22.12+** and npm 10+.

```bash
npm ci
cp .env.example .env.local    # then set VITE_API_BASE_URL
npm run dev                   # http://localhost:5173
```

The app refuses to start without `VITE_API_BASE_URL`. It fails fast at load time, so the error
surfaces in development rather than as broken requests later.

**Previewing the admin shell before the backend is ready.** In development only, the login
placeholder shows a **"Preview admin layout"** button. It starts a local, in-memory UI session
without calling the backend. A `import.meta.env.DEV` check removes it from production builds
entirely.

**Local test payments.** When the backend runs its mock payment gateway, create-order returns
`gatewayKey: "mock_checkout_key"`. In a development build only, such an order opens a
"Test payment (local only)" dialog (`features/payments/gateways/dev-gateway.tsx`) instead of
Razorpay: **Pay (simulate success)** or **Fail** calls the backend's local-only
`POST /__dev/payments/orders/:orderId/complete` (origin taken from `VITE_API_BASE_URL`; the dev
server proxies `/__dev` to `localhost:8080`), and the normal `/payments/verify` flow follows. The
gateway is selected behind `IS_DEVELOPMENT_BUILD` (`app/configuration/env.ts`) with a dynamic
import, so production bundles never reference it.

### Environment variables

| Variable                  | Required | Description                                                                                                                             |
| ------------------------- | -------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| `VITE_API_BASE_URL`       | yes      | Backend base URL including the API version, no trailing slash, e.g. `http://localhost:8080/api/v1`                                      |
| `VITE_API_TIMEOUT_MS`     | no       | Request timeout (default 30000)                                                                                                         |
| `VITE_APP_NAME`           | no       | Display name (default "Online Examination System")                                                                                      |
| `VITE_CONTACT_EMAIL`      | no       | Public support email shown on the public site                                                                                           |
| `VITE_PUBLIC_SAMPLE_DATA` | no       | `true` serves labelled **sample** exam schedules and eligibility answers while those endpoints are unconfirmed. Never set in production |
| `VITE_CAPTCHA_PROVIDER`   | no       | CAPTCHA provider for public forms: `turnstile`, `hcaptcha` or `recaptcha` (v2 checkbox). Needed together with the site key              |
| `VITE_CAPTCHA_SITE_KEY`   | no       | **Public** site key for that provider. The secret key stays on the backend. Without both values the enquiry form is not offered         |

Every `VITE_` variable ends up in the browser bundle. **Never put secrets in `.env` files.**
Read configuration only through `src/app/configuration/env.ts`, never `import.meta.env` directly.

---

## Scripts

| Script              | What it does                                             |
| ------------------- | -------------------------------------------------------- |
| `npm run dev`       | Start the dev server                                     |
| `npm run build`     | Type-check and build for production into `dist/`         |
| `npm run preview`   | Serve the production build locally                       |
| `npm run typecheck` | TypeScript only                                          |
| `npm run lint`      | ESLint, zero warnings allowed                            |
| `npm run lint:css`  | Stylelint, which also enforces "tokens only" in CSS      |
| `npm run format`    | Prettier write (`format:check` to verify)                |
| `npm test`          | Vitest once (`test:watch` for watch mode)                |
| `npm run verify`    | Everything above; run this before opening a pull request |
| `npm run test:browsers` | Cross-browser smoke tests (Playwright); see `docs/browser-support.md` |

`npm test` runs through `scripts/vitest.mjs`, which normalizes a lower-case Windows drive letter
(`e:\…`). Without that fix, Vitest loads two copies of itself and every suite fails with "failed
to find the current suite".

---

## Folder structure

```
oes-frontend/
├── public/favicon/            Static files served as-is
├── scripts/vitest.mjs         Cross-platform test launcher
└── src/
    ├── app/
    │   ├── access/            RequireAuth, RequireAccess, GuestOnly, <Can>
    │   ├── configuration/     env.ts: the only place env vars are read
    │   ├── providers/         AppProviders, SessionBootstrap, ToastViewport, app-services
    │   ├── routes/            paths, router, feature registry, route handle types, placeholder pages
    │   └── App.tsx
    ├── components/            Shared, business-agnostic UI (see Component library)
    │   ├── alerts/  buttons/  common/  dropdowns/  feedback/
    │   └── forms/   inputs/   loaders/ marketing/  modals/  tables/
    ├── constants/             UPPER_SNAKE constants: roles, http, keyboard, ui, breakpoints, storage keys
    ├── context/               React context (theme)
    ├── features/              Business modules (empty for now; see features/README.md)
    ├── hooks/                 Shared hooks (useForm, useNotify, useAccess, useFocusTrap, …)
    ├── layouts/               AdminLayout, AuthLayout, PublicLayout + shared shell pieces
    ├── services/
    │   ├── api/               apiClient, http helpers, ApiError, QueryClient factory
    │   ├── auth/              authService (session probe, logout)
    │   ├── endpoints/         Endpoint registry, one file per domain
    │   ├── interceptors/      Auth (401) and dev-logging interceptors
    │   └── <domain>/          One API service per domain, e.g. public-site/ (calls, mappers, query keys)
    ├── store/                 Redux store, typed hooks, slices/
    ├── styles/                tokens.css, reset.css, typography.css, global.css
    ├── test/                  Vitest setup
    ├── types/                 Shared types (auth, ui, env, axios augmentation, API models per domain)
    ├── utils/                 Pure helpers (cn, access-control, validators, date, logger)
    └── main.tsx
```

Deviations from the proposed structure:

- There is no `styles/themes/` folder. Both themes are declared once in `tokens.css` with
  `light-dark()`, so a separate theme file would duplicate definitions.
- There are no `src/assets/` or `public/assets/` folders yet, because no assets exist. Create them
  when the first asset arrives.

### Dependency direction

```
features  →  app (registration only), components, hooks, services, store, utils, constants, types
app       →  everything below
layouts   →  components, hooks, store
components→  hooks, utils, constants, types   (never services or store; app/ wires them)
services  →  app/configuration, utils, constants, types   (never store; app/providers wires them)
```

Features **must not import from other features**. Shared needs move into `components/`, `hooks/`,
or `utils/` through review.

---

## Coding standards and naming

| Thing                   | Convention                     | Example                       |
| ----------------------- | ------------------------------ | ----------------------------- |
| Component files         | PascalCase, one component each | `DataTable.tsx`               |
| Component styles        | `<Component>.module.css`       | `DataTable.module.css`        |
| CSS class names         | camelCase (Stylelint-enforced) | `.headerActions`              |
| Other files             | kebab-case                     | `use-form.ts`, `api-error.ts` |
| Hooks                   | `use-*.ts`, exported as `useX` | `useNotify`                   |
| Constants               | UPPER_SNAKE                    | `TOAST_AUTO_DISMISS_MS`       |
| Functions and variables | camelCase                      | `normalizeApiError`           |
| Types and interfaces    | PascalCase, props are `XProps` | `ButtonProps`                 |
| Exports                 | Named only                     | `export function Button`      |

The rules, most of them enforced by lint:

- No `any`. Use `unknown` and narrow. `@ts-ignore` and `@ts-expect-error` need a description.
- No `console.log`. Use `logger` from `@/utils/logger`, which writes to the development console
  only and redacts sensitive keys. No `window.alert`. Use `useNotify`.
- Import order is enforced and auto-fixable: external packages, then `@/` aliases, then relative
  imports, then styles.
- Keep components under about 200 lines. Extract subcomponents and hooks.
- Comments explain _why_. Public hooks and utilities carry JSDoc.
- Use `async`/`await` and never swallow errors. Surface them, rethrow them, or store them in state.
- Use `useMemo`, `useCallback`, and `React.memo` only when profiling justifies it.
- Avoid prop drilling deeper than two levels. Use composition, context, or the store.
- Icons come from `lucide-react` only. Decorative icons get `aria-hidden="true"`.

---

## Design tokens and theming

`src/styles/tokens.css` is the **single source of truth** for colors, typography, spacing, radii,
shadows, sizes, motion, and z-index. Components use `var(--token)` only. Stylelint fails the
build on hex/rgb/named colors, and on raw values for font-size, padding, margin, gap, radius,
shadow, and z-index anywhere outside `tokens.css`.

| Group      | Tokens                                                                                                                                                                     |
| ---------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Color      | `--color-primary`, `-primary-hover`, `-secondary`, `-success`, `-warning`, `-danger`, `-info`, `-bg`, `-surface`, `-border`, `-text`, `-text-muted`, plus `*-subtle` tints |
| Type       | `--font-size-xs…4xl` (12–36px), `--font-weight-*`, `--line-height-base` (1.5)                                                                                              |
| Spacing    | `--space-1/2/3/4/6/8/12/16` (4–64px)                                                                                                                                       |
| Radius     | `--radius-sm/md/lg/full`                                                                                                                                                   |
| Shadow     | `--shadow-sm/md/lg`                                                                                                                                                        |
| Size       | `--size-control-sm/md/lg` (32/40/48), `--size-touch-target` (44), layout sizes                                                                                             |
| Motion     | `--duration-fast/base/slow` (150/200/250ms), `--easing-standard`; zeroed under reduced motion                                                                              |
| Breakpoint | sm 640 · md 768 · lg 1024 · xl 1280 · 2xl 1536 (mirrored in `constants/breakpoints.ts`)                                                                                    |

**How theming works:** every color is declared once as `light-dark(<light>, <dark>)`. The active
side is chosen by `color-scheme`:

- `<html>` with no attribute follows the OS (`prefers-color-scheme`).
- `<html data-theme="light|dark">` forces one theme. `ThemeProvider` manages this attribute and
  `useTheme()` exposes `{ preference, resolvedTheme, setPreference }`.

To restyle the whole app, edit `tokens.css`. No component needs to change.

**Focus ring:** one global `:focus-visible` rule (2px primary, 2px offset). Text fields draw it on
their wrapper with `:focus-within`, so prefix and suffix icons sit inside the ring.

---

## Component library

Import from the category barrel, for example `import { Button } from '@/components/buttons'`.

| Category    | Components                                                                                                                                                                                                                                                                                           |
| ----------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `buttons`   | `Button` (primary, secondary, tertiary, danger, link; sm/md/lg; loading), `IconButton` (requires `aria-label`), `CtaLink` (large pill call-to-action link)                                                                                                                                           |
| `inputs`    | `TextInput` (prefix/suffix, password toggle), `Textarea` (counter), `Select`, `MultiSelect` (searchable over 10 options, clearable), `Checkbox` (indeterminate), `CheckboxGroup`, `Radio`, `RadioGroup`, `Toggle`, `DatePicker` + `Calendar` (typed or picked, locale format, min/max), `TimePicker` |
| `forms`     | `FormField` (label/helper/error wiring), `Fieldset`, `UnsavedChangesDialog`                                                                                                                                                                                                                          |
| `tables`    | `DataTable`: server-side pagination and sorting (`aria-sort`), toolbar slot for filters, column visibility, row selection, bulk actions, row action menu, comfortable/compact density, skeleton rows, error with retry, empty state, sticky header, horizontal scroll region                         |
| `modals`    | `Modal`, `Drawer`, `ConfirmDialog` (explicit confirm label, optional typed confirmation, async-safe)                                                                                                                                                                                                 |
| `dropdowns` | `DropdownMenu` (menu button pattern, action and checkbox items)                                                                                                                                                                                                                                      |
| `alerts`    | `Alert` (inline: success, error, warning, info)                                                                                                                                                                                                                                                      |
| `feedback`  | `Toast` (presentational), `EmptyState`, `ErrorState`                                                                                                                                                                                                                                                 |
| `loaders`   | `Spinner` (actions), `Skeleton` (content), `FullPageLoader`                                                                                                                                                                                                                                          |
| `marketing` | `Section` (full-width page section with eyebrow, title and description), `FeatureGrid` (icon card grid)                                                                                                                                                                                              |
| `common`    | `Card`, `Badge`, `Tag`, `Avatar`, `Tooltip`, `Accordion`, `Tabs`, `TabLinks` (route sub-navigation), `Breadcrumbs`, `Stepper`, `Pagination`, `PageHeader`, `Reveal` (fade-in on scroll; respects reduced motion)                                                                                     |

Every component supports default, hover, `:focus-visible`, active, and disabled states, plus
loading and error states where relevant. All of them are keyboard operable. Status is never
conveyed by color alone: alerts, toasts, badges, and the stepper always pair color with an icon
and text, including screen-reader-only status text. Dialogs trap focus, close on Esc, and return
focus to their trigger.

Use the right feedback for each state:

- **Loading content:** `Skeleton`, or `DataTable`'s `loading`.
- **Loading an action:** `Button loading`.
- **Empty:** `EmptyState` with an icon, a short message, and a primary action.
- **Error:** `ErrorState` with `onRetry`. Never show raw errors.
- **Success:** `notify.success(...)`.

---

## Routing and access control

- **Paths** are constants in `src/app/routes/paths.ts`. Never write path string literals in
  components.
- **Route tree** is in `src/app/routes/router.tsx`. Pages are lazy-loaded with `lazy`.

| Branch  | Guard         | Layout         | Routes                                                       |
| ------- | ------------- | -------------- | ------------------------------------------------------------ |
| Public  | none          | `PublicLayout` | public site (see below), `/unauthorized` (403), `*` (404)    |
| Guest   | `GuestOnly`   | `AuthLayout`   | `/login`, `/register` (placeholders)                         |
| Private | `RequireAuth` | `AdminLayout`  | `/app/dashboard` (placeholder), feature routes, in-shell 404 |

- **Route metadata.** `handle: { title, breadcrumb }` drives `document.title` and the breadcrumb
  trail automatically. On public routes, `handle.fullBleed: true` lets a page span the viewport.
- **Public routes from features.** A `FeatureModule` may also export `publicRoutes`. They nest
  under `PublicLayout` and need no sign-in.

### Public website (`features/public-site`, OES-2 / OES-29)

| Path                                                                 | Page                                                                  |
| -------------------------------------------------------------------- | --------------------------------------------------------------------- |
| `/`                                                                  | Landing: hero, about, levels, categories, fee, benefits, testimonials |
| `/about`, `/exam-levels`                                             | Program pages built from the landing sections                         |
| `/exam-calendar`                                                     | Public exam calendar (published schedules, statuses, deadlines)       |
| `/eligibility`                                                       | Eligibility checker (OES-31), then the categories section             |
| `/contact`                                                           | Contact / enquiry form (OES-32)                                       |
| `/faq`, `/exam-rules`, `/terms`, `/privacy-policy`, `/refund-policy` | Shells with a "not published yet" state (content source: OES-30)      |

- The **registration fee** and **category list** are read through `publicSiteService`
  (`services/public-site/`) via the hooks in `hooks/use-public-site-queries.ts`, never
  hardcoded. Their endpoints are `null` until confirmed (Pending API contracts #12 and #13), so
  the page shows "To be announced" / "Categories will be announced soon".
- The **exam calendar** (`features/public-site/exam-calendar/`) and **eligibility checker**
  (`features/public-site/eligibility/`) read everything through `publicSiteService`: schedules,
  public statuses, the registration CTA flag, grades, exams and the eligibility decision. React
  only filters, sorts and formats what the backend returns. Filter options are built from the
  data; times are shown in each exam's own time zone (`utils/date-time.ts`).
  - Responses go through strict parsers (`services/public-site/public-exam-parsers.ts`) that
    copy whitelisted public fields only, drop anything not explicitly `published: true` or with
    an unknown status, and treat an "eligible" answer without a category as a broken response.
  - The form validates input only (required fields, real date, not in the future). It never
    decides a category.
  - Endpoints are `null` until confirmed (Pending API contracts #15 to #17). With
    `VITE_PUBLIC_SAMPLE_DATA=true`, a lazily loaded stand-in
    (`services/public-site/sample/`) answers instead, driven by the editable
    `sample-program-config.ts`, and the page shows a "Preview with sample data" notice.
    Without the flag, visitors see "No examinations are scheduled yet" / "The eligibility
    checker will open soon".
- The **contact / enquiry form** (`features/public-site/contact/`, OES-32) posts to
  `POST /contact-requests` through `publicSiteService.submitEnquiry` and shows the success popup
  only after the backend answers `success: true`.
  - Validation rules and maximum lengths live in `enquiry-form-model.ts` (`ENQUIRY_LIMITS`).
    They must match the backend's rules; OES-32 does not state the backend limits yet.
  - The CAPTCHA widget is `components/captcha/Captcha.tsx`. It supports Cloudflare Turnstile,
    hCaptcha and reCAPTCHA v2 through one adapter, chosen by `VITE_CAPTCHA_PROVIDER`. The token
    is sent as `captcha_token` and is only ever verified by the backend. It is cleared after
    every submission attempt because tokens are single-use.
  - Without a configured CAPTCHA the page shows "The enquiry form is not available right now"
    (plus `VITE_CONTACT_EMAIL` when set) instead of a form that cannot be submitted.
  - If the site sets a Content-Security-Policy, allow the provider's script and frame origins.
- Reusable building blocks (`Section`, `FeatureGrid`, `Reveal`, `CtaLink`) live in
  `src/components`. The landing sections themselves (`HeroSection`, `FeeSection`, …) stay in
  `features/public-site/components/` because they render program copy and fetch program data.
- Copy in `features/public-site/content/` is **interim and needs approval**. Testimonials and
  partner schools are **sample data**, labelled as such on the page while
  `SOCIAL_PROOF_IS_SAMPLE` is `true`. Replace them with approved, consented content before launch.
- **Roles** are defined in `src/constants/roles.ts`: `STUDENT`, `SCHOOL_ADMIN`, `PORTAL_ADMIN`,
  `ORGANIZATION_ADMIN`. The string values are pending backend confirmation.
- **Permissions** are plain strings declared by each feature in `features/<x>/permissions.ts`.
  Shared code never lists business permissions.
- **One rule engine:** `hasAccess(user, { anyRole?, allPermissions? })` in
  `utils/access-control.ts`. Everything else uses it:
  - `<RequireAccess requirement={…} />` guards routes and redirects to 403.
  - `<Can anyRole={…} allPermissions={…}>` shows or hides UI.
  - `useAccess()` returns an imperative check.
  - Navigation items declare `access` and are filtered automatically.

> **Frontend checks are a usability layer only.** The backend must authorize every request
> independently. Frontend role data never authorizes anything.

---

## API layer

All HTTP code lives in `services/`. Features only consume it through React Query hooks.

| Piece             | Location                                   | Holds                                      |
| ----------------- | ------------------------------------------ | ------------------------------------------ |
| Endpoints         | `services/endpoints/<domain>-endpoints.ts` | Confirmed URLs only                        |
| Service           | `services/<domain>/<domain>-service.ts`    | HTTP calls, response mappers, query keys   |
| API models        | `types/<domain>.ts`                        | Request/response types the service returns |
| React Query hooks | `hooks/use-<domain>-queries.ts`            | `useQuery`/`useMutation` wiring for the UI |

API models sit in `types/` because `services/` must never import from `features/`.

```ts
// services/exams/exam-service.ts
import { http } from '@/services/api';
import { EXAM_ENDPOINTS } from '@/services/endpoints';
import { type ExamListParams, type ExamListResponse } from '@/types/exams';

export const examKeys = {
  all: ['exams'] as const,
  list: (p: ExamListParams) => [...examKeys.all, 'list', p] as const,
};

export const examService = {
  list: (params: ExamListParams, signal?: AbortSignal) =>
    http.get<ExamListResponse>(EXAM_ENDPOINTS.list, { params, signal }),
};

// hooks/use-exam-queries.ts
import { examKeys, examService } from '@/services/exams/exam-service';

export function useExamList(params: ExamListParams) {
  return useQuery({
    queryKey: examKeys.list(params),
    queryFn: ({ signal }) => examService.list(params, signal), // signal → cancellation
    placeholderData: keepPreviousData, // smooth server-side paging
  });
}
```

- **One client:** `apiClient` in `services/api/api-client.ts`. The base URL and timeout come from
  env and `withCredentials` is on. Components never import axios or contain URLs.
- **Errors:** every call throws an `ApiError` with a `kind` (network, timeout, cancelled,
  unauthorized, forbidden, notFound, validation, conflict, rateLimited, server, or unknown), the
  `status`, and a safe `userMessage`. Backend error text is **never** shown to users.
- **React Query defaults:** 30 s stale time, no refetch on window focus, and retries for transient
  failures only (never for 4xx). Mutations are not retried.
- **Duplicate requests:** React Query dedupes identical in-flight queries. `useForm` and
  `ConfirmDialog` block double submission.
- **Cancellation:** React Query aborts a query when its component unmounts or its key changes,
  provided the service forwards `signal`.
- **Endpoints:** one `<domain>-endpoints.ts` file per domain in `services/endpoints/`, re-exported
  from `index.ts`. **Add only endpoints the backend has confirmed.** Do not create mock APIs that
  look like production integrations.

---

## Authentication and session

What exists is structure only. There is no login or registration flow.

- **State:** `store/slices/auth-slice.ts` has a `status` (`unknown`, `authenticated`,
  `unauthenticated`, or `expired`) and a non-secret `user` (`id`, `displayName`, `roles`,
  `permissions`).
- **Bootstrap:** `SessionBootstrap` probes the session once before routes render, so guards never
  flash the wrong page. A network failure shows a retryable error instead of signing the user out.
- **Expiry:** any 401 from a normal request, while signed in, triggers the same steps:
  1. The status becomes `expired`.
  2. The React Query cache is cleared.
  3. One deduplicated "session expired" warning is shown.
  4. `RequireAuth` redirects to `/login` and remembers the return path. `GuestOnly` only follows
     in-app return paths, which blocks open redirects.
- **Logout:** `useLogout()` calls the server, then **always** clears local session state, cached
  data, and toasts, even if the call fails.
- **Exempting requests:** pass `skipAuthHandling: true` for calls whose 401 is an expected answer.

**Security rules:**

- Never store passwords or tokens in browser storage. Only UI preferences (theme, sidebar) go
  into `localStorage`, through `STORAGE_KEYS`.
- Never log tokens or personal data. The logger redacts password, token, secret, authorization,
  cookie, session, and similar keys, and writes nothing in production.
- Sessions use two HttpOnly cookies set by the backend: a 15-minute access token and a refresh
  token scoped to the auth routes (backend ADR 0007). JavaScript never sees either. A 401 triggers
  one single-flight refresh through `GET /auth/me` in `auth-interceptor.ts`, then one retry. When
  the refresh fails, the session ends (`endSession` in `app/providers/app-services.ts`).
- Sign-out (`useLogout`) clears the user, the React Query cache and toasts in every tab
  (BroadcastChannel), even if the server is unreachable. In that case it says the server sign-out
  is unconfirmed and retries it on the next start (`STORAGE_KEYS.PENDING_SIGN_OUT`, a flag only).
- Administrative sessions get an inactivity warning and are signed out after the backend's idle
  timeout (`SessionTimeoutGuard` in the admin shell, `useIdleTimeout`). The backend sends the
  policy in the session payload and enforces it itself. The timer does not run for students or
  during an exam in progress.

---

## Notifications and errors

There is one notification system: a Redux slice, rendered by `ToastViewport`.

```ts
const notify = useNotify();
notify.success('Exam published');
notify.apiError(error); // safe user message, deduped by error kind
```

- Toasts come in four statuses: success, error, warning, and info.
- Success, warning, and info auto-dismiss after 5 s. The timer pauses on hover and focus.
  **Errors persist until closed.**
- Errors are announced through an `aria-live="assertive"` region and everything else through a
  polite one.
- **Deduplication:** notifications that share a `dedupeKey` show once while visible. Ten failed
  requests for the same reason produce one toast.
- **Global API failures:** every failed query or mutation raises a toast automatically, except
  401s (the session layer handles those) and cancellations. Opt out with
  `meta: { suppressErrorNotification: true }` when the component renders its own `ErrorState`.
- **Route crashes:** these render a friendly `RouteErrorPage`. Details go to the development log
  only.

---

## Forms

```tsx
const form = useForm({
  initialValues: { title: '', duration: null as number | null },
  validate: { title: [required(), maxLength(120)] },
  onSubmit: async (values) => {
    await createExam.mutateAsync(values);
    notify.success('Saved');
  },
});
const blocker = useUnsavedChangesWarning(form.isDirty && !form.isSubmitting);

<form onSubmit={(e) => void form.handleSubmit(e)} noValidate>
  <TextInput label="Title" required {...form.getInputProps('title')} />
  <Button type="submit" loading={form.isSubmitting}>
    Save exam
  </Button>
  <UnsavedChangesDialog blocker={blocker} />
</form>;
```

- Fields validate on blur, revalidate on change once touched, and all fields validate on submit.
  After a failed submit, focus moves to the first invalid field.
- Submit is disabled while pending, and double submission is blocked synchronously.
- Input is kept when submission fails. The error is exposed as `form.submitError`.
- Use `getInputProps` for native inputs and `getFieldProps` for value-based controls such as
  `Select`, `DatePicker`, and `RadioGroup`.
- `setFieldError` applies server-side field errors once that contract is confirmed.
- Validators live in `utils/validators.ts`: `required`, `minLength`, `maxLength`, `pattern`,
  `email`, `minValue`, `maxValue`, and `validateForm` for cross-field rules.

---

## Adding a feature module

A new module touches its own folder, its API service (`services/<domain>/` and `types/<domain>.ts`),
and two registration points: the feature registry and the endpoint registry.

1. **Create the folder** `src/features/exams/` (layout in `src/features/README.md`).
2. **Declare permissions** that the backend has confirmed:
   ```ts
   // features/exams/permissions.ts
   export const EXAM_PERMISSIONS = { VIEW: 'exams.view', MANAGE: 'exams.manage' } as const;
   ```
3. **Register confirmed endpoints**:
   ```ts
   // services/endpoints/exam-endpoints.ts
   export const EXAM_ENDPOINTS = { list: '/exams' } as const;
   // services/endpoints/index.ts
   export { EXAM_ENDPOINTS } from './exam-endpoints';
   ```
4. **Write the service** in `services/exams/exam-service.ts`, its models in `types/exams.ts`, and
   the React Query hooks in `hooks/use-exam-queries.ts`, as shown in
   [API layer](#api-layer).
5. **Export a `FeatureModule`**:
   ```tsx
   // features/exams/routes.tsx
   import { ClipboardList } from 'lucide-react';
   import { RequireAccess } from '@/app/access';
   import { type FeatureModule } from '@/app/routes/route-handle';
   import { EXAM_PERMISSIONS } from './permissions';

   const access = { allPermissions: [EXAM_PERMISSIONS.VIEW] };

   export const examsModule: FeatureModule = {
     id: 'exams',
     navigation: [
       { id: 'exams', label: 'Exams', to: '/app/exams', icon: ClipboardList, access, order: 10 },
     ],
     routes: [
       {
         element: <RequireAccess requirement={access} />,
         children: [
           {
             path: '/app/exams',
             handle: { title: 'Exams', breadcrumb: 'Exams' },
             lazy: async () => ({ Component: (await import('./pages/ExamListPage')).ExamListPage }),
           },
         ],
       },
     ],
   };
   ```
6. **Register the module** in `src/app/routes/feature-registry.ts`:
   ```ts
   import { examsModule } from '@/features/exams/routes';
   export const FEATURE_MODULES: readonly FeatureModule[] = [examsModule];
   ```
7. **Feature state, if needed.** Keep server data in React Query. For client-only Redux state,
   inject a slice lazily with `rootReducer.inject(examsSlice)` from inside the feature.
8. Run `npm run verify`.

---

## Pending API contracts

Nothing below has been invented. Each item needs backend confirmation before it is wired up.

| #   | Contract                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | Where it plugs in                                                                                                                                    | Current behaviour                                                                                                                                      |
| --- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1   | **Auth mechanism.** HttpOnly cookie session (assumed) vs bearer tokens; cookie `SameSite`/`Secure` policy; CORS with credentials                                                                                                                                                                                                                                                                                                                                                                   | `services/api/api-client.ts`                                                                                                                         | `withCredentials: true`, no tokens handled                                                                                                             |
| 2   | **Session endpoint.** Path, method, and response shape (user id, display name, role codes, permissions, school/organization scope)                                                                                                                                                                                                                                                                                                                                                                 | `services/endpoints/auth-endpoints.ts` → `session`; `services/auth/auth-service.ts` → `mapSessionResponse`                                           | `null`: no request is made, the user is treated as signed out                                                                                          |
| 3   | **Login endpoint and flow.** Credentials, MFA, SSO                                                                                                                                                                                                                                                                                                                                                                                                                                                 | New, with the login feature                                                                                                                          | Login page is a placeholder                                                                                                                            |
| 4   | **Logout endpoint**                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | `auth-endpoints.ts` → `logout`                                                                                                                       | `null`: local session is cleared only                                                                                                                  |
| 5   | **Session refresh and expiry.** RESOLVED (ADR 0007): no refresh endpoint; `GET /auth/me` renews the access token from the refresh cookie. Expiry is a 401                                                                                                                                                                                                                                                                                                                                          | `services/interceptors/auth-interceptor.ts`                                                                                                          | Single-flight refresh, then sign-out                                                                                                                   |
| 6   | **CSRF protection** for cookie auth. Token source and header name                                                                                                                                                                                                                                                                                                                                                                                                                                  | `api-client.ts` (axios `xsrfCookieName`/`xsrfHeaderName`)                                                                                            | Not configured                                                                                                                                         |
| 7   | **Role codes.** Exact strings for Student, School Admin, Portal Admin, Organization Admin                                                                                                                                                                                                                                                                                                                                                                                                          | `constants/roles.ts`                                                                                                                                 | Assumed `STUDENT`, `SCHOOL_ADMIN`, `PORTAL_ADMIN`, `ORGANIZATION_ADMIN`                                                                                |
| 8   | **Permission model.** Are permissions returned in the session, derived from roles, or scoped per school?                                                                                                                                                                                                                                                                                                                                                                                           | `types/auth.ts`, `utils/access-control.ts`                                                                                                           | User needs any listed role and every listed permission                                                                                                 |
| 9   | **Error response body.** Envelope shape, field-level validation errors, error codes                                                                                                                                                                                                                                                                                                                                                                                                                | `services/api/api-error.ts` → `normalizeApiError`                                                                                                    | **Resolved (OES-33):** `code` and `fieldErrors` parsed from the backend envelope                                                                       |
| 10  | **Pagination, sorting, and filter conventions.** Query param names, response envelope (`items`/`total`?)                                                                                                                                                                                                                                                                                                                                                                                           | Feature services, `DataTable` props                                                                                                                  | `DataTable` is contract-agnostic and controlled                                                                                                        |
| 11  | **Date/time format.** ISO 8601 strings? Timezone of exam schedules?                                                                                                                                                                                                                                                                                                                                                                                                                                | `utils/date.ts`, `DatePicker`/`TimePicker`                                                                                                           | Pickers emit `YYYY-MM-DD` / `HH:mm`                                                                                                                    |
| 12  | **Public registration fee (OES-26/OES-29).** RESOLVED: `GET /public/registration-fee`                                                                                                                                                                                                                                                                                                                                                                                                              | `services/endpoints/public-site-endpoints.ts` → `registrationFee`                                                                                    | Wired                                                                                                                                                  |
| 13  | **Public category list (OES-31/OES-39).** RESOLVED: `GET /public/categories` (active categories)                                                                                                                                                                                                                                                                                                                                                                                                   | `public-site-endpoints.ts` → `categories`                                                                                                            | Wired                                                                                                                                                  |
| 14  | **Public content source (OES-30).** CMS or content API for About, FAQ, exam rules and legal pages                                                                                                                                                                                                                                                                                                                                                                                                  | `features/public-site/pages/InfoPage.tsx`                                                                                                            | Pages show a "not published yet" state                                                                                                                 |
| 15  | **Public exam schedules.** RESOLVED: `GET /public/exam-schedules`                                                                                                                                                                                                                                                                                                                                                                                                                                  | `public-site-endpoints.ts` → `examSchedules`                                                                                                         | Wired; sample data is ignored for it                                                                                                                   |
| 16  | **Eligibility form options.** RESOLVED: `GET /public/eligibility-options`                                                                                                                                                                                                                                                                                                                                                                                                                          | `public-site-endpoints.ts` → `eligibilityOptions`                                                                                                    | Wired                                                                                                                                                  |
| 17  | **Eligibility check.** RESOLVED: `POST /public/eligibility-check`                                                                                                                                                                                                                                                                                                                                                                                                                                  | `public-site-endpoints.ts` → `eligibilityCheck`                                                                                                      | Wired                                                                                                                                                  |
| 18  | **Approved CAPTCHA provider (OES-32/OES-40).** Which provider, and its public site key per environment                                                                                                                                                                                                                                                                                                                                                                                             | `VITE_CAPTCHA_PROVIDER`, `VITE_CAPTCHA_SITE_KEY`; `components/captcha/captcha-providers.ts`                                                          | Not configured: the enquiry form is not offered                                                                                                        |
| 19  | **Enquiry validation rules (OES-32).** Backend maximum lengths and phone format for `POST /contact-requests`; how a rejected CAPTCHA and field errors are reported (see #9); whether a blank `school` is omitted or sent as `null`                                                                                                                                                                                                                                                                 | `features/public-site/contact/enquiry-form-model.ts` → `ENQUIRY_LIMITS`; `public-site-service.ts` → `submitEnquiry`                                  | Assumed limits; blank `school` is omitted; any 400/422 shows one general message                                                                       |
| 20  | **Portal Admin enquiry list (OES-32).** OES-32 lists `GET /admin/contact-requests` and `PUT /admin/contact-requests/{id}/status`, but its response fields (`topic`, `contact`, `channel`) do not match the submitted fields, and admin auth is not available yet (#1 to #8)                                                                                                                                                                                                                        | New admin feature module                                                                                                                             | Not built                                                                                                                                              |
| 21  | **Dashboard drill-down destinations.** Listing pages for registrations, payments, exams (+ details), proctoring review, bulk uploads and alerts, each authorizing on the backend                                                                                                                                                                                                                                                                                                                   | `features/dashboards/portal-admin/drill-down.ts` → `DRILL_DOWN_DESTINATIONS` (filter names already defined)                                          | `null` except `schools` and `students`: those numbers are shown but not clickable                                                                      |
| 22  | **Bulk upload jobs.** Job list/status endpoint (pending, processing, completed, failed; name, created time, error summary)                                                                                                                                                                                                                                                                                                                                                                         | New widget replacing `BulkUploadsWidget` in `features/dashboards/portal-admin/components/UnavailableWidgets.tsx`                                     | Backend `overview` reports it unavailable: "Not available yet"                                                                                         |
| 23  | **System alerts.** Alert list endpoint (type, severity, status, created time) and alert details                                                                                                                                                                                                                                                                                                                                                                                                    | New widget replacing `SystemAlertsWidget` (same file)                                                                                                | Backend `overview` reports it unavailable: "Not available yet"                                                                                         |
| 24  | **Student change-request form.** RESOLVED: `GET/POST /student/profile-change-requests` (oes-backend ADR 0010): date of birth, grade and/or school + note                                                                                                                                                                                                                                                                                                                                           | `STUDENT_ENDPOINTS.profileChangeRequests`; `features/student-profile/components/ChangeRequestsSection.tsx`                                           | Wired: "Profile corrections" on My profile lists requests (status, changes, dates, decision reason) and sends one; one pending request at a time (409) |
| 25  | **Competition registration (enrollment).** `POST /student/exams/{examId}/registrations` with guardian, contact and address; returns `{registrationId, examId, status}`; 404/409 handling. See `docs/api-contracts/competition-registration.md`                                                                                                                                                                                                                                                     | `services/endpoints/competition-registration-endpoints.ts`; `competition-registration-service.ts`                                                    | Proposed; until built, submitting shows "Registration is not available"                                                                                |
| 26  | **Student category management.** RESOLVED: `/admin/student-categories` list (filters, `data[]` + `meta.pagination`), create, `PUT /:id` (partial + `expectedUpdatedAt`), `POST /:id/activate` and `/:id/deactivate`; no delete. R21's full schema is typed in `createExam`. See `docs/api-contracts/student-categories.md`                                                                                                                                                                         | `STUDENT_CATEGORY_ENDPOINTS`; `services/student-categories/student-category-service.ts`; `features/student-categories`                               | Wired: list, create, edit, activate, deactivate; a stale `expectedUpdatedAt` (409 without details) offers a reload                                     |
| 27  | **Bulk question import.** RESOLVED: `/admin/question-imports` template, preview, import (201, or 200 `replayed`) and error report; limits 5 MB file / 25 MB ZIP / 1000 rows; no idempotency key (identical file within 24 h replays). See `docs/api-contracts/question-bulk-import.md`                                                                                                                                                                                                             | `QUESTION_IMPORT_ENDPOINTS`; `QUESTION_IMPORT_CONTRACT`                                                                                              | Wired: every action on                                                                                                                                 |
| 28  | **Practice tests and the daily practice limit.** Built against `oes-backend/docs/practice-tests-api.md`: `GET /practice`, `POST /attempts` and the `/attempts/:id/*` calls; visitors can read the page but cannot start; the exam runner is new (one question at a time, server clock). The category limit override is saved through R22 (`practiceDailyLimit`, `practiceLimitEnabled`). See `docs/api-contracts/practice-test.md`                                                                 | `services/endpoints/practice-test-endpoints.ts`                                                                                                      | Wired: `/practice-test` (visitors), `/app/practice` (students)                                                                                         |
| 29  | **Study material library.** Built against `oes-backend/docs/study-materials-api.md`: admin `/admin/study-materials` (options, list, create, update, file, video, visibility, publish/unpublish/archive/restore, preview, sections, topics) and student `/student/study-materials` (list with `meta.filters`, detail with signed `accessUrl`, download). Shapes the document leaves open (coded option lists, limits, `createdBy`) are read tolerantly; see `docs/api-contracts/study-materials.md` | `features/study-materials` (`/app/study-materials`), `features/student-study-materials` (`/app/student/study-materials`), `services/study-materials` | Wired; waiting for the backend module. Article HTML is sanitized with DOMPurify before it is rendered                                                  |
| 30  | **Personalised improvement plan (Student).** Built against `oes-backend/docs/improvement-plan-api.md`: `GET /student/improvement-plan` (+ `/plans`, `/progress`, `/progress/history`), `POST /refresh`, `POST /materials/:id/activity` (422 `ACTIVITY_NOT_ELIGIBLE`), `POST /student/practice-tests/:id/start`; 404 `IMPROVEMENT_PLAN_NOT_AVAILABLE` with `reason`. Backend in progress; see `docs/api-contracts/improvement-plan.md` | `services/improvement-plan/`, `hooks/use-improvement-plan.ts`, `features/improvement-plan/` | `/app/student/improvement-plan` shows the plan, or a calm message while the endpoint is not served |
| 31  | **Level 1 re-attempt eligibility and re-registration (Student) and re-attempt rules (Admin).** Built against `oes-backend/docs/reattempt-api.md`: `GET /student/exams/level-1/{reattempt-eligibility,reattempt-cycles,attempt-history}`, `POST .../reattempt/{register (Idempotency-Key),create-order}`, `GET .../reattempt/registration/:id`, payment verification through the existing `POST /payments/verify`; admin `GET/PUT /admin/exams/level-1/reattempt-rules` (`?examId&history=true`). Backend in progress; see `docs/api-contracts/reattempt.md` | `services/reattempt/`, `services/endpoints/reattempt-endpoints.ts`, `hooks/use-reattempt.ts`, `services/payments/gateway-port.ts`, `features/reattempt`, `features/exam-history`, `features/reattempt-rules` | `/app/student/reattempt`, `/app/student/exam-history`, `/app/exams/level-1/reattempt-rules` show the server's answer, or a calm error while the endpoints are not served |

---

## Known limitations

- The `DropdownMenu`, `Select`, `DatePicker`, and `Tooltip` popovers do not flip near viewport
  edges. `Tooltip` can be clipped by `overflow: hidden` ancestors.
- Dialogs have an enter animation but no exit animation. They unmount immediately.
- `DatePicker` week start defaults to Sunday rather than following the locale. There is no
  month/year jump control; use the arrow buttons or PageUp/PageDown.
- `Select` has no type-ahead when it isn't searchable.
- `light-dark()` requires evergreen browsers (Chrome/Edge 123+, Firefox 120+, Safari 17.5+).

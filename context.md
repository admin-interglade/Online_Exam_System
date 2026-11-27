# Project context: Online Examination System (OES)

A short orientation for anyone (people or AI agents) starting work in this repository. The full
reference is [oes-frontend/README.md](oes-frontend/README.md). This file is the map and the rules
you must not break. The README covers the details.

## What this is

OES is a single platform for a central organization, its schools, and every user role (Student,
School Admin, Portal Admin, Organization Admin).

**Current state (as of 2026-11-27):** the repository holds the **frontend foundation only**:
project setup, design system, component library, layouts, routing, access control, API layer,
session scaffolding, and global notifications. **There are no business modules yet** (no exams,
question banks, results, and so on). There is no backend in this repository, and no backend API
contract has been confirmed.

## Repository layout

```
Online_Exam_System/
├── context.md          This file
├── package-lock.json   Empty stray lockfile (no root package.json); safe to ignore
└── oes-frontend/       The React app; run every npm command from here
```

The app lives in `oes-frontend/` so other services (for example a backend) can sit beside it later.

## Tech stack

| Concern      | Choice                                                           |
| ------------ | ---------------------------------------------------------------- |
| Build        | Vite 8, dev server on port 5173 (`strictPort`)                   |
| UI           | React 19, TypeScript 6 (`strict`, `noUncheckedIndexedAccess`)    |
| Styling      | CSS Modules + CSS custom properties from `src/styles/tokens.css` |
| Routing      | React Router 7 data router (`createBrowserRouter`), lazy pages   |
| Server state | Axios + TanStack React Query 5                                   |
| Client state | Redux Toolkit 2 (session, notifications, shell UI only)          |
| Forms        | Custom `useForm` hook + `utils/validators.ts` (no form library)  |
| Icons        | `lucide-react` only                                              |
| Quality      | ESLint (zero warnings), Stylelint, Prettier, Vitest + jsdom      |

Node.js 22.12+ is required. The `@/` import alias points to `oes-frontend/src`.

## Running it

```bash
cd oes-frontend
npm ci
cp .env.example .env.local     # VITE_API_BASE_URL is required; the app throws without it
npm run dev                    # http://localhost:5173
npm run verify                 # typecheck + lint + lint:css + format:check + test
```

No backend is needed to look around. In development, the login page has a **"Preview admin
layout"** button that starts an in-memory session (`DevSessionPreview.tsx`). It is stripped from
production builds.

Run tests with `npm test`, not `npx vitest`. The wrapper `scripts/vitest.mjs` fixes a Windows
drive-letter casing bug that otherwise breaks every suite.

## How the app is wired

```
main.tsx
 └─ AppProviders   Redux → React Query → ThemeProvider → SessionBootstrap → ToastViewport
     └─ App        RouterProvider(router)
```

- **`app/providers/app-services.ts`** connects the API layer to the store: it creates the
  `queryClient` (a global error goes to a toast) and installs the auth and logging interceptors. A 401
  while signed in marks the session as expired, clears the cache, and shows one warning toast.
- **`app/routes/router.tsx`** has three branches: Public (`PublicLayout`), Guest (`GuestOnly` +
  `AuthLayout`, login), and Private (`RequireAuth` + `AdminLayout` under `/app`). Feature routes
  are spread into the private branch from `FEATURE_MODULES`.
- **`app/routes/feature-registry.ts`** is where feature modules are registered. It is currently
  empty. The sidebar is built from `CORE_NAVIGATION` (Dashboard) plus each feature's `navigation`.
- **Access control** has one engine, `hasAccess(user, { anyRole?, allPermissions? })` in
  `utils/access-control.ts`. Everything else uses it: `<RequireAccess>`, `<Can>`, `useAccess()`,
  and nav filtering. Frontend checks are for usability only. The backend must authorize every
  request itself.

## Rules that matter most

1. **Don't invent API contracts.** Add only endpoints the backend has confirmed. The auth endpoints
   in `services/endpoints/auth-endpoints.ts` are intentionally `null`. Do not build mock APIs that
   look like production integrations. Open items are in README → "Pending API contracts".
2. **Use tokens only in CSS.** Use `var(--token)` from `tokens.css`. Stylelint rejects raw colors
   and raw spacing, font-size, radius, shadow, and z-index values elsewhere.
3. **Keep the dependency direction.** `components/` never imports `services/` or `store/`.
   `services/` never imports `store/`. Features never import other features.
4. **Read config only through `app/configuration/env.ts`.** Never read `import.meta.env` directly.
   Never put secrets in `.env` files, because every `VITE_` variable reaches the browser.
5. **Don't store or log secrets.** Never put tokens or passwords in browser storage. Use `logger`
   (it redacts sensitive keys and writes nothing in production), never `console.log`. Use
   `useNotify`, never `alert`.
6. **Use path constants.** Take paths from `ROUTES` in `app/routes/paths.ts` (or a feature's own
   constants), never string literals.
7. **Follow the code conventions.** Use named exports only. Name component files in PascalCase and
   other files in kebab-case. Name constants in UPPER_SNAKE. No `any`. Keep components under about
   200 lines.
8. **Keep data in the right place.** Server data goes in React Query. Redux is only for global
   client state. Feature slices are injected lazily with `rootReducer.inject(...)`.

## Adding a business module

A new feature touches only `src/features/<name>/` plus two registration points:

1. `src/features/<name>/` with `routes.tsx` (exports a `FeatureModule`), `permissions.ts`,
   `api/<name>-service.ts`, `api/<name>-queries.ts`, `pages/`, `components/`, and `types.ts`.
2. `src/services/endpoints/<name>-endpoints.ts`, re-exported from `services/endpoints/index.ts`.
3. Append the module to `FEATURE_MODULES` in `app/routes/feature-registry.ts`.

See README → "Adding a feature module" for a complete worked example.

## Assumptions still to confirm with the backend team

- Auth uses an HttpOnly session cookie (`withCredentials: true`). The frontend handles no tokens.
- The role codes `STUDENT`, `SCHOOL_ADMIN`, `PORTAL_ADMIN`, and `ORGANIZATION_ADMIN` are not
  confirmed yet.
- The session, login, logout, refresh, CSRF, error envelope, pagination, and date/time formats are
  all unconfirmed. Until the session endpoint exists, every user is treated as signed out.
- TypeScript is pinned to `~6.0` and ESLint to 9, for compatibility with the lint plugins.

## Where to look

| Need                       | File                                                       |
| -------------------------- | ---------------------------------------------------------- |
| Full documentation         | `oes-frontend/README.md`                                   |
| Feature folder layout      | `oes-frontend/src/features/README.md`                      |
| Design tokens / theming    | `oes-frontend/src/styles/tokens.css`, `context/ThemeProvider.tsx` |
| Shared components          | `oes-frontend/src/components/<category>/index.ts`          |
| HTTP client and errors     | `oes-frontend/src/services/api/`                           |
| Session and auth state     | `oes-frontend/src/store/slices/auth-slice.ts`, `services/auth/` |
| Roles                      | `oes-frontend/src/constants/roles.ts`                      |
| Known UI limitations       | README → "Known limitations"                               |

# Feature modules

Each OES business module (exams, question banks, schools, results, …) lives in its own folder
here and depends only on shared code (`@/components`, `@/hooks`, `@/services`, …), never on
another feature. What does not live here:

- **HTTP code**: the API service goes in `services/<domain>/`, its models in `types/<domain>.ts`.
- **React Query hooks**: they go in `hooks/use-<domain>-queries.ts`.
- **Reusable UI**: anything business-agnostic (layout sections, grids, animations, buttons) goes
  in `src/components/<category>/`, so other features can use it too.

```
features/<feature-name>/
├── routes.tsx            # exports a FeatureModule (routes + sidebar entries)
├── permissions.ts        # permission constants for this feature (backend-confirmed values)
├── components/           # page-specific components only (render this feature's copy or data)
├── pages/                # route-level pages (lazy loaded)
├── types.ts              # UI-only types (API models go in src/types/<domain>.ts)
└── index.ts              # public surface, if other code must import from the feature
```

See the root README section "Adding a feature module" for the full walkthrough.

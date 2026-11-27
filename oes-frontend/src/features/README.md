# Feature modules

Each OES business module (exams, question banks, schools, results, …) lives in its own folder
here and depends only on shared code (`@/components`, `@/hooks`, `@/services/api`, …), never on
another feature.

```
features/<feature-name>/
├── routes.tsx            # exports a FeatureModule (routes + sidebar entries)
├── permissions.ts        # permission constants for this feature (backend-confirmed values)
├── api/
│   ├── <name>-service.ts # calls http.get/post… using the endpoint registry
│   └── <name>-queries.ts # React Query hooks + query keys
├── components/           # components used only by this feature
├── pages/                # route-level pages (lazy loaded)
├── types.ts
└── index.ts              # public surface, if other code must import from the feature
```

See the root README section "Adding a feature module" for the full walkthrough.

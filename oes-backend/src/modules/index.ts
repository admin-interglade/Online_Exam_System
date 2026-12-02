import { authModule } from './auth/index.js';
import type { AppModule } from './module.types.js';

/**
 * Registered feature modules (modules with HTTP routes). Scaffold a module with
 * `npm run module:new -- <name>`, then add it here. See src/modules/README.md.
 * Service-only modules (`schools`, `student-categories`) are used through their `index.ts`.
 */
export const appModules: readonly AppModule[] = [authModule];

export type { AppModule } from './module.types.js';

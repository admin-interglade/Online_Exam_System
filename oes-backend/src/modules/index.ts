import type { AppModule } from './module.types.js';

/**
 * Registered feature modules. Empty in the foundation by design. Scaffold a module with
 * `npm run module:new -- <name>`, then add it here. See src/modules/README.md.
 */
export const appModules: readonly AppModule[] = [];

export type { AppModule } from './module.types.js';

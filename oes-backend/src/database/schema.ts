/**
 * The Kysely database type. It is intentionally empty in the foundation: no business tables
 * exist yet. Each module declares its tables with declaration merging, keeping ownership
 * inside the module:
 *
 *   // src/modules/schools/schools.tables.ts
 *   declare module '../../database/schema.js' {
 *     interface Database {
 *       schools: SchoolsTable;
 *     }
 *   }
 *
 * See docs/database-conventions.md for column, key and naming rules.
 */
// eslint-disable-next-line @typescript-eslint/no-empty-object-type -- extended by modules via declaration merging
export interface Database {}

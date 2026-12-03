/**
 * Public surface of the schools module. It owns the `schools` and `school_logos` tables but has
 * no HTTP routes of its own: the Portal Admin endpoints live in the `school-management` module,
 * which also needs the auth module (and auth already depends on this one).
 */
export * from './school-management.schemas.js';
export {
  SCHOOL_EXPORT_COLUMNS,
  type SchoolManagementDeps,
  SchoolManagementService,
} from './school-management.service.js';
export {
  LOGO_CONTENT_TYPES,
  type LogoContentType,
  SCHOOL_BOARDS,
  type SchoolStatus,
} from './school-rules.js';
export {
  MAX_SCHOOL_OPTIONS,
  type SchoolOption,
  type SchoolRefDto,
  SchoolsService,
} from './schools.service.js';

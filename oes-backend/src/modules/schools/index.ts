/**
 * Public surface of the schools module. It has no HTTP routes yet (school management is a
 * separate Portal Admin ticket), so it is not listed in `appModules`; other modules use the
 * service below.
 */
export { MAX_SCHOOL_OPTIONS, type SchoolOption, SchoolsService } from './schools.service.js';

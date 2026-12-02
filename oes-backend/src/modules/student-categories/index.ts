/**
 * Public surface of the student-categories module. No HTTP routes yet (category configuration
 * is a separate Portal Admin ticket), so it is not listed in `appModules`.
 */
export {
  type CategoryResolution,
  type CategoryReviewReason,
  StudentCategoriesService,
} from './student-categories.service.js';

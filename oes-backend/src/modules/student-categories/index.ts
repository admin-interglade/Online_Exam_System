/**
 * Public surface of the student-categories module. No HTTP routes of its own (category
 * configuration is a separate Portal Admin ticket); the public site lists categories through
 * `listPublic`.
 */
export {
  type CategoryResolution,
  type CategoryReviewReason,
  describeCategory,
  pickCategory,
  type PublicCategory,
  StudentCategoriesService,
} from './student-categories.service.js';

/**
 * Exam templates (Portal Admin). CONFIRMED: implemented by the oes-backend `exam-templates`
 * module (oes-backend/docs/exam-templates-api.md, ADR 0020). Paths are relative to
 * VITE_API_BASE_URL (`…/api/v1`).
 *
 * Every capability is typed `… | null`: a `null` path switches the matching action off in the
 * UI ("Not available yet", see features/exam-templates/access.ts). Set a path only for an
 * operation the backend serves; never guess one. R20–R22 (`/admin/exams`) configure an exam and
 * are NOT used for templates (`exam-configuration-endpoints.ts`).
 */
const template = (id: string) => `/admin/exam-templates/${encodeURIComponent(id)}`;

export const EXAM_TEMPLATE_ENDPOINTS: {
  /** GET: categories, levels, accepted values, question bank topics, defaults and limits. */
  readonly options: string | null;
  /** GET ?categoryId&examLevelId: published actual versions an exam may follow. */
  readonly usableVersions: string | null;
  /** GET ?page&pageSize&sort&q&categoryId&examLevelId&templateType&status. */
  readonly list: string | null;
  /** POST: creates the template as DRAFT version 1. */
  readonly create: string | null;
  /** GET: the latest version, or `?version=n`. */
  readonly detail: ((id: string) => string) | null;
  /** PUT: saves the DRAFT version (whole configuration + `expectedUpdatedAt`). */
  readonly update: ((id: string) => string) | null;
  /** POST { expectedUpdatedAt }: question bank check of the saved draft. */
  readonly validate: ((id: string) => string) | null;
  /** POST { expectedUpdatedAt }: publishes after a fresh check. 422 when it fails. */
  readonly publish: ((id: string) => string) | null;
  /** POST: starts the next version as a draft copy of the latest published version. */
  readonly versions: ((id: string) => string) | null;
} = {
  options: '/admin/exam-templates/options',
  usableVersions: '/admin/exam-templates/usable-versions',
  list: '/admin/exam-templates',
  create: '/admin/exam-templates',
  detail: template,
  update: template,
  validate: (id) => `${template(id)}/validate`,
  publish: (id) => `${template(id)}/publish`,
  versions: (id) => `${template(id)}/versions`,
};

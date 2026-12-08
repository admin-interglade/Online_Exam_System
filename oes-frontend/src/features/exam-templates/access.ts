import { EXAM_TEMPLATE_ENDPOINTS } from '@/services/endpoints';
import { type AccessRequirement } from '@/types/auth';

export const EXAM_TEMPLATE_PATHS = {
  list: '/app/exam-templates',
  create: '/app/exam-templates/new',
  detailPattern: '/app/exam-templates/:templateId',
  /** The latest version, or one earlier version with `version`. */
  detail: (id: string, version?: number) =>
    `/app/exam-templates/${encodeURIComponent(id)}${version === undefined ? '' : `?version=${String(version)}`}`,
} as const;

/** The editor's Publication card; the list's Validate and Publish actions open the page here. */
export const PUBLICATION_ANCHOR = 'publication';

/**
 * Backend matrix: `exams:read` + `exams:manage` (Portal Admin and Organization Admin). Students
 * hold `exams:read`, so the screen is gated on `exams:manage`. Usability only: the backend
 * authorizes every call.
 */
export const EXAM_TEMPLATE_ACCESS: AccessRequirement = {
  allPermissions: ['exams:read', 'exams:manage'],
};

/** What the agreed backend contract supports. A capability without an endpoint is off. */
export interface ExamTemplateContract {
  /** Templates can be listed and opened. Without it the whole screen is unavailable. */
  readonly browse: boolean;
  readonly create: boolean;
  readonly saveDraft: boolean;
  /** The backend can check a draft against the approved question bank. */
  readonly validate: boolean;
  readonly publish: boolean;
  /** The backend can start a new version of a published template. */
  readonly createVersion: boolean;
}

/**
 * Follows the endpoint registry: an action is offered only when its path is set. The UI never
 * simulates a missing operation (no local status, version number or availability count).
 */
export const EXAM_TEMPLATE_CONTRACT: ExamTemplateContract = {
  browse:
    EXAM_TEMPLATE_ENDPOINTS.options !== null &&
    EXAM_TEMPLATE_ENDPOINTS.list !== null &&
    EXAM_TEMPLATE_ENDPOINTS.detail !== null,
  create: EXAM_TEMPLATE_ENDPOINTS.options !== null && EXAM_TEMPLATE_ENDPOINTS.create !== null,
  saveDraft: EXAM_TEMPLATE_ENDPOINTS.update !== null,
  validate: EXAM_TEMPLATE_ENDPOINTS.validate !== null,
  publish: EXAM_TEMPLATE_ENDPOINTS.publish !== null,
  createVersion: EXAM_TEMPLATE_ENDPOINTS.versions !== null,
};

export const NOT_AVAILABLE = 'Not available yet';

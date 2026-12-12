/**
 * Study material library. CONFIRMED: oes-backend docs/study-materials-api.md. Paths are relative
 * to VITE_API_BASE_URL (`…/api/v1`). The backend never returns a storage key; students get
 * short-lived signed URLs only.
 */
const material = (id: string) => `/admin/study-materials/${encodeURIComponent(id)}`;

export const STUDY_MATERIAL_ENDPOINTS = {
  /** GET: levels, categories, sections with topics, types, difficulties, providers, limits. */
  options: '/admin/study-materials/options',
  /** GET ?page&pageSize&levelId&categoryId&sectionId&topicId&difficulty&type&status&visibility&search&sort; POST creates a draft. */
  list: '/admin/study-materials',
  /** GET one material; PUT { …metadata, expectedUpdatedAt }. */
  detail: material,
  /** POST multipart `file` (also replaces). */
  file: (id: string) => `${material(id)}/file`,
  /** POST { videoType: 'VIDEO_LINK', videoUrl }. */
  video: (id: string) => `${material(id)}/video`,
  /** PATCH { type, categoryIds? }. */
  visibility: (id: string) => `${material(id)}/visibility`,
  publish: (id: string) => `${material(id)}/publish`,
  unpublish: (id: string) => `${material(id)}/unpublish`,
  archive: (id: string) => `${material(id)}/archive`,
  restore: (id: string) => `${material(id)}/restore`,
  /** GET: what a student would get (signed URL, content or link). */
  preview: (id: string) => `${material(id)}/preview`,
  /** POST { name }. */
  sections: '/admin/study-materials/sections',
  /** POST { sectionId, name }. */
  topics: '/admin/study-materials/topics',
} as const;

const studentMaterial = (id: string) => `/student/study-materials/${encodeURIComponent(id)}`;

export const STUDENT_STUDY_MATERIAL_ENDPOINTS = {
  /** GET ?page&pageSize&levelId&categoryId&sectionId&topicId&difficulty&type&search. */
  list: '/student/study-materials',
  /** GET: summary plus content, signed accessUrl or external link; logs a view. */
  detail: studentMaterial,
  /** POST (GET also works): { downloadUrl, fileName, expiresAt }; 403 when not allowed. */
  download: (id: string) => `${studentMaterial(id)}/download`,
} as const;

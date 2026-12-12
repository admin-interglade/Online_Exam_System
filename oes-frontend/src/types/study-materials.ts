/** Study material library. Contract: docs/api-contracts/study-materials.md. */

export type MaterialType =
  | 'PDF'
  | 'WORKSHEET'
  | 'VIDEO'
  | 'VIDEO_LINK'
  | 'ARTICLE'
  // Legacy rows only; the admin API never creates these.
  | 'DOCUMENT'
  | 'IMAGE'
  | 'LINK';
export type MaterialDifficulty = 'EASY' | 'MEDIUM' | 'HARD';
export type MaterialStatus = 'DRAFT' | 'PUBLISHED' | 'ARCHIVED';
export type VisibilityType = 'ALL_STUDENTS' | 'NON_QUALIFIED_STUDENTS' | 'SPECIFIC_CATEGORIES';
export type MaterialAction =
  | 'EDIT'
  | 'PUBLISH'
  | 'UNPUBLISH'
  | 'ARCHIVE'
  | 'RESTORE'
  | 'REPLACE_FILE'
  | 'SET_VISIBILITY'
  | 'PREVIEW';
/** The four state changes that need a confirmation. */
export type LifecycleAction = 'publish' | 'unpublish' | 'archive' | 'restore';

export interface Named {
  id: string;
  name: string;
}

export type TopicOption = Named;
export interface SectionOption extends Named {
  topics: TopicOption[];
}

/** A coded choice from the backend; `label` falls back to the frontend's own copy. */
export interface CodedOption<TCode extends string = string> {
  code: TCode;
  label: string | null;
}

export interface MaterialVisibility {
  type: VisibilityType;
  categoryIds: string[];
  categories: Named[];
}

export interface StudyMaterialSummary {
  id: string;
  title: string;
  description: string | null;
  type: MaterialType;
  level: Named | null;
  category: Named | null;
  section: Named | null;
  topic: Named | null;
  difficulty: MaterialDifficulty | null;
  visibility: MaterialVisibility;
  downloadAllowed: boolean;
  status: MaterialStatus;
  hasSource: boolean;
  fileName: string | null;
  fileSize: number | null;
  contentType: string | null;
  externalUrl: string | null;
  videoProvider: string | null;
  publishedAt: string | null;
  updatedAt: string;
  createdAt: string;
  createdBy: string | null;
  allowedActions: MaterialAction[];
}

/** Detail adds the article body (never in list rows). */
export interface StudyMaterial extends StudyMaterialSummary {
  content: string | null;
}

export interface MaterialLimits {
  maxFileBytes: number;
  maxVideoBytes: number;
  maxContentLength: number;
}

export interface MaterialOptions {
  levels: Named[];
  categories: Named[];
  sections: SectionOption[];
  types: CodedOption<MaterialType>[];
  difficulties: CodedOption<MaterialDifficulty>[];
  visibilityTypes: CodedOption<VisibilityType>[];
  statuses: CodedOption<MaterialStatus>[];
  /** Allowed video hosts, e.g. `youtube.com`. */
  videoProviders: string[];
  limits: MaterialLimits;
}

export interface PageMeta {
  page: number;
  pageSize: number;
  totalItems: number;
  totalPages: number;
}
export interface Page<TItem> {
  items: TItem[];
  page: PageMeta;
}

export type MaterialSortField = 'title' | 'updatedAt' | 'publishedAt' | 'createdAt';

export interface MaterialListQuery {
  search: string;
  levelId: string | null;
  categoryId: string | null;
  sectionId: string | null;
  topicId: string | null;
  difficulty: MaterialDifficulty | null;
  type: MaterialType | null;
  status: MaterialStatus | null;
  visibility: VisibilityType | null;
  page: number;
  pageSize: number;
  sort: { field: MaterialSortField; direction: 'asc' | 'desc' };
}

/** Metadata of `POST /` and `PUT /:id` (visibility, file and video have their own calls). */
export interface MaterialMetadata {
  title: string;
  description: string | null;
  type: MaterialType;
  levelId: string | null;
  categoryId: string | null;
  sectionId: string | null;
  topicId: string | null;
  difficulty: MaterialDifficulty | null;
  downloadAllowed: boolean;
  /** ARTICLE only. */
  content?: string;
}
export interface MaterialUpdate extends MaterialMetadata {
  expectedUpdatedAt: string;
}
export interface VisibilityInput {
  type: VisibilityType;
  categoryIds: string[];
}

export interface MaterialPreview {
  accessUrl: string | null;
  content: string | null;
  externalUrl: string | null;
  expiresAt: string | null;
}

// Student side

export interface StudentMaterialSummary {
  id: string;
  title: string;
  description: string | null;
  type: MaterialType;
  level: Named | null;
  category: Named | null;
  section: Named | null;
  topic: Named | null;
  difficulty: MaterialDifficulty | null;
  downloadAllowed: boolean;
  publishedAt: string | null;
}

export interface StudentMaterial extends StudentMaterialSummary {
  content: string | null;
  accessUrl: string | null;
  expiresAt: string | null;
  externalUrl: string | null;
  fileName: string | null;
  contentType: string | null;
}

export interface StudentFilterOptions {
  levels: Named[];
  categories: Named[];
  sections: SectionOption[];
  types: CodedOption<MaterialType>[];
  difficulties: CodedOption<MaterialDifficulty>[];
}

export interface StudentMaterialPage extends Page<StudentMaterialSummary> {
  filters: StudentFilterOptions;
}

export interface StudentMaterialQuery {
  search: string;
  levelId: string | null;
  categoryId: string | null;
  sectionId: string | null;
  topicId: string | null;
  difficulty: MaterialDifficulty | null;
  type: MaterialType | null;
  page: number;
  pageSize: number;
}

export interface MaterialDownload {
  downloadUrl: string;
  fileName: string | null;
  expiresAt: string | null;
}

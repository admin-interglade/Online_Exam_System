import { http } from '@/services/api/api-client';
import { STUDENT_STUDY_MATERIAL_ENDPOINTS, STUDY_MATERIAL_ENDPOINTS } from '@/services/endpoints';
import {
  type LifecycleAction,
  type MaterialDownload,
  type MaterialListQuery,
  type MaterialMetadata,
  type MaterialOptions,
  type MaterialPreview,
  type MaterialUpdate,
  type Named,
  type Page,
  type StudentMaterial,
  type StudentMaterialPage,
  type StudentMaterialQuery,
  type StudyMaterial,
  type StudyMaterialSummary,
  type VisibilityInput,
} from '@/types/study-materials';

import {
  parseDownload,
  parseMaterial,
  parseMaterialOptions,
  parseMaterialPage,
  parseMaterialPreview,
  parseNamed,
  parseStudentMaterial,
  parseStudentMaterialPage,
} from './study-material-parsers';

/** A video of 100 MB needs longer than an ordinary request. */
const UPLOAD_TIMEOUT_MS = 300_000;

export const STUDY_MATERIAL_QUERY_KEYS = {
  all: ['study-materials'] as const,
  options: () => [...STUDY_MATERIAL_QUERY_KEYS.all, 'options'] as const,
  lists: () => [...STUDY_MATERIAL_QUERY_KEYS.all, 'list'] as const,
  list: (query: MaterialListQuery) => [...STUDY_MATERIAL_QUERY_KEYS.lists(), query] as const,
  detail: (id: string) => [...STUDY_MATERIAL_QUERY_KEYS.all, 'detail', id] as const,
  preview: (id: string) => [...STUDY_MATERIAL_QUERY_KEYS.all, 'preview', id] as const,
};

export const STUDENT_MATERIAL_QUERY_KEYS = {
  all: ['student-study-materials'] as const,
  list: (query: StudentMaterialQuery) =>
    [...STUDENT_MATERIAL_QUERY_KEYS.all, 'list', query] as const,
  detail: (id: string) => [...STUDENT_MATERIAL_QUERY_KEYS.all, 'detail', id] as const,
};

/** Only filters that are set are sent; the backend rejects empty values. */
export function materialListParams(query: MaterialListQuery): Record<string, string> {
  const params: Record<string, string> = {
    page: String(query.page),
    pageSize: String(query.pageSize),
    sort: `${query.sort.direction === 'desc' ? '-' : ''}${query.sort.field}`,
  };
  if (query.search.trim() !== '') params.search = query.search.trim();
  const filters = {
    levelId: query.levelId,
    categoryId: query.categoryId,
    sectionId: query.sectionId,
    topicId: query.topicId,
    difficulty: query.difficulty,
    type: query.type,
    status: query.status,
    visibility: query.visibility,
  };
  for (const [key, value] of Object.entries(filters)) if (value) params[key] = value;
  return params;
}

export function studentMaterialParams(query: StudentMaterialQuery): Record<string, string> {
  const params: Record<string, string> = {
    page: String(query.page),
    pageSize: String(query.pageSize),
  };
  if (query.search.trim() !== '') params.search = query.search.trim();
  const filters = {
    levelId: query.levelId,
    categoryId: query.categoryId,
    sectionId: query.sectionId,
    topicId: query.topicId,
    difficulty: query.difficulty,
    type: query.type,
  };
  for (const [key, value] of Object.entries(filters)) if (value) params[key] = value;
  return params;
}

/** Study material library for Portal Admins. Every call throws ApiError on failure. */
export const studyMaterialService = {
  async fetchOptions(signal?: AbortSignal): Promise<MaterialOptions> {
    return parseMaterialOptions(
      await http.get<unknown>(STUDY_MATERIAL_ENDPOINTS.options, { signal }),
    );
  },

  async fetchMaterials(
    query: MaterialListQuery,
    signal?: AbortSignal,
  ): Promise<Page<StudyMaterialSummary>> {
    return parseMaterialPage(
      await http.get<unknown>(STUDY_MATERIAL_ENDPOINTS.list, {
        signal,
        params: materialListParams(query),
      }),
    );
  },

  async fetchMaterial(id: string, signal?: AbortSignal): Promise<StudyMaterial> {
    return parseMaterial(await http.get<unknown>(STUDY_MATERIAL_ENDPOINTS.detail(id), { signal }));
  },

  /** Creates a DRAFT; publishing is a separate call. */
  async createMaterial(input: MaterialMetadata): Promise<StudyMaterial> {
    return parseMaterial(await http.post<unknown>(STUDY_MATERIAL_ENDPOINTS.list, input));
  },

  async updateMaterial(id: string, input: MaterialUpdate): Promise<StudyMaterial> {
    return parseMaterial(await http.put<unknown>(STUDY_MATERIAL_ENDPOINTS.detail(id), input));
  },

  /** Uploads or replaces the file (multipart field `file`). Never retried automatically. */
  async uploadFile(id: string, file: File): Promise<StudyMaterial> {
    const body = new FormData();
    body.append('file', file);
    return parseMaterial(
      await http.post<unknown>(STUDY_MATERIAL_ENDPOINTS.file(id), body, {
        timeout: UPLOAD_TIMEOUT_MS,
      }),
    );
  },

  async setVideoLink(id: string, videoUrl: string): Promise<StudyMaterial> {
    return parseMaterial(
      await http.post<unknown>(STUDY_MATERIAL_ENDPOINTS.video(id), {
        videoType: 'VIDEO_LINK',
        videoUrl,
      }),
    );
  },

  async setVisibility(id: string, input: VisibilityInput): Promise<StudyMaterial> {
    return parseMaterial(
      await http.patch<unknown>(STUDY_MATERIAL_ENDPOINTS.visibility(id), {
        type: input.type,
        ...(input.type === 'SPECIFIC_CATEGORIES' ? { categoryIds: input.categoryIds } : {}),
      }),
    );
  },

  async changeStatus(id: string, action: LifecycleAction): Promise<StudyMaterial> {
    return parseMaterial(await http.post<unknown>(STUDY_MATERIAL_ENDPOINTS[action](id), {}));
  },

  async fetchPreview(id: string, signal?: AbortSignal): Promise<MaterialPreview> {
    return parseMaterialPreview(
      await http.get<unknown>(STUDY_MATERIAL_ENDPOINTS.preview(id), { signal }),
    );
  },

  async createSection(name: string): Promise<Named> {
    return parseNamed(await http.post<unknown>(STUDY_MATERIAL_ENDPOINTS.sections, { name }));
  },

  async createTopic(sectionId: string, name: string): Promise<Named> {
    return parseNamed(
      await http.post<unknown>(STUDY_MATERIAL_ENDPOINTS.topics, { sectionId, name }),
    );
  },
};

/** Study materials a student may open. Visibility is decided by the backend on every call. */
export const studentStudyMaterialService = {
  async fetchMaterials(
    query: StudentMaterialQuery,
    signal?: AbortSignal,
  ): Promise<StudentMaterialPage> {
    return parseStudentMaterialPage(
      await http.get<unknown>(STUDENT_STUDY_MATERIAL_ENDPOINTS.list, {
        signal,
        params: studentMaterialParams(query),
      }),
    );
  },

  /** Each call logs a view and returns a fresh signed URL. */
  async fetchMaterial(id: string, signal?: AbortSignal): Promise<StudentMaterial> {
    return parseStudentMaterial(
      await http.get<unknown>(STUDENT_STUDY_MATERIAL_ENDPOINTS.detail(id), { signal }),
    );
  },

  /** Fresh short-lived download URL; 403 `STUDY_MATERIAL_DOWNLOAD_NOT_ALLOWED` when restricted. */
  async download(id: string): Promise<MaterialDownload> {
    return parseDownload(
      await http.post<unknown>(STUDENT_STUDY_MATERIAL_ENDPOINTS.download(id), {}),
    );
  },
};

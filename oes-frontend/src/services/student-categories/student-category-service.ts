import { http } from '@/services/api/api-client';
import { ApiError } from '@/services/api/api-error';
import {
  bool,
  count,
  list,
  nullableText,
  oneOf,
  pageMeta,
  parseEnvelope,
  record,
  ShapeError,
  text,
} from '@/services/api/response-narrowing';
import { STUDENT_CATEGORY_ENDPOINTS } from '@/services/endpoints';
import {
  type CategoryExam,
  type CategoryListPage,
  type CategoryListQuery,
  type CreateCategoryInput,
  type StudentCategory,
  type StudentCategoryDetail,
  type UpdateCategoryInput,
} from '@/types/student-categories';

/*
 * Wire format of oes-backend `student-category-management.schemas.ts`: the list is
 * `{ data: StudentCategory[], meta: { pagination } }`, everything else `{ data }`. A missing or
 * malformed field is a broken response (ApiError), never a silent default.
 */

export const STUDENT_CATEGORIES_QUERY_KEY = ['admin', 'student-categories'] as const;

function integer(value: unknown): number {
  if (typeof value !== 'number' || !Number.isInteger(value)) throw new ShapeError();
  return value;
}

function parseCategoryFields(value: unknown): StudentCategory {
  const raw = record(value);
  return {
    id: text(raw.id),
    code: text(raw.code),
    name: text(raw.name),
    minAge: count(raw.minAge),
    maxAge: count(raw.maxAge),
    minGrade: count(raw.minGrade),
    maxGrade: count(raw.maxGrade),
    grades: list(raw.grades).map(count),
    ageCutoffDate: nullableText(raw.ageCutoffDate),
    priority: integer(raw.priority),
    status: oneOf(raw.status, ['ACTIVE', 'INACTIVE'] as const),
    active: bool(raw.active),
    availableForNewExams: bool(raw.availableForNewExams),
    examCount: count(raw.examCount),
    studentCount: count(raw.studentCount),
    createdAt: text(raw.createdAt),
    updatedAt: text(raw.updatedAt),
  };
}

function parseExam(value: unknown): CategoryExam {
  const raw = record(value);
  return { id: text(raw.id), title: text(raw.title), status: text(raw.status) };
}

export function parseCategoryList(payload: unknown): CategoryListPage {
  try {
    const raw = record(payload);
    return {
      items: list(raw.data).map(parseCategoryFields),
      page: pageMeta(record(raw.meta).pagination),
    };
  } catch (error) {
    if (error instanceof ShapeError) {
      throw new ApiError('unknown', { cause: 'Unexpected student category list response shape' });
    }
    throw error;
  }
}

export function parseCategoryDetail(payload: unknown): StudentCategoryDetail {
  return parseEnvelope(payload, 'student category', (data) => ({
    ...parseCategoryFields(data),
    exams: list(record(data).exams).map(parseExam),
  }));
}

/** A capability without a path can never reach the network. */
function configured<T>(endpoint: T | null): T {
  if (endpoint === null) {
    throw new ApiError('unknown', { cause: 'Student category endpoint is not configured' });
  }
  return endpoint;
}

function listParams(query: CategoryListQuery): Record<string, string | number> {
  const q = query.q?.trim();
  return {
    page: query.page,
    pageSize: query.pageSize,
    ...(q ? { q } : {}),
    ...(query.status ? { status: query.status } : {}),
    ...(query.age !== undefined ? { age: query.age } : {}),
    ...(query.grade !== undefined ? { grade: query.grade } : {}),
  };
}

/** The create body holds exactly the fields of `CreateStudentCategory` (a strict schema). */
function createBody(input: CreateCategoryInput) {
  return {
    name: input.name,
    minAge: input.minAge,
    maxAge: input.maxAge,
    grades: input.grades,
    ...(input.ageCutoffDate ? { ageCutoffDate: input.ageCutoffDate } : {}),
    priority: input.priority,
    ...(input.code ? { code: input.code } : {}),
    active: input.active,
  };
}

const UPDATE_FIELDS = [
  'name',
  'minAge',
  'maxAge',
  'grades',
  'ageCutoffDate',
  'priority',
  'expectedUpdatedAt',
] as const;

/** Only the known fields that are present; the backend changes only what is sent. */
function updateBody(input: UpdateCategoryInput): Record<string, unknown> {
  const body: Record<string, unknown> = {};
  for (const field of UPDATE_FIELDS) {
    if (input[field] !== undefined) body[field] = input[field];
  }
  return body;
}

/** Student category management. Every call throws ApiError on failure. */
export const studentCategoryService = {
  async list(query: CategoryListQuery, signal?: AbortSignal): Promise<CategoryListPage> {
    const payload = await http.get<unknown>(configured(STUDENT_CATEGORY_ENDPOINTS.categories), {
      params: listParams(query),
      signal,
    });
    return parseCategoryList(payload);
  },

  async get(id: string, signal?: AbortSignal): Promise<StudentCategoryDetail> {
    const payload = await http.get<unknown>(configured(STUDENT_CATEGORY_ENDPOINTS.category)(id), {
      signal,
    });
    return parseCategoryDetail(payload);
  },

  async create(input: CreateCategoryInput): Promise<StudentCategoryDetail> {
    const payload = await http.post<unknown>(
      configured(STUDENT_CATEGORY_ENDPOINTS.categories),
      createBody(input),
    );
    return parseCategoryDetail(payload);
  },

  async update(id: string, input: UpdateCategoryInput): Promise<StudentCategoryDetail> {
    const payload = await http.put<unknown>(
      configured(STUDENT_CATEGORY_ENDPOINTS.category)(id),
      updateBody(input),
    );
    return parseCategoryDetail(payload);
  },

  /** Activates or deactivates; `expectedUpdatedAt` guards against someone else's change. */
  async setActive(
    id: string,
    active: boolean,
    expectedUpdatedAt: string,
  ): Promise<StudentCategoryDetail> {
    const path = active
      ? configured(STUDENT_CATEGORY_ENDPOINTS.activateCategory)(id)
      : configured(STUDENT_CATEGORY_ENDPOINTS.deactivateCategory)(id);
    const payload = await http.post<unknown>(path, { expectedUpdatedAt });
    return parseCategoryDetail(payload);
  },
};

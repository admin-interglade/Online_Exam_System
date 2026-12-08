import {
  type ExamTemplateListQuery,
  type TemplateSortField,
  type TemplateType,
} from '@/types/exam-templates';

/** The list keeps search, filters, sort and page in the URL (survives navigation and reloads). */

export const PAGE_SIZE_OPTIONS = [10, 20, 50, 100] as const;
const DEFAULT_PAGE_SIZE = 20;
const SORT_FIELDS: readonly TemplateSortField[] = ['name', 'createdAt', 'updatedAt'];
const TYPES: readonly TemplateType[] = ['PRACTICE', 'ACTUAL'];
/** Category and level ids come from the backend; only their shape is checked here. */
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Statuses come from the backend's options; only their shape is checked here. */
const STATUS_PATTERN = /^[A-Z][A-Z_]{0,39}$/;

export const DEFAULT_QUERY: ExamTemplateListQuery = {
  q: '',
  categoryId: null,
  examLevelId: null,
  templateType: null,
  status: null,
  page: 1,
  pageSize: DEFAULT_PAGE_SIZE,
  sort: { field: 'updatedAt', direction: 'desc' },
};

function positiveInt(value: string | null, fallback: number): number {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
}

const matching = (value: string | null, pattern: RegExp) =>
  value !== null && pattern.test(value) ? value : null;

/** Unknown or malformed parameters fall back to defaults instead of reaching the API. */
export function readQuery(params: URLSearchParams): ExamTemplateListQuery {
  const type = params.get('templateType');
  const pageSize = positiveInt(params.get('pageSize'), DEFAULT_PAGE_SIZE);
  const rawSort = params.get('sort') ?? '';
  const field = rawSort.replace(/^-/, '');
  return {
    q: (params.get('q') ?? '').slice(0, 100),
    categoryId: matching(params.get('categoryId'), UUID_PATTERN),
    examLevelId: matching(params.get('examLevelId'), UUID_PATTERN),
    templateType: TYPES.includes(type as TemplateType) ? (type as TemplateType) : null,
    status: matching(params.get('status'), STATUS_PATTERN),
    page: positiveInt(params.get('page'), 1),
    pageSize: (PAGE_SIZE_OPTIONS as readonly number[]).includes(pageSize)
      ? pageSize
      : DEFAULT_PAGE_SIZE,
    sort: SORT_FIELDS.includes(field as TemplateSortField)
      ? { field: field as TemplateSortField, direction: rawSort.startsWith('-') ? 'desc' : 'asc' }
      : DEFAULT_QUERY.sort,
  };
}

export function writeQuery(query: ExamTemplateListQuery): URLSearchParams {
  const params = new URLSearchParams();
  if (query.q.trim() !== '') params.set('q', query.q);
  if (query.categoryId) params.set('categoryId', query.categoryId);
  if (query.examLevelId) params.set('examLevelId', query.examLevelId);
  if (query.templateType) params.set('templateType', query.templateType);
  if (query.status) params.set('status', query.status);
  if (query.sort.field !== 'updatedAt' || query.sort.direction !== 'desc') {
    params.set('sort', `${query.sort.direction === 'desc' ? '-' : ''}${query.sort.field}`);
  }
  if (query.pageSize !== DEFAULT_PAGE_SIZE) params.set('pageSize', String(query.pageSize));
  if (query.page !== 1) params.set('page', String(query.page));
  return params;
}

export function hasFilters(query: ExamTemplateListQuery): boolean {
  return (
    query.q.trim() !== '' ||
    query.categoryId !== null ||
    query.examLevelId !== null ||
    query.templateType !== null ||
    query.status !== null
  );
}

export function toSortField(columnId: string): TemplateSortField {
  return SORT_FIELDS.includes(columnId as TemplateSortField)
    ? (columnId as TemplateSortField)
    : 'updatedAt';
}

import {
  DIFFICULTIES,
  MATERIAL_TYPES,
  STATUSES,
  VISIBILITY_TYPES,
} from '@/constants/study-materials';
import { type MaterialListQuery, type MaterialSortField } from '@/types/study-materials';

/** The list keeps search, filters, sort and page in the URL, so "back" restores them. */

export const PAGE_SIZE_OPTIONS = [10, 20, 50, 100] as const;
export const DEFAULT_PAGE_SIZE = 20;
export const SEARCH_LIMIT = 100;
const SORT_FIELDS: readonly MaterialSortField[] = [
  'updatedAt',
  'title',
  'publishedAt',
  'createdAt',
];

export const DEFAULT_QUERY: MaterialListQuery = {
  search: '',
  levelId: null,
  categoryId: null,
  sectionId: null,
  topicId: null,
  difficulty: null,
  type: null,
  status: null,
  visibility: null,
  page: 1,
  pageSize: DEFAULT_PAGE_SIZE,
  sort: { field: 'updatedAt', direction: 'desc' },
};

function positiveInt(value: string | null, fallback: number): number {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
}

function member<T extends string>(value: string | null, allowed: readonly T[]): T | null {
  return allowed.includes(value as T) ? (value as T) : null;
}

/** Ids are opaque; only a bounded, URL-safe token is passed on. */
function id(value: string | null): string | null {
  return value !== null && /^[\w-]{1,64}$/.test(value) ? value : null;
}

/** Unknown or malformed parameters fall back to defaults instead of reaching the API. */
export function readQuery(params: URLSearchParams): MaterialListQuery {
  const rawSort = params.get('sort') ?? '';
  const field = rawSort.replace(/^-/, '');
  const pageSize = positiveInt(params.get('pageSize'), DEFAULT_PAGE_SIZE);
  const sectionId = id(params.get('sectionId'));
  return {
    search: (params.get('search') ?? '').slice(0, SEARCH_LIMIT),
    levelId: id(params.get('levelId')),
    categoryId: id(params.get('categoryId')),
    sectionId,
    topicId: sectionId === null ? null : id(params.get('topicId')),
    difficulty: member(params.get('difficulty'), DIFFICULTIES),
    type: member(params.get('type'), MATERIAL_TYPES),
    status: member(params.get('status'), STATUSES),
    visibility: member(params.get('visibility'), VISIBILITY_TYPES),
    page: positiveInt(params.get('page'), 1),
    pageSize: (PAGE_SIZE_OPTIONS as readonly number[]).includes(pageSize)
      ? pageSize
      : DEFAULT_PAGE_SIZE,
    sort: SORT_FIELDS.includes(field as MaterialSortField)
      ? { field: field as MaterialSortField, direction: rawSort.startsWith('-') ? 'desc' : 'asc' }
      : DEFAULT_QUERY.sort,
  };
}

const FILTER_KEYS = [
  'levelId',
  'categoryId',
  'sectionId',
  'topicId',
  'difficulty',
  'type',
  'status',
  'visibility',
] as const;

export function writeQuery(query: MaterialListQuery): URLSearchParams {
  const params = new URLSearchParams();
  if (query.search.trim() !== '') params.set('search', query.search);
  for (const key of FILTER_KEYS) {
    const value = query[key];
    if (value) params.set(key, value);
  }
  if (query.sort.field !== 'updatedAt' || query.sort.direction !== 'desc') {
    params.set('sort', `${query.sort.direction === 'desc' ? '-' : ''}${query.sort.field}`);
  }
  if (query.pageSize !== DEFAULT_PAGE_SIZE) params.set('pageSize', String(query.pageSize));
  if (query.page !== 1) params.set('page', String(query.page));
  return params;
}

export function hasFilters(query: MaterialListQuery): boolean {
  return query.search.trim() !== '' || FILTER_KEYS.some((key) => query[key] !== null);
}

export function toSortField(columnId: string): MaterialSortField {
  return SORT_FIELDS.includes(columnId as MaterialSortField)
    ? (columnId as MaterialSortField)
    : 'updatedAt';
}

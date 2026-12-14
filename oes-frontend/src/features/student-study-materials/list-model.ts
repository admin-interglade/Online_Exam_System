import { DIFFICULTIES, MATERIAL_TYPES } from '@/constants/study-materials';
import { type StudentMaterialQuery } from '@/types/study-materials';

/** The student library keeps its search and filters in the URL, so "back" restores them. */

export const PAGE_SIZE = 12;
export const SEARCH_LIMIT = 100;

export const DEFAULT_QUERY: StudentMaterialQuery = {
  search: '',
  levelId: null,
  categoryId: null,
  sectionId: null,
  topicId: null,
  difficulty: null,
  type: null,
  page: 1,
  pageSize: PAGE_SIZE,
};

function id(value: string | null): string | null {
  return value !== null && /^[\w-]{1,64}$/.test(value) ? value : null;
}

function member<T extends string>(value: string | null, allowed: readonly T[]): T | null {
  return allowed.includes(value as T) ? (value as T) : null;
}

export function readQuery(params: URLSearchParams): StudentMaterialQuery {
  const page = Number(params.get('page'));
  const sectionId = id(params.get('sectionId'));
  return {
    search: (params.get('search') ?? '').slice(0, SEARCH_LIMIT),
    levelId: id(params.get('levelId')),
    categoryId: id(params.get('categoryId')),
    sectionId,
    topicId: sectionId === null ? null : id(params.get('topicId')),
    difficulty: member(params.get('difficulty'), DIFFICULTIES),
    type: member(params.get('type'), MATERIAL_TYPES),
    page: Number.isInteger(page) && page > 0 ? page : 1,
    pageSize: PAGE_SIZE,
  };
}

const FILTER_KEYS = [
  'levelId',
  'categoryId',
  'sectionId',
  'topicId',
  'difficulty',
  'type',
] as const;

export function writeQuery(query: StudentMaterialQuery): URLSearchParams {
  const params = new URLSearchParams();
  if (query.search.trim() !== '') params.set('search', query.search);
  for (const key of FILTER_KEYS) {
    const value = query[key];
    if (value) params.set(key, value);
  }
  if (query.page !== 1) params.set('page', String(query.page));
  return params;
}

export function hasFilters(query: StudentMaterialQuery): boolean {
  return query.search.trim() !== '' || FILTER_KEYS.some((key) => query[key] !== null);
}

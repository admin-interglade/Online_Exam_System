import {
  type EmailTemplateListQuery,
  type TemplateSortField,
  type TemplateStatus,
} from '@/types/email';

/** The list keeps search, filters, sort and page in the URL (survives navigation and reloads). */

export const PAGE_SIZE_OPTIONS = [10, 20, 50, 100] as const;
const DEFAULT_PAGE_SIZE = 20;
const SORT_FIELDS: readonly TemplateSortField[] = [
  'templateName',
  'eventType',
  'createdAt',
  'updatedAt',
];
const STATUSES: readonly TemplateStatus[] = ['DRAFT', 'ACTIVE', 'INACTIVE'];
/** Event and language codes come from the backend catalog; only their shape is checked here. */
const CODE_PATTERN = /^[A-Za-z][A-Za-z0-9_-]{0,49}$/;

export const DEFAULT_QUERY: EmailTemplateListQuery = {
  q: '',
  eventType: null,
  language: null,
  status: null,
  page: 1,
  pageSize: DEFAULT_PAGE_SIZE,
  sort: { field: 'updatedAt', direction: 'desc' },
};

function positiveInt(value: string | null, fallback: number): number {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
}

const code = (value: string | null) => (value !== null && CODE_PATTERN.test(value) ? value : null);

/** Unknown or malformed parameters fall back to defaults instead of reaching the API. */
export function readQuery(params: URLSearchParams): EmailTemplateListQuery {
  const status = params.get('status');
  const pageSize = positiveInt(params.get('pageSize'), DEFAULT_PAGE_SIZE);
  const rawSort = params.get('sort') ?? '';
  const field = rawSort.replace(/^-/, '');
  return {
    q: (params.get('q') ?? '').slice(0, 100),
    eventType: code(params.get('eventType')),
    language: code(params.get('language')),
    status: STATUSES.includes(status as TemplateStatus) ? (status as TemplateStatus) : null,
    page: positiveInt(params.get('page'), 1),
    pageSize: (PAGE_SIZE_OPTIONS as readonly number[]).includes(pageSize)
      ? pageSize
      : DEFAULT_PAGE_SIZE,
    sort: SORT_FIELDS.includes(field as TemplateSortField)
      ? { field: field as TemplateSortField, direction: rawSort.startsWith('-') ? 'desc' : 'asc' }
      : DEFAULT_QUERY.sort,
  };
}

export function writeQuery(query: EmailTemplateListQuery): URLSearchParams {
  const params = new URLSearchParams();
  if (query.q.trim() !== '') params.set('q', query.q);
  if (query.eventType) params.set('eventType', query.eventType);
  if (query.language) params.set('language', query.language);
  if (query.status) params.set('status', query.status);
  if (query.sort.field !== 'updatedAt' || query.sort.direction !== 'desc') {
    params.set('sort', `${query.sort.direction === 'desc' ? '-' : ''}${query.sort.field}`);
  }
  if (query.pageSize !== DEFAULT_PAGE_SIZE) params.set('pageSize', String(query.pageSize));
  if (query.page !== 1) params.set('page', String(query.page));
  return params;
}

export function hasFilters(query: EmailTemplateListQuery): boolean {
  return (
    query.q.trim() !== '' ||
    query.eventType !== null ||
    query.language !== null ||
    query.status !== null
  );
}

export function toSortField(columnId: string): TemplateSortField {
  return SORT_FIELDS.includes(columnId as TemplateSortField)
    ? (columnId as TemplateSortField)
    : 'updatedAt';
}

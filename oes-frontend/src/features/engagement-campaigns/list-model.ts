import {
  CAMPAIGN_STATUSES,
  type CampaignListQuery,
  type CampaignStatus,
  TRIGGER_TYPES,
  type TriggerType,
} from '@/types/engagement';

/** The list keeps its search, filters and page in the URL, so "back" restores them. */

export const PAGE_SIZE_OPTIONS = [10, 20, 50] as const;
export const DEFAULT_PAGE_SIZE = 20;
export const SEARCH_LIMIT = 100;

export const DEFAULT_QUERY: CampaignListQuery = {
  q: '',
  status: null,
  triggerType: null,
  page: 1,
  pageSize: DEFAULT_PAGE_SIZE,
};

function positiveInt(value: string | null, fallback: number): number {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
}

function member<T extends string>(value: string | null, allowed: readonly T[]): T | null {
  return allowed.includes(value as T) ? (value as T) : null;
}

/** Unknown or malformed parameters fall back to defaults instead of reaching the API. */
export function readQuery(params: URLSearchParams): CampaignListQuery {
  const pageSize = positiveInt(params.get('pageSize'), DEFAULT_PAGE_SIZE);
  return {
    q: (params.get('q') ?? '').slice(0, SEARCH_LIMIT),
    status: member<CampaignStatus>(params.get('status'), CAMPAIGN_STATUSES),
    triggerType: member<TriggerType>(params.get('triggerType'), TRIGGER_TYPES),
    page: positiveInt(params.get('page'), 1),
    pageSize: (PAGE_SIZE_OPTIONS as readonly number[]).includes(pageSize)
      ? pageSize
      : DEFAULT_PAGE_SIZE,
  };
}

export function writeQuery(query: CampaignListQuery): URLSearchParams {
  const params = new URLSearchParams();
  if (query.q.trim() !== '') params.set('q', query.q);
  if (query.status) params.set('status', query.status);
  if (query.triggerType) params.set('triggerType', query.triggerType);
  if (query.pageSize !== DEFAULT_PAGE_SIZE) params.set('pageSize', String(query.pageSize));
  if (query.page !== 1) params.set('page', String(query.page));
  return params;
}

export const hasFilters = (query: CampaignListQuery): boolean =>
  query.q.trim() !== '' || query.status !== null || query.triggerType !== null;

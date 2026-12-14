import { useCallback, useMemo } from 'react';
import { useSearchParams } from 'react-router';

import { MY_EXAMS_TABS, type MyExamsQuery, type MyExamsTab } from '@/types/my-exams';

export const PAGE_SIZE = 10;

const LEVEL = /^[A-Z0-9_]{1,40}$/;
const CYCLE = /^\d{4}-\d{2}$/;

/** The page's state from the query string; anything unreadable falls back to the default. */
export function readQuery(params: URLSearchParams): MyExamsQuery {
  const tab = params.get('tab');
  const page = Number(params.get('page'));
  const level = params.get('level');
  const cycle = params.get('cycle');
  const q = params.get('q')?.trim().slice(0, 100);
  return {
    tab: MY_EXAMS_TABS.includes(tab as MyExamsTab) ? (tab as MyExamsTab) : 'upcoming',
    page: Number.isInteger(page) && page >= 1 ? page : 1,
    limit: PAGE_SIZE,
    level: level && LEVEL.test(level) ? level : null,
    examCycle: cycle && CYCLE.test(cycle) ? cycle : null,
    q: q ? q : null,
  };
}

function writeQuery(query: MyExamsQuery): URLSearchParams {
  const params = new URLSearchParams();
  if (query.tab !== 'upcoming') params.set('tab', query.tab);
  if (query.page > 1) params.set('page', String(query.page));
  if (query.level) params.set('level', query.level);
  if (query.examCycle) params.set('cycle', query.examCycle);
  if (query.q) params.set('q', query.q);
  return params;
}

/**
 * Tab, page and filters live in the URL (shareable, kept on reload and on Back). Changing the
 * tab or a filter goes back to page 1; paging keeps the tab and filters.
 */
export function useMyExamsQuery() {
  const [params, setParams] = useSearchParams();
  const query = useMemo(() => readQuery(params), [params]);

  const update = useCallback(
    (changes: Partial<MyExamsQuery>) => {
      const resetPage = !('page' in changes);
      setParams(writeQuery({ ...query, ...changes, ...(resetPage ? { page: 1 } : {}) }), {
        replace: true,
      });
    },
    [query, setParams],
  );

  return { query, update };
}

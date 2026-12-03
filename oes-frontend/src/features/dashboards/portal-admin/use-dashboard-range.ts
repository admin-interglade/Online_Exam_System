import { useCallback, useMemo } from 'react';
import { useSearchParams } from 'react-router';

import { type ReportingPeriod } from '@/types/admin-dashboard';

const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** Reads `?from&to` (valid ISO days, from ≤ to) or returns `null` for the default period. */
export function readRange(params: URLSearchParams): ReportingPeriod | null {
  const from = params.get('from');
  const to = params.get('to');
  if (!from || !to || !DAY.test(from) || !DAY.test(to) || to < from) return null;
  if (Number.isNaN(Date.parse(from)) || Number.isNaN(Date.parse(to))) return null;
  return { from, to };
}

/**
 * The dashboard's reporting period lives in the URL (`?from=…&to=…`), so a reload, the back
 * button or a shared link keeps it. The backend still validates it (and answers 400 if not).
 */
export function useDashboardRange() {
  const [params, setParams] = useSearchParams();
  const range = useMemo(() => readRange(params), [params]);

  const setRange = useCallback(
    (next: ReportingPeriod | null) => {
      setParams(
        (current) => {
          const updated = new URLSearchParams(current);
          if (next) {
            updated.set('from', next.from);
            updated.set('to', next.to);
          } else {
            updated.delete('from');
            updated.delete('to');
          }
          return updated;
        },
        { replace: true },
      );
    },
    [setParams],
  );

  return { range, setRange };
}

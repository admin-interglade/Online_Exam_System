import { useEffect, useMemo } from 'react';
import { useMatches } from 'react-router';

import { env } from '@/app/configuration/env';
import { getRouteHandle } from '@/app/routes/route-handle';
import { type BreadcrumbItem } from '@/components/common/Breadcrumbs';

/**
 * Derives breadcrumbs and the document title from the `handle` of matched routes, and keeps
 * document.title in sync. Used by layouts.
 */
export interface RouteMeta {
  breadcrumbs: BreadcrumbItem[];
  title: string | undefined;
  /** True when the deepest route that sets `fullBleed` asks for a full-width page. */
  fullBleed: boolean;
}

export function useRouteMeta(): RouteMeta {
  const matches = useMatches();

  const meta = useMemo(() => {
    const breadcrumbs: BreadcrumbItem[] = [];
    let title: string | undefined;
    let fullBleed = false;
    for (const match of matches) {
      const handle = getRouteHandle(match);
      if (handle?.breadcrumb) breadcrumbs.push({ label: handle.breadcrumb, to: match.pathname });
      if (handle?.title) title = handle.title;
      if (handle?.fullBleed !== undefined) fullBleed = handle.fullBleed;
    }
    return { breadcrumbs, title, fullBleed };
  }, [matches]);

  useEffect(() => {
    document.title = meta.title ? `${meta.title} · ${env.appName}` : env.appName;
  }, [meta.title]);

  return meta;
}

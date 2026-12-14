import { recordNavigation } from './breadcrumbs';

/** The slice of a data router needed to note navigations (so tests need no router). */
export interface BreadcrumbRouter {
  subscribe: (listener: (state: { location: { pathname: string } }) => void) => () => void;
}

/** One breadcrumb per route change (route templates only). Returns the unsubscribe function. */
export function watchRouterBreadcrumbs(router: BreadcrumbRouter): () => void {
  let last: string | null = null;
  return router.subscribe((state) => {
    const path = state.location.pathname;
    if (path === last) return;
    recordNavigation(last, path);
    last = path;
  });
}

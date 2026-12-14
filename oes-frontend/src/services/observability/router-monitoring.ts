import { type FrontendMonitoring } from './frontend-monitoring';

/** The slice of a React Router data router the monitor needs (so tests need no router). */
export interface WatchableRouter {
  subscribe: (
    listener: (state: { navigation: { state: string }; location: { pathname: string } }) => void,
  ) => () => void;
}

/**
 * Times route changes: from the moment the router leaves `idle` until it is idle again at the
 * new location. Only the route template is recorded (ids in the path become `:id`).
 */
export function watchRouter(router: WatchableRouter, monitor: FrontendMonitoring): () => void {
  let navigating = false;
  return router.subscribe((state) => {
    const busy = state.navigation.state !== 'idle';
    if (busy && !navigating) {
      navigating = true;
      monitor.navigationStarted();
    } else if (!busy && navigating) {
      navigating = false;
      monitor.navigationFinished(state.location.pathname);
    }
  });
}

import { recordBreadcrumb } from './breadcrumbs';
import { captureError, isChunkLoadError, toError } from './capture';

/**
 * Unhandled exceptions and unhandled promise rejections. Installed by us (not the SDK's own
 * integration) so the same filtering, de-duplication and context apply as for every other report.
 */
const CHUNK_RELOAD_KEY = 'oes.chunk-reload-at';
const CHUNK_RELOAD_COOLDOWN_MS = 60_000;

/**
 * A lazy chunk failed to load, usually because a new release replaced it: reload once (never in a
 * loop). Returns whether a reload was started.
 */
export function maybeReloadForChunkError(win: Window): boolean {
  try {
    const last = Number(win.sessionStorage.getItem(CHUNK_RELOAD_KEY) ?? '0');
    if (Date.now() - last < CHUNK_RELOAD_COOLDOWN_MS) return false;
    win.sessionStorage.setItem(CHUNK_RELOAD_KEY, String(Date.now()));
    win.location.reload();
    return true;
  } catch {
    return false;
  }
}

function handle(error: unknown, component: string, win: Window): void {
  const err = toError(error);
  if (isChunkLoadError(err)) {
    recordBreadcrumb('route.chunk_load_failed', 'warning');
    captureError(err, { component: 'route-chunk', level: 'warning', operation: 'route.load' });
    maybeReloadForChunkError(win);
    return;
  }
  captureError(error, { component, level: 'error' });
}

export function installGlobalHandlers(win: Window): () => void {
  const onError = (event: ErrorEvent) => {
    // A resource that failed to load (img/script) fires `error` without an Error: not ours to report.
    if (!event.error && !event.message) return;
    handle(event.error ?? new Error(event.message), 'global', win);
  };
  const onRejection = (event: PromiseRejectionEvent) => {
    handle(event.reason, 'global-promise', win);
  };
  win.addEventListener('error', onError);
  win.addEventListener('unhandledrejection', onRejection);
  return () => {
    win.removeEventListener('error', onError);
    win.removeEventListener('unhandledrejection', onRejection);
  };
}

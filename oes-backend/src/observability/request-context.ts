import { AsyncLocalStorage } from 'node:async_hooks';

import type { Principal } from '../common/security/principal.js';

/**
 * Per-request context available anywhere in the call chain (services, repositories,
 * integration clients, audit) without passing it through every function.
 */
export interface RequestContext {
  readonly correlationId: string;
  readonly ip: string;
  readonly userAgent: string | undefined;
  principal: Principal | null;
}

const storage = new AsyncLocalStorage<RequestContext>();

export function runWithRequestContext<T>(context: RequestContext, fn: () => T): T {
  return storage.run(context, fn);
}

export function getRequestContext(): RequestContext | undefined {
  return storage.getStore();
}

export function getCorrelationId(): string | undefined {
  return storage.getStore()?.correlationId;
}

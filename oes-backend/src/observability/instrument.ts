import { AppError } from '../common/errors/app-error.js';
import { noteErrorOperation, trackBreadcrumb } from '../error-tracking/error-tracker.js';

import { getMetrics } from './metrics.js';
import { reportProviderFailure } from './provider-instrumentation.js';
import { withSpan } from './tracing.js';

/**
 * Instruments the async methods of a service without touching their code
 * (docs/apm-tracing-metrics-api.md). Each listed method runs inside a span, is timed into a
 * histogram, and may count its outcome. The wrapper only reads arguments and results to label
 * counters with enums; it never records an id or any content, never changes the result, and a
 * failure inside the metric code is swallowed. Errors from the method pass through unchanged.
 */
export interface MethodSpec<A extends unknown[] = never[], R = unknown> {
  /** Span name, e.g. `exam.answer.save`. */
  readonly span: string;
  /** Histogram (milliseconds) fed with the method's duration, success or failure. */
  readonly duration?: string;
  /** Labels of the duration histogram (an enum such as the provider name). */
  readonly durationLabels?: Readonly<Record<string, string>>;
  readonly after?: (result: R, args: A) => void;
  readonly failed?: (error: unknown, args: A) => void;
}

export type ServiceSpecs<T> = {
  [K in keyof T]?: T[K] extends (...args: infer A) => Promise<infer R> ? MethodSpec<A, R> : never;
};

const guard = (fn: () => void) => {
  try {
    fn();
  } catch {
    // Telemetry never changes what the caller gets.
  }
};

export function errorCodeOf(error: unknown): string {
  return error instanceof AppError ? error.code : 'ERROR';
}

export function instrumentService<T extends object>(service: T, specs: ServiceSpecs<T>): T {
  const table = specs as Record<string, MethodSpec<unknown[]> | undefined>;
  return new Proxy(service, {
    get(target, property) {
      const value: unknown = Reflect.get(target, property, target);
      if (typeof value !== 'function') return value;
      const spec = typeof property === 'string' ? table[property] : undefined;
      const method = value as (...args: unknown[]) => unknown;
      if (!spec) return method.bind(target);
      return async (...args: unknown[]) => {
        const startedAt = performance.now();
        try {
          const result = await withSpan(spec.span, { operation: spec.span }, () =>
            method.apply(target, args),
          );
          guard(() => spec.after?.(result, args));
          // Safe breadcrumb for a later error report: the operation and how long it took.
          guard(() =>
            trackBreadcrumb('operation', `${spec.span} completed`, {
              durationMs: Math.round(performance.now() - startedAt),
            }),
          );
          return result;
        } catch (error: unknown) {
          guard(() => spec.failed?.(error, args));
          guard(() => {
            // The innermost operation names the error in the report, whatever catches it later.
            noteErrorOperation(error, spec.span);
            // A payment gateway or other provider failure is reported where it happens.
            if (error instanceof Error && error.name === 'ProviderError') {
              reportProviderFailure(
                (error as { provider?: string }).provider ?? 'provider',
                spec.span,
                error,
              );
            }
            trackBreadcrumb('operation', `${spec.span} failed`, {
              errorCode: errorCodeOf(error),
              durationMs: Math.round(performance.now() - startedAt),
            });
          });
          throw error;
        } finally {
          guard(() => {
            if (spec.duration)
              getMetrics().observe(
                spec.duration,
                performance.now() - startedAt,
                spec.durationLabels,
              );
          });
        }
      };
    },
  });
}

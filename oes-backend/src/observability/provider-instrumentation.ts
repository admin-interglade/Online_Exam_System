import { context, SpanKind, trace } from '@opentelemetry/api';

import { classifyComponent } from '../error-tracking/error-context.js';
import { captureError } from '../error-tracking/error-tracker.js';

import { M } from './metric-names.js';
import { getMetrics } from './metrics.js';
import { getTracer, markSpanFailed, tracingActive } from './tracing.js';

const isPromise = (value: unknown): value is Promise<unknown> =>
  typeof value === 'object' &&
  value !== null &&
  typeof (value as Promise<unknown>).then === 'function';

/** Expected answers of a provider (a missing object, a conflict) are not application errors. */
const EXPECTED_KINDS: ReadonlySet<string> = new Set(['not_found', 'conflict']);

/**
 * Outbound failures (payment gateway, email, SMS, storage...) go to the error tracker where they
 * happen, so a failure that the caller catches and only logs is still seen. The error is marked,
 * so the HTTP handler does not report it a second time when it bubbles up.
 */
export function reportProviderFailure(provider: string, method: string, error: unknown): void {
  const kind = (error as { kind?: unknown } | null)?.kind;
  if (typeof kind === 'string' && EXPECTED_KINDS.has(kind)) return;
  const { component } = classifyComponent(error);
  captureError(error, {
    level: 'error',
    component: component === 'app' ? 'integration' : component,
    provider,
    operation: `provider.${provider}.${method}`,
  });
}

/**
 * Wraps the methods of an integration port (email, SMS, WhatsApp, object storage, identity, face
 * services, CAPTCHA) so each call is a CLIENT span named `provider.<name>.<method>`, counted in
 * `integration_request_total{provider,outcome}` and timed in `integration_request_duration_ms`
 * (docs/apm-tracing-metrics-api.md, section 5: object storage, notification providers, external
 * services). The result, the arguments and the errors pass through untouched; only the provider
 * name (a fixed string) is a label. Properties that are not functions are returned as they are.
 */
export function instrumentProvider<T extends object>(provider: string, target: T): T {
  return new Proxy(target, {
    get(object, property) {
      const value: unknown = Reflect.get(object, property, object);
      if (typeof value !== 'function' || typeof property !== 'string') return value;
      const method = value as (...args: unknown[]) => unknown;
      return (...args: unknown[]) => {
        const startedAt = performance.now();
        const span = tracingActive()
          ? getTracer().startSpan(`provider.${provider}.${property}`, {
              kind: SpanKind.CLIENT,
              attributes: { provider, operation: `provider.${property}` },
            })
          : undefined;
        const finish = (error?: unknown) => {
          try {
            const metrics = getMetrics();
            metrics.increment(M.integrationRequest, {
              provider,
              outcome: error === undefined ? 'success' : 'error',
            });
            metrics.observe(M.integrationDuration, performance.now() - startedAt, { provider });
            if (span && error !== undefined) markSpanFailed(span, error);
            if (error !== undefined) reportProviderFailure(provider, property, error);
          } catch {
            // Telemetry never changes the call's outcome.
          } finally {
            span?.end();
          }
        };
        let result: unknown;
        try {
          result = span
            ? context.with(trace.setSpan(context.active(), span), () => method.apply(object, args))
            : method.apply(object, args);
        } catch (error: unknown) {
          finish(error);
          throw error;
        }
        if (isPromise(result)) {
          return result.then(
            (resolved) => {
              finish();
              return resolved;
            },
            (error: unknown) => {
              finish(error);
              throw error;
            },
          );
        }
        finish();
        return result;
      };
    },
  });
}

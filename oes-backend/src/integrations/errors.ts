/**
 * Normalized provider failure. Adapters translate every vendor-specific error into this type,
 * so business code never depends on a vendor's error format, and a provider swap does not
 * ripple through modules. The error handler maps it to a 502 UPSTREAM_ERROR for clients.
 */
export type ProviderErrorKind =
  | 'timeout'
  | 'network'
  | 'rate_limited'
  | 'unauthorized'
  | 'bad_request'
  | 'not_found'
  | 'conflict'
  | 'upstream'
  | 'invalid_response'
  | 'not_configured';

const RETRYABLE: ReadonlySet<ProviderErrorKind> = new Set([
  'timeout',
  'network',
  'rate_limited',
  'upstream',
]);

export class ProviderError extends Error {
  readonly provider: string;
  readonly kind: ProviderErrorKind;
  readonly status: number | undefined;
  readonly retryable: boolean;

  constructor(
    provider: string,
    kind: ProviderErrorKind,
    options: { message?: string; status?: number; cause?: unknown } = {},
  ) {
    super(options.message ?? `${provider} request failed (${kind})`, { cause: options.cause });
    this.name = 'ProviderError';
    this.provider = provider;
    this.kind = kind;
    this.status = options.status;
    this.retryable = RETRYABLE.has(kind);
  }
}

export function providerErrorKindFromStatus(status: number): ProviderErrorKind {
  if (status === 401 || status === 403) return 'unauthorized';
  if (status === 404) return 'not_found';
  if (status === 409) return 'conflict';
  if (status === 429) return 'rate_limited';
  if (status >= 500) return 'upstream';
  return 'bad_request';
}

export function isProviderError(error: unknown): error is ProviderError {
  return error instanceof ProviderError;
}

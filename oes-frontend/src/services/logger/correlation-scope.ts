/**
 * Correlation ids for business operations (backend docs/structured-logging-api.md).
 *
 * One business operation keeps ONE id across all its API calls and log lines: an exam attempt
 * from start to submit, one sign-in flow, one payment, one answer-sync batch. Browsers have no
 * async context, so an operation is an explicit named scope: `startOperation(name)` .. `endOperation`.
 * Calls made with no scope share one ambient id for a short burst (the requests of one user
 * action), then get a new one.
 */

const ID_ALPHABET = '0123456789abcdefghjkmnpqrstvwxyz';
const ID_LENGTH = 26;

/** The ids the backend accepts (`^[A-Za-z0-9._:-]{8,64}$`); anything else is replaced by it. */
export const CORRELATION_ID_PATTERN = /^[A-Za-z0-9._:-]{8,64}$/;

export const CORRELATION_HEADER = 'X-Correlation-ID';

/** Requests within this window of the first one without a scope count as one user action. */
const AMBIENT_WINDOW_MS = 500;
/** A scope nobody used for this long is forgotten (an abandoned sign-in or payment). */
const DEFAULT_IDLE_TTL_MS = 30 * 60_000;

export function newCorrelationId(): string {
  const bytes = new Uint8Array(ID_LENGTH);
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(bytes);
  } else {
    for (let index = 0; index < ID_LENGTH; index += 1)
      bytes[index] = Math.floor(Math.random() * 256);
  }
  let id = 'cor_';
  for (const byte of bytes) id += ID_ALPHABET[byte % ID_ALPHABET.length] ?? '0';
  return id;
}

export function isValidCorrelationId(value: unknown): value is string {
  return typeof value === 'string' && CORRELATION_ID_PATTERN.test(value);
}

interface Scope {
  id: string;
  lastUsedAt: number;
  idleTtlMs: number;
}

export class CorrelationScopes {
  private readonly scopes = new Map<string, Scope>();
  private ambient: { id: string; startedAt: number } | null = null;
  /** The most recently started or used scope: the one requests without an explicit name join. */
  private currentName: string | null = null;
  private last: string | null = null;

  constructor(private readonly now: () => number = () => Date.now()) {}

  private prune(): void {
    const at = this.now();
    for (const [name, scope] of this.scopes) {
      if (at - scope.lastUsedAt > scope.idleTtlMs) {
        this.scopes.delete(name);
        if (this.currentName === name) this.currentName = null;
      }
    }
  }

  /** Starts a scope, or joins it when it is already active. Returns its correlation id. */
  start(name: string, options: { id?: string; idleTtlMs?: number } = {}): string {
    this.prune();
    const existing = this.scopes.get(name);
    if (existing) {
      existing.lastUsedAt = this.now();
      this.currentName = name;
      return existing.id;
    }
    const id = options.id && isValidCorrelationId(options.id) ? options.id : newCorrelationId();
    this.scopes.set(name, {
      id,
      lastUsedAt: this.now(),
      idleTtlMs: options.idleTtlMs ?? DEFAULT_IDLE_TTL_MS,
    });
    this.currentName = name;
    return id;
  }

  /** Makes `alias` another name for the same operation (an attempt id known only after start). */
  alias(name: string, alias: string): void {
    const scope = this.scopes.get(name);
    if (!scope) return;
    this.scopes.set(alias, scope);
  }

  /** The id of an active scope, refreshing its idle clock; null when none. */
  get(name: string): string | null {
    this.prune();
    const scope = this.scopes.get(name);
    if (!scope) return null;
    scope.lastUsedAt = this.now();
    this.currentName = name;
    return scope.id;
  }

  end(name: string): void {
    this.scopes.delete(name);
    if (this.currentName === name) this.currentName = null;
  }

  /**
   * The id for a request or log line right now: the named scope when given and active, else
   * the current scope, else the ambient id of this user action.
   */
  resolve(name?: string): string {
    this.prune();
    if (name) {
      const named = this.get(name);
      if (named) return named;
    }
    if (this.currentName) {
      const current = this.scopes.get(this.currentName);
      if (current) {
        current.lastUsedAt = this.now();
        return current.id;
      }
    }
    const at = this.now();
    if (!this.ambient || at - this.ambient.startedAt > AMBIENT_WINDOW_MS) {
      this.ambient = { id: newCorrelationId(), startedAt: at };
    }
    return this.ambient.id;
  }

  /**
   * The server answered with a (different) correlation id for ours, because it replaced an
   * invalid one: keep the server's from now on so the whole operation stays searchable.
   */
  adopt(sent: string, received: string): void {
    if (sent === received || !isValidCorrelationId(received)) return;
    for (const scope of this.scopes.values()) if (scope.id === sent) scope.id = received;
    if (this.ambient?.id === sent) this.ambient.id = received;
    this.last = received;
  }

  /** The last id the server confirmed (kept for the current operation's error messages). */
  remember(id: string): void {
    this.last = id;
  }

  lastKnown(): string | null {
    return this.last;
  }

  reset(): void {
    this.scopes.clear();
    this.ambient = null;
    this.currentName = null;
    this.last = null;
  }
}

/** The app-wide scopes. */
export const correlation = new CorrelationScopes();

export function startOperation(
  name: string,
  options?: { id?: string; idleTtlMs?: number },
): string {
  return correlation.start(name, options);
}

export function endOperation(name: string): void {
  correlation.end(name);
}

export function currentCorrelationId(name?: string): string {
  return correlation.resolve(name);
}

/** Runs `run` inside the named operation; every call it makes shares one id. */
export async function withCorrelation<T>(
  name: string,
  run: (id: string) => Promise<T>,
): Promise<T> {
  const wasActive = correlation.get(name) !== null;
  const id = correlation.start(name);
  try {
    return await run(id);
  } finally {
    if (!wasActive) correlation.end(name);
  }
}

import type { Logger } from 'pino';
import { z } from 'zod';

import { ProviderError } from '../errors.js';
import { createHttpClient, type HttpClient } from '../http/http-client.js';

/**
 * CAPTCHA verification port (OES-32). The browser widget returns a one-time token; only the
 * server-side check against the provider counts. Tokens are never stored or logged.
 */
export const CAPTCHA_PROVIDERS = ['mock', 'turnstile', 'hcaptcha', 'recaptcha'] as const;
export type CaptchaProviderName = (typeof CAPTCHA_PROVIDERS)[number];

export interface CaptchaCheck {
  readonly token: string;
  /** Caller IP, forwarded to the provider as an extra signal. */
  readonly remoteIp?: string | null;
}

export interface CaptchaVerifier {
  /** `true` only when the provider confirms the token. Throws ProviderError when unreachable. */
  verify(check: CaptchaCheck): Promise<boolean>;
}

/**
 * Local and test double. Accepts exactly `MOCK_CAPTCHA_PASS_TOKEN`, so tests can exercise both
 * outcomes. Never used in staging or production (config refuses it).
 */
export const MOCK_CAPTCHA_PASS_TOKEN = 'mock-captcha-pass';

export class MockCaptchaVerifier implements CaptchaVerifier {
  verify(check: CaptchaCheck): Promise<boolean> {
    return Promise.resolve(check.token === MOCK_CAPTCHA_PASS_TOKEN);
  }
}

const SITEVERIFY: Readonly<Record<Exclude<CaptchaProviderName, 'mock'>, string>> = {
  turnstile: 'https://challenges.cloudflare.com/turnstile/v0/siteverify',
  hcaptcha: 'https://api.hcaptcha.com/siteverify',
  recaptcha: 'https://www.google.com/recaptcha/api/siteverify',
};

const siteverifyResponse = z.object({ success: z.boolean() });

/** Turnstile, hCaptcha and reCAPTCHA v2 share the same siteverify contract. */
export class SiteverifyCaptchaVerifier implements CaptchaVerifier {
  private readonly http: HttpClient;
  private readonly path: string;

  constructor(
    private readonly options: {
      readonly provider: Exclude<CaptchaProviderName, 'mock'>;
      readonly secretKey: string;
      readonly timeoutMs: number;
      readonly logger: Logger;
      /** Test seam. */
      readonly fetchImpl?: typeof fetch;
    },
  ) {
    const url = new URL(SITEVERIFY[options.provider]);
    this.path = url.pathname;
    this.http = createHttpClient({
      provider: `captcha-${options.provider}`,
      baseUrl: url.origin,
      timeoutMs: options.timeoutMs,
      // Siteverify tokens are single-use: never retry a request that may have consumed one.
      maxRetries: 0,
      logger: options.logger,
      ...(options.fetchImpl ? { fetchImpl: options.fetchImpl } : {}),
    });
  }

  async verify(check: CaptchaCheck): Promise<boolean> {
    const response = await this.http.request({
      method: 'POST',
      path: this.path,
      form: {
        secret: this.options.secretKey,
        response: check.token,
        ...(check.remoteIp ? { remoteip: check.remoteIp } : {}),
      },
      schema: siteverifyResponse,
    });
    return response.data.success;
  }
}

export function createCaptchaVerifier(options: {
  readonly provider: CaptchaProviderName;
  readonly secretKey: string | null;
  readonly timeoutMs: number;
  readonly logger: Logger;
}): CaptchaVerifier {
  if (options.provider === 'mock') return new MockCaptchaVerifier();
  if (!options.secretKey) {
    throw new ProviderError(`captcha-${options.provider}`, 'not_configured');
  }
  return new SiteverifyCaptchaVerifier({
    ...options,
    provider: options.provider,
    secretKey: options.secretKey,
  });
}

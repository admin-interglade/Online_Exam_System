import type { Logger } from 'pino';
import { z } from 'zod';

import { ProviderError } from '../errors.js';
import { createHttpClient, type HttpClient } from '../http/http-client.js';

/**
 * MSG91 OTP widget: the browser widget sends and checks the SMS code with MSG91 and hands the
 * page a JWT access token. Only this server-side check counts. The token and the AuthKey are
 * never stored or logged.
 */
export interface MobileWidgetVerification {
  /** Digits only, as MSG91 reports the verified number (e.g. `919876543210`). */
  readonly mobileDigits: string;
}

export interface MobileWidgetVerifier {
  /**
   * Resolves only when MSG91 confirms the token AND names the verified mobile number. Rejects
   * a refused token with ProviderError kind `unauthorized`, an unexpected answer with
   * `invalid_response`, and an unreachable MSG91 with a retryable kind.
   */
  verifyAccessToken(accessToken: string): Promise<MobileWidgetVerification>;
}

const BASE_URL = 'https://control.msg91.com';
const PATH = '/api/v5/widget/verifyAccessToken';

/**
 * MSG91 answers HTTP 200 for failures too, so `type` decides. The public docs do not show the
 * success body; it is expected to carry the verified number in `message`. Anything else fails
 * closed: a token is never accepted without a number to compare with the account.
 */
const responseSchema = z.looseObject({
  type: z.string().optional(),
  message: z.unknown().optional(),
  code: z.union([z.string(), z.number()]).optional(),
});

const MOBILE_DIGITS = /^\d{10,15}$/;

export class Msg91WidgetVerifier implements MobileWidgetVerifier {
  private readonly http: HttpClient;

  constructor(
    private readonly options: {
      readonly authKey: string;
      readonly timeoutMs: number;
      readonly logger: Logger;
      /** Test seam. */
      readonly fetchImpl?: typeof fetch;
    },
  ) {
    this.http = createHttpClient({
      provider: 'msg91',
      baseUrl: BASE_URL,
      timeoutMs: options.timeoutMs,
      // An access token may be single-use: never retry a request that may have consumed it.
      maxRetries: 0,
      logger: options.logger,
      ...(options.fetchImpl ? { fetchImpl: options.fetchImpl } : {}),
    });
  }

  async verifyAccessToken(accessToken: string): Promise<MobileWidgetVerification> {
    const { data } = await this.http.request({
      method: 'POST',
      path: PATH,
      body: { authkey: this.options.authKey, 'access-token': accessToken },
      schema: responseSchema,
    });

    if (data.type !== 'success') {
      // MSG91's reason text, never the token.
      this.options.logger.warn(
        { provider: 'msg91', type: data.type, code: data.code, reason: describe(data.message) },
        'msg91 rejected the widget access token',
      );
      throw new ProviderError('msg91', 'unauthorized', {
        message: 'msg91 rejected the access token',
      });
    }

    const digits = typeof data.message === 'string' ? data.message.replace(/\D/g, '') : '';
    if (!MOBILE_DIGITS.test(digits)) {
      // Field names only: the values may hold the number.
      this.options.logger.error(
        { provider: 'msg91', fields: Object.keys(data) },
        'msg91 success response has no verified mobile number; refusing the token',
      );
      throw new ProviderError('msg91', 'invalid_response', {
        message: 'msg91 did not return the verified mobile number',
      });
    }
    return { mobileDigits: digits };
  }
}

function describe(message: unknown): string | undefined {
  return typeof message === 'string' ? message.slice(0, 200) : undefined;
}

/**
 * True when the number MSG91 verified is the account's number. Compares digits; a 10-digit
 * national number on one side matches the same number with a country code on the other.
 */
export function sameMobile(verifiedDigits: string, accountMobile: string): boolean {
  const account = accountMobile.replace(/\D/g, '');
  if (!account || !verifiedDigits) return false;
  if (account === verifiedDigits) return true;
  const [shorter, longer] =
    account.length <= verifiedDigits.length ? [account, verifiedDigits] : [verifiedDigits, account];
  return shorter.length === 10 && longer.endsWith(shorter);
}

/**
 * Best-effort device class of a request, for the per-exam mobile policy
 * (docs/exam-device-access-api.md). Only PHONE is ever restricted; tablets and computers are
 * equivalent for the policy.
 *
 * It reads what the browser volunteers (`Sec-CH-UA-Mobile`, `User-Agent`), so a determined user
 * can spoof it: it stops honest phone use and accidents, it is not an anti-cheating control.
 */
export type DeviceClass = 'PHONE' | 'TABLET' | 'DESKTOP';

export interface DeviceHints {
  readonly userAgent?: string | null | undefined;
  /** The `Sec-CH-UA-Mobile` header: `?1` on a phone, `?0` otherwise (Chromium only). */
  readonly clientHintMobile?: string | null | undefined;
}

// iPadOS 13+ Safari reports a Macintosh user agent; it cannot be told from a Mac here, and a Mac
// is allowed anyway, so that is the safe direction.
const TABLET = /\b(ipad|tablet|kindle|silk|playbook)\b|android(?!.*\bmobile\b)/i;
const PHONE =
  /\b(iphone|ipod|windows phone|blackberry|bb10|opera mini|iemobile)\b|android.*\bmobile\b|\bmobile\b.*\bsafari\b/i;

export function deviceClassOf(hints: DeviceHints): DeviceClass {
  const userAgent = hints.userAgent ?? '';
  if (TABLET.test(userAgent)) return 'TABLET';
  if (PHONE.test(userAgent)) return 'PHONE';
  // `?1` alone (no recognisable user agent) means a phone-class device; a tablet that sends `?1`
  // is already caught by the user-agent test above.
  if (hints.clientHintMobile?.trim() === '?1') return 'PHONE';
  return 'DESKTOP';
}

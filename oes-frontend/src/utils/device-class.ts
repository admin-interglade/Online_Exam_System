/**
 * Best-effort "is this a phone" check, used only to explain a phone-blocked exam
 * (docs/browser-support.md, backend docs/exam-device-access-api.md). The server makes the real
 * decision when the exam is started; this just avoids offering a button that will be refused.
 * Tablets are never phones, so the result does not change when a tablet rotates.
 */
const TABLET = /\b(ipad|tablet|kindle|silk|playbook)\b|android(?!.*\bmobile\b)/i;
const PHONE =
  /\b(iphone|ipod|windows phone|blackberry|bb10|opera mini|iemobile)\b|android.*\bmobile\b/i;

interface NavigatorLike {
  readonly userAgent?: string;
  readonly userAgentData?: { readonly mobile?: boolean };
}

export function isPhoneDevice(nav: NavigatorLike = globalThis.navigator): boolean {
  const userAgent = nav.userAgent ?? '';
  if (TABLET.test(userAgent)) return false;
  if (PHONE.test(userAgent)) return true;
  return nav.userAgentData?.mobile === true;
}

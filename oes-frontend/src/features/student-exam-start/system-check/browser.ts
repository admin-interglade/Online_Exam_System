import { type SupportedBrowser } from '@/types/exam-eligibility';

import { type CheckOutcome } from './types';

export interface BrowserInfo {
  /** Normalised name (Chrome, Edge, Firefox, Safari, Opera), or null when not recognised. */
  readonly name: string | null;
  /** The major version, or null when not recognised. */
  readonly version: number | null;
}

export interface NavigatorLike {
  readonly userAgent: string;
  readonly userAgentData?: { readonly brands?: readonly { brand: string; version: string }[] };
}

const major = (value: string | undefined): number | null => {
  if (value === undefined) return null;
  const parsed = Number.parseInt(value, 10);
  return Number.isNaN(parsed) ? null : parsed;
};

/**
 * Reads the browser from a user agent string. The order matters: Edge, Opera, Firefox and
 * Chrome on iOS all contain "Chrome" or "Safari" too. Only for guidance: never for security.
 */
export function parseUserAgent(userAgent: string): BrowserInfo {
  const rules: readonly [string, RegExp][] = [
    ['Edge', /\bEdg(?:e|A|iOS)?\/(\d+)/],
    ['Opera', /\b(?:OPR|Opera)\/(\d+)/],
    ['Firefox', /\b(?:Firefox|FxiOS)\/(\d+)/],
    ['Chrome', /\b(?:Chrome|CriOS)\/(\d+)/],
    ['Safari', /\bVersion\/(\d+)[\d.]*\s.*\bSafari\//],
  ];
  for (const [name, pattern] of rules) {
    const found = pattern.exec(userAgent);
    if (found) return { name, version: major(found[1]) };
  }
  return { name: null, version: null };
}

const BRAND_NAMES: Readonly<Record<string, string>> = {
  'Microsoft Edge': 'Edge',
  Opera: 'Opera',
  'Google Chrome': 'Chrome',
};

/** The browser from `userAgentData` brands when present, else from the user agent string. */
export function readBrowser(navigatorLike: NavigatorLike): BrowserInfo {
  const brands = navigatorLike.userAgentData?.brands ?? [];
  for (const brand of Object.keys(BRAND_NAMES)) {
    const found = brands.find((item) => item.brand === brand);
    const name = BRAND_NAMES[brand];
    if (found && name) return { name, version: major(found.version) };
  }
  return parseUserAgent(navigatorLike.userAgent);
}

const describeSupported = (supported: readonly SupportedBrowser[]): string =>
  supported.map((browser) => `${browser.name} ${String(browser.minVersion)} or newer`).join(', ');

/** Compares the browser with what the exam supports. The requirements come from the server. */
export function evaluateBrowser(
  info: BrowserInfo,
  supported: readonly SupportedBrowser[],
): CheckOutcome {
  const list = describeSupported(supported);
  const useSupported = list === '' ? null : `Use a supported browser: ${list}.`;
  if (info.name === null || info.version === null) {
    return {
      status: 'WARNING',
      message: 'We could not identify your browser.',
      action: useSupported ?? 'Use an up-to-date desktop browser.',
    };
  }
  const details = { browser: info.name, version: String(info.version) };
  const entry = supported.find((item) => item.name.toLowerCase() === info.name?.toLowerCase());
  if (!entry) {
    return {
      status: 'FAILED',
      message: `${info.name} ${String(info.version)} is not supported for this exam.`,
      action: useSupported,
      details,
    };
  }
  if (info.version < entry.minVersion) {
    return {
      status: 'FAILED',
      message: `${info.name} ${String(info.version)} is too old.`,
      action: `Update ${info.name} to version ${String(entry.minVersion)} or newer.`,
      details,
    };
  }
  return {
    status: 'PASSED',
    message: `${info.name} ${String(info.version)} is supported.`,
    action: null,
    details,
  };
}

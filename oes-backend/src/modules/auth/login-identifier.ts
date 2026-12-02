import type { LoginIdentifierType } from './auth.tables.js';
import { normalizeMobile } from './registration.rules.js';

export interface LoginIdentifier {
  readonly type: LoginIdentifierType;
  /** Normalized exactly like the stored value, so lookups are exact matches. */
  readonly value: string;
}

const MOBILE_INPUT = /^\+?[\d\s().-]+$/;
/** Usernames start with a letter, so they never look like a mobile number. */
export const USERNAME_PATTERN = /^[a-z][a-z0-9._-]{2,49}$/;

/**
 * Works out what kind of identifier was typed and normalizes it: email → lower case;
 * mobile → separators removed (as stored at registration); username → lower case.
 * The password is never touched. Returns null for text that cannot be any identifier; the
 * caller still answers with the same generic error, so nothing is revealed.
 */
export function parseLoginIdentifier(raw: string): LoginIdentifier | null {
  const text = raw.trim();
  if (text.includes('@')) return { type: 'email', value: text.toLowerCase() };
  if (MOBILE_INPUT.test(text)) {
    const value = normalizeMobile(text);
    const digits = value.replace('+', '').length;
    return digits >= 7 && digits <= 15 ? { type: 'mobile', value } : null;
  }
  const username = text.toLowerCase();
  return USERNAME_PATTERN.test(username) ? { type: 'username', value: username } : null;
}

/** The identifier type for audit, even when the text is not a valid identifier. */
export function identifierTypeOf(raw: string): LoginIdentifierType {
  const text = raw.trim();
  if (text.includes('@')) return 'email';
  return MOBILE_INPUT.test(text) ? 'mobile' : 'username';
}

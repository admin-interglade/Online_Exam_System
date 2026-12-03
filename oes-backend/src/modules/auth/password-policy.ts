import { PASSWORD_POLICY } from '../../common/security/password.js';

/**
 * The configured password policy, enforced on the server for registration-style checks, reset
 * (R4) and change (R5). It follows the project standard (NIST SP 800-63B / OWASP ASVS, see
 * `common/security/password.ts`): length is what matters, every printable character and space
 * is allowed, passwords are never trimmed, and there are no composition rules. On top of
 * length it rejects passwords that are easy to guess for this account:
 *
 * - one character repeated (`aaaaaaaaaaaa`);
 * - a well-known weak password (short local list; a breached-password service is a later
 *   integration, see docs/decisions-and-open-questions.md);
 * - the account's own email address, its local part, mobile number or username.
 *
 * The frontend repeats these checks for usability only.
 */

export type PasswordIssue =
  'TOO_SHORT' | 'TOO_LONG' | 'REPEATED_CHARACTER' | 'COMMON_PASSWORD' | 'CONTAINS_ACCOUNT_DETAIL';

export const PASSWORD_ISSUE_MESSAGES: Readonly<Record<PasswordIssue, string>> = {
  TOO_SHORT: `Use at least ${String(PASSWORD_POLICY.minLength)} characters.`,
  TOO_LONG: `Use at most ${String(PASSWORD_POLICY.maxLength)} characters.`,
  REPEATED_CHARACTER: 'Do not repeat a single character.',
  COMMON_PASSWORD: 'This password is too common. Choose something harder to guess.',
  CONTAINS_ACCOUNT_DETAIL: 'Do not use your email address, mobile number or username.',
};

/** Lower-case, 12+ characters (anything shorter already fails on length). */
const COMMON_PASSWORDS: ReadonlySet<string> = new Set([
  '123456789012',
  '1234567890123',
  'qwertyuiopas',
  'qwerty123456',
  'password1234',
  'password12345',
  'password@123',
  'passwordpassword',
  'iloveyou1234',
  'welcome12345',
  'administrator',
  'letmein12345',
  'changeme1234',
  'abcdefghijkl',
  'abc123456789',
  '111111111111',
  'aaaaaaaaaaaa',
  'onlineexamsystem',
  'online@exam123',
]);

export interface PasswordAccountContext {
  readonly email?: string | null;
  readonly mobile?: string | null;
  readonly username?: string | null;
}

/** Every rule the password breaks, in a stable order. Empty when it is acceptable. */
export function checkPassword(
  password: string,
  account: PasswordAccountContext = {},
): PasswordIssue[] {
  const issues: PasswordIssue[] = [];
  // Counted like the request schemas and the hasher (UTF-16 units); never trimmed.
  if (password.length < PASSWORD_POLICY.minLength) issues.push('TOO_SHORT');
  if (password.length > PASSWORD_POLICY.maxLength) issues.push('TOO_LONG');
  if (password.length > 0 && password.split(password.charAt(0)).join('') === '') {
    issues.push('REPEATED_CHARACTER');
  }

  const lower = password.toLowerCase();
  if (COMMON_PASSWORDS.has(lower)) issues.push('COMMON_PASSWORD');

  const compact = lower.replace(/[\s.\-_()+]/g, '');
  const details = [
    account.email?.toLowerCase(),
    account.email?.split('@')[0]?.toLowerCase(),
    account.mobile?.replace(/\D/g, ''),
    // The number as usually typed, without a country code.
    account.mobile?.replace(/\D/g, '').slice(-10),
    account.username?.toLowerCase(),
  ].filter((value): value is string => value !== undefined && value.length >= 4);
  if (details.some((detail) => lower.includes(detail) || compact.includes(detail))) {
    issues.push('CONTAINS_ACCOUNT_DETAIL');
  }
  return issues;
}

/** The policy as published to clients (no secrets; identical for every account). */
export function publicPasswordPolicy() {
  return {
    minLength: PASSWORD_POLICY.minLength,
    maxLength: PASSWORD_POLICY.maxLength,
    rules: Object.values(PASSWORD_ISSUE_MESSAGES),
  };
}

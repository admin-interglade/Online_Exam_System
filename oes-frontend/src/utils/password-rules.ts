/**
 * Client-side password checks shared by password forms. They mirror the backend policy for
 * quick feedback only (length, not one repeated character); the backend also rejects common
 * passwords, the current password and the account's own details, and always has the final say.
 */

export interface PasswordRequirement {
  id: string;
  label: string;
  met: boolean;
}

export function isOneRepeatedCharacter(password: string): boolean {
  return password.length > 0 && password.split(password.charAt(0)).join('') === '';
}

export function passwordRequirements(
  password: string,
  policy: { minLength: number; maxLength: number },
): PasswordRequirement[] {
  return [
    {
      id: 'length',
      label: `${String(policy.minLength)} to ${String(policy.maxLength)} characters (spaces count, a short phrase is easy to remember)`,
      met: password.length >= policy.minLength && password.length <= policy.maxLength,
    },
    {
      id: 'repeat',
      label: 'Not one character repeated',
      met: password.length > 0 && !isOneRepeatedCharacter(password),
    },
  ];
}

/** Checked by the server only; shown as guidance under the checklist. */
export const SERVER_ONLY_PASSWORD_RULES =
  "Don't reuse your current password, and avoid common passwords and your own email address, mobile number or username.";

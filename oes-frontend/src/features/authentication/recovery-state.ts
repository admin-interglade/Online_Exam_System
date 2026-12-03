import { type RecoveryPolicy } from '@/types/password-recovery';

/**
 * Router location state handed from the Forgot Password page to the SMS code page. It holds
 * only what the user typed and the public policy; never a code, token or password. It lives in
 * the router's in-memory history entry, not in localStorage or sessionStorage.
 */
export interface CodeResetState {
  identifier: string;
  policy: RecoveryPolicy;
  /** Date.now() when the request was accepted, for the resend cooldown. */
  sentAt: number;
}

export function isCodeResetState(value: unknown): value is CodeResetState {
  if (typeof value !== 'object' || value === null) return false;
  const state = value as Partial<CodeResetState>;
  return (
    typeof state.identifier === 'string' &&
    state.identifier !== '' &&
    typeof state.sentAt === 'number' &&
    typeof state.policy === 'object'
  );
}

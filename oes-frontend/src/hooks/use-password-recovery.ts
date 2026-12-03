import { useMutation } from '@tanstack/react-query';

import { passwordRecoveryService } from '@/services/auth/password-recovery-service';
import {
  type ChangePasswordRequest,
  type ForgotPasswordRequest,
  type ResetPasswordRequest,
} from '@/types/password-recovery';

/**
 * Password recovery mutations (R3, R4, R5). Never retried automatically: each attempt counts
 * toward server-side limits, and errors are shown inline by the forms (no global toast).
 */
export function useRequestPasswordReset() {
  return useMutation({
    mutationFn: (request: ForgotPasswordRequest) => passwordRecoveryService.requestReset(request),
    retry: false,
    meta: { suppressErrorNotification: true },
  });
}

export function useResetPassword() {
  return useMutation({
    mutationFn: (request: ResetPasswordRequest) => passwordRecoveryService.resetPassword(request),
    retry: false,
    meta: { suppressErrorNotification: true },
  });
}

export function useChangePassword() {
  return useMutation({
    mutationFn: (request: ChangePasswordRequest) => passwordRecoveryService.changePassword(request),
    retry: false,
    meta: { suppressErrorNotification: true },
  });
}

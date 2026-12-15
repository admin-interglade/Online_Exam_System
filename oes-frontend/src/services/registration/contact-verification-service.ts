import { http } from '@/services/api/api-client';
import { REGISTRATION_ENDPOINTS } from '@/services/endpoints';
import {
  type ContactType,
  type VerificationChannel,
  type VerificationStatus,
  type VerifyOtpResult,
} from '@/types/contact-verification';

import {
  parseChannel,
  parseMobileWidgetTarget,
  parseVerificationStatus,
  parseVerifyResult,
} from './contact-verification-parsers';

export const CONTACT_VERIFICATION_QUERY_KEYS = {
  status: () => ['registration', 'verification-status'] as const,
};

/**
 * Contact verification during registration (OES-34). Requests carry the HttpOnly
 * registration-flow cookie, which the frontend never reads. A 401 here means "no registration in
 * progress in this browser", not an expired login, so `skipAuthHandling` is set.
 */
export const contactVerificationService = {
  async fetchStatus(signal?: AbortSignal): Promise<VerificationStatus> {
    const payload = await http.get<unknown>(REGISTRATION_ENDPOINTS.verificationStatus, {
      signal,
      skipAuthHandling: true,
    });
    return parseVerificationStatus(payload);
  },

  async sendOtp(type: ContactType): Promise<VerificationChannel> {
    const payload = await http.post<unknown>(
      REGISTRATION_ENDPOINTS.sendOtp,
      { type },
      { skipAuthHandling: true },
    );
    return parseChannel(payload);
  },

  async resendOtp(verificationId: string): Promise<VerificationChannel> {
    const payload = await http.post<unknown>(
      REGISTRATION_ENDPOINTS.resendOtp,
      { verificationId },
      { skipAuthHandling: true },
    );
    return parseChannel(payload);
  },

  async verifyOtp(verificationId: string, otp: string): Promise<VerifyOtpResult> {
    const payload = await http.post<unknown>(
      REGISTRATION_ENDPOINTS.verifyOtp,
      { verificationId, otp },
      { skipAuthHandling: true },
    );
    return parseVerifyResult(payload);
  },

  /** The student's registered mobile (digits with country code) for the MSG91 widget. */
  async fetchMobileWidgetTarget(signal?: AbortSignal): Promise<string> {
    const payload = await http.get<unknown>(REGISTRATION_ENDPOINTS.mobileWidgetTarget, {
      signal,
      skipAuthHandling: true,
    });
    return parseMobileWidgetTarget(payload);
  },

  /** The server checks the token with MSG91 and that the verified number is the student's. */
  async verifyMobileWidget(accessToken: string): Promise<VerifyOtpResult> {
    const payload = await http.post<unknown>(
      REGISTRATION_ENDPOINTS.verifyMobileWidget,
      { accessToken },
      { skipAuthHandling: true },
    );
    return parseVerifyResult(payload);
  },
};

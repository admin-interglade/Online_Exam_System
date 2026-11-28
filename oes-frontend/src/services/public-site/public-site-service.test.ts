import { afterEach, describe, expect, it, vi } from 'vitest';

import { apiClient } from '@/services/api/api-client';

import { publicSiteService } from './public-site-service';

describe('publicSiteService', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('makes no request and reports nothing published while endpoints are unconfirmed', async () => {
    const request = vi.spyOn(apiClient, 'request');
    await expect(publicSiteService.fetchRegistrationFee()).resolves.toBeNull();
    await expect(publicSiteService.fetchCategories()).resolves.toBeNull();
    expect(request).not.toHaveBeenCalled();
  });

  it('posts an enquiry in the OES-32 shape and returns the saved reference', async () => {
    const request = vi.spyOn(apiClient, 'request').mockResolvedValue({
      data: { success: true, data: { reference_no: 'ENQ-20261029-0001', id: 7 } },
    });

    await expect(
      publicSiteService.submitEnquiry({
        name: 'Asha Rao',
        email: 'asha@example.com',
        phone: '+919876543210',
        school: null,
        enquiryType: 'STUDENT',
        message: 'Hello',
        captchaToken: 'token-1',
      }),
    ).resolves.toEqual({ referenceNo: 'ENQ-20261029-0001' });

    expect(request).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        method: 'POST',
        url: '/contact-requests',
        data: {
          name: 'Asha Rao',
          email: 'asha@example.com',
          phone: '+919876543210',
          enquiry_type: 'STUDENT',
          message: 'Hello',
          captcha_token: 'token-1',
        },
      }),
    );
  });

  it('treats a response without an explicit success flag as not saved', async () => {
    vi.spyOn(apiClient, 'request').mockResolvedValue({ data: { success: false } });

    await expect(
      publicSiteService.submitEnquiry({
        name: 'Asha Rao',
        email: 'asha@example.com',
        phone: '+919876543210',
        school: 'ABC School',
        enquiryType: 'SCHOOL',
        message: 'Hello',
        captchaToken: 'token-1',
      }),
    ).rejects.toMatchObject({ kind: 'unknown' });
  });
});

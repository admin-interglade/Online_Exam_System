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
});

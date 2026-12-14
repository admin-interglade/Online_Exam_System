import { describe, expect, it } from 'vitest';

import { ApiError } from '@/services/api/api-error';

import { identityVerification } from '../test-support';
import { asksForEvidence, scoreText, statusView, submissionFailure } from './identity-model';

describe('identity model', () => {
  it('labels every status in words, and lets a reviewer decision win', () => {
    expect(statusView(identityVerification({ status: 'MISMATCH' })).label).toBe(
      'Mismatch — review required',
    );
    expect(
      statusView(identityVerification({ status: 'MISMATCH', reviewStatus: 'CLEARED' })).label,
    ).toBe('Verified by a reviewer');
    expect(
      statusView(identityVerification({ status: 'VERIFIED', reviewStatus: 'REJECTED' })).tone,
    ).toBe('error');
  });

  it('formats the server score without changing it', () => {
    expect(scoreText(0.9234)).toBe('92%');
  });

  it('asks for evidence when a selfie or an ID card is configured', () => {
    expect(asksForEvidence(identityVerification({ required: false }))).toBe(false);
    expect(
      asksForEvidence(
        identityVerification({
          required: false,
          policy: { ...identityVerification().policy, idCard: 'OPTIONAL' },
        }),
      ),
    ).toBe(true);
  });

  it('explains submission failures in its own words', () => {
    expect(submissionFailure(new ApiError('rateLimited', { status: 429 }), 'selfie')).toMatch(
      /every selfie attempt/,
    );
    expect(submissionFailure(new ApiError('network'), 'ID card image')).toMatch(
      /ID card image was not sent/,
    );
    expect(submissionFailure(new ApiError('server', { status: 503 }), 'selfie')).toMatch(
      /could not be saved/,
    );
  });
});

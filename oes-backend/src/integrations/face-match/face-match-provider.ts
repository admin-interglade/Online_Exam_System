/**
 * Face matching for pre-exam identity verification (docs/exam-identity-verification-api.md).
 * Compares a selfie (the probe) with the student's registered profile photo (the reference).
 *
 * A live adapter calls the chosen vendor through `createHttpClient`, never logs or keeps the
 * images, and maps every vendor failure (timeout, quota, bad response) to `ProviderError`, which
 * the identity module records as "service unavailable" and handles by the configured policy.
 */
export interface FaceImage {
  readonly body: Uint8Array;
  readonly contentType: string;
}

export type FaceMatchResult =
  /** Both images had one usable face: `score` is the similarity, 0 (different) to 1 (same). */
  | { readonly outcome: 'COMPARED'; readonly score: number }
  /** The probe had no usable face (or several): the student should take the selfie again. */
  | { readonly outcome: 'NO_FACE_DETECTED' };

export interface FaceMatchProvider {
  /** Stable provider name, stored with each verification. */
  readonly name: string;
  compare(input: { reference: FaceImage; probe: FaceImage }): Promise<FaceMatchResult>;
}

/**
 * Local and test adapter. It does NOT look at the images: it returns the configured result for
 * every comparison (by default a score above the default threshold), so the whole flow can be
 * exercised without a vendor. Tests replace it to simulate mismatches and outages.
 */
export class MockFaceMatchProvider implements FaceMatchProvider {
  readonly name = 'mock';

  constructor(private readonly result: FaceMatchResult = { outcome: 'COMPARED', score: 0.92 }) {}

  compare(): Promise<FaceMatchResult> {
    return Promise.resolve(this.result);
  }
}

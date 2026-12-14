import type { FaceImage } from './face-match-provider.js';

/**
 * Face analysis of webcam snapshots during an exam (docs/exam-monitoring-api.md): how many faces
 * a snapshot shows and whether the face is turned away. The monitoring module turns the result
 * into review signals; it is never treated as proof of misconduct.
 *
 * A live adapter calls the chosen vendor or model service through `createHttpClient`, never logs
 * or keeps the images, and throws on any failure (timeout, quota, bad response): the snapshot is
 * then stored with analysis status FAILED and no detection is recorded.
 */
export interface DetectedFace {
  /** How sure the detector is that this is a face, 0 to 1. */
  readonly confidence: number;
  /** The head is turned clearly away from the screen (pose beyond the provider's limit). */
  readonly turnedAway: boolean;
}

export interface FaceAnalysisResult {
  readonly faces: readonly DetectedFace[];
}

export interface FaceAnalysisProvider {
  /** Stable provider name, stored with each analyzed snapshot. */
  readonly name: string;
  analyze(image: FaceImage): Promise<FaceAnalysisResult>;
}

/**
 * Local and test adapter. It does NOT look at the image: every snapshot shows one face looking
 * at the screen unless a result is configured, so the flow runs without a vendor. Tests replace
 * it to simulate no face, several faces and outages.
 */
export class MockFaceAnalysisProvider implements FaceAnalysisProvider {
  readonly name = 'mock';

  constructor(
    private readonly result: FaceAnalysisResult = {
      faces: [{ confidence: 0.98, turnedAway: false }],
    },
  ) {}

  analyze(): Promise<FaceAnalysisResult> {
    return Promise.resolve(this.result);
  }
}

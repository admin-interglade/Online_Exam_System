/** A webhook whose signature, freshness and payload shape have been verified. */
export interface VerifiedWebhookEvent {
  readonly provider: string;
  /** Provider's unique event ID: the de-duplication key. */
  readonly eventId: string;
  readonly type: string;
  readonly occurredAt: Date;
  readonly payload: unknown;
}

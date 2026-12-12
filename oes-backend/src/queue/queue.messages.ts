import { z } from 'zod';

import {
  PermanentMessageError,
  type QueueEnvelope,
  queueEnvelopeSchema,
  type QueueMessage,
} from './queue.types.js';

/**
 * The message types and their supported versions. A consumer refuses any other type or version
 * (dead letter, never retried): a new version is added here, next to the old one, before anything
 * publishes it, so a rolling deployment never meets a version it cannot read.
 */
export const MESSAGE_TYPES = {
  /**
   * "Work is waiting in a job table." Written by database triggers in the same transaction as the
   * job row (migration 202612180001), so a committed job always gets its message and a rolled back
   * one never does. The job table stays the record of the work and its status; the consumer runs
   * the module's job, which claims rows with FOR UPDATE SKIP LOCKED, so a duplicate or late
   * message is harmless.
   */
  'job.available': {
    1: z.object({
      source: z.string().regex(/^[a-z][a-z0-9_]{0,62}$/, 'must be a table name'),
      jobId: z.string().max(100).nullable(),
    }),
  },
  /** Used by the infrastructure's own tests and the load test; no business consumer. */
  'queue.probe': {
    1: z.object({ sequence: z.number().int().min(0), failTimes: z.number().int().min(0) }),
  },
} as const satisfies Record<string, Record<number, z.ZodType<Record<string, unknown>>>>;

export type MessageType = keyof typeof MESSAGE_TYPES;
export type JobAvailablePayload = z.infer<(typeof MESSAGE_TYPES)['job.available'][1]>;

/**
 * Payload keys that must never travel in a message: secrets, credentials and card data. The
 * check is by key name, recursive; values are never inspected or logged.
 */
const FORBIDDEN_KEY =
  /password|passcode|passphrase|secret|token|^otp|otpcode|cvv|cardnumber|card_number|authorization|cookie/i;

export function forbiddenPayloadKey(value: unknown, depth = 0): string | null {
  if (depth > 8 || value === null || typeof value !== 'object') return null;
  if (Array.isArray(value)) {
    for (const item of value) {
      const found = forbiddenPayloadKey(item, depth + 1);
      if (found) return found;
    }
    return null;
  }
  for (const [key, inner] of Object.entries(value)) {
    if (FORBIDDEN_KEY.test(key)) return key;
    const found = forbiddenPayloadKey(inner, depth + 1);
    if (found) return found;
  }
  return null;
}

/** Envelope, then type and version, then payload. Every failure is permanent. */
export function validateMessage(body: unknown): QueueMessage {
  const envelope = queueEnvelopeSchema.safeParse(body);
  if (!envelope.success) {
    throw new PermanentMessageError('INVALID_ENVELOPE', summarize(envelope.error));
  }
  return validatePayload(envelope.data);
}

export function validatePayload(envelope: QueueEnvelope): QueueMessage {
  const versions = (MESSAGE_TYPES as Record<string, Record<number, z.ZodType> | undefined>)[
    envelope.messageType
  ];
  if (!versions) {
    throw new PermanentMessageError(
      'UNSUPPORTED_MESSAGE_TYPE',
      `Message type ${envelope.messageType} is not supported.`,
    );
  }
  const schema = versions[envelope.version];
  if (!schema) {
    throw new PermanentMessageError(
      'UNSUPPORTED_MESSAGE_VERSION',
      `Version ${String(envelope.version)} of ${envelope.messageType} is not supported.`,
    );
  }
  const payload = schema.safeParse(envelope.payload);
  if (!payload.success) {
    throw new PermanentMessageError('INVALID_PAYLOAD', summarize(payload.error));
  }
  return { ...envelope, payload: payload.data as Record<string, unknown> };
}

/** Field paths and messages only: never the offending values. */
function summarize(error: z.ZodError): string {
  return error.issues
    .slice(0, 5)
    .map((issue) => `${issue.path.join('.') || '(root)'}: ${issue.message}`)
    .join('; ')
    .slice(0, 500);
}

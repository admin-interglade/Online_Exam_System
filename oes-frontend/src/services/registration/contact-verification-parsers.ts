import { ApiError } from '@/services/api/api-error';
import {
  type ChannelFailureReason,
  type ChannelStatus,
  type ContactType,
  type NextRegistrationStep,
  type OtpPolicySummary,
  type VerificationChannel,
  type VerificationStatus,
  type VerifyOtpResult,
} from '@/types/contact-verification';

/* Narrowing parsers for the contact-verification payloads (`{ "data": … }` envelope). */

type UnknownRecord = Record<string, unknown>;

const CONTACT_TYPES: readonly ContactType[] = ['email', 'mobile'];
const STATUSES: readonly ChannelStatus[] = ['NOT_SENT', 'PENDING', 'VERIFIED', 'EXPIRED', 'FAILED'];
const FAILURE_REASONS: readonly ChannelFailureReason[] = ['ATTEMPTS_EXCEEDED', 'DELIVERY_FAILED'];
const NEXT_STEPS: readonly NextRegistrationStep[] = ['VERIFY_CONTACT', 'PAY_REGISTRATION_FEE'];

function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

const oneOf = <T extends string>(allowed: readonly T[], value: unknown): T | undefined =>
  allowed.find((item) => item === value);

function readCount(value: unknown): number | null {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : null;
}

function invalid(what: string): ApiError {
  return new ApiError('unknown', { cause: `Unexpected ${what} response shape` });
}

function unwrap(payload: unknown, what: string): UnknownRecord {
  if (!isRecord(payload) || !isRecord(payload.data)) throw invalid(what);
  return payload.data;
}

export function readChannel(value: unknown): VerificationChannel {
  if (!isRecord(value)) throw invalid('verification channel');
  const type = oneOf(CONTACT_TYPES, value.type);
  const status = oneOf(STATUSES, value.status);
  const attemptsRemaining = readCount(value.attemptsRemaining);
  const resendsRemaining = readCount(value.resendsRemaining);
  if (!type || !status || attemptsRemaining === null || resendsRemaining === null) {
    throw invalid('verification channel');
  }
  return {
    type,
    status,
    failureReason: oneOf(FAILURE_REASONS, value.failureReason) ?? null,
    destination: typeof value.destination === 'string' ? value.destination : '',
    verificationId: typeof value.verificationId === 'string' ? value.verificationId : null,
    expiresInSeconds: readCount(value.expiresInSeconds),
    attemptsRemaining,
    resendsRemaining,
    resendAvailableInSeconds: readCount(value.resendAvailableInSeconds),
  };
}

function readPolicy(value: unknown): OtpPolicySummary {
  if (!isRecord(value)) throw invalid('verification policy');
  const fields = [
    'otpLength',
    'ttlSeconds',
    'maxAttempts',
    'maxResends',
    'resendCooldownSeconds',
  ] as const;
  const counts = fields.map((field) => readCount(value[field]));
  if (counts.some((count) => count === null)) throw invalid('verification policy');
  const [
    otpLength = 6,
    ttlSeconds = 0,
    maxAttempts = 0,
    maxResends = 0,
    resendCooldownSeconds = 0,
  ] = counts as number[];
  return { otpLength, ttlSeconds, maxAttempts, maxResends, resendCooldownSeconds };
}

export function parseVerificationStatus(payload: unknown): VerificationStatus {
  const data = unwrap(payload, 'verification status');
  const nextStep = oneOf(NEXT_STEPS, data.nextStep);
  if (typeof data.complete !== 'boolean' || !nextStep || !Array.isArray(data.channels)) {
    throw invalid('verification status');
  }
  return {
    complete: data.complete,
    nextStep,
    channels: data.channels.map(readChannel),
    policy: readPolicy(data.policy),
  };
}

export function parseChannel(payload: unknown): VerificationChannel {
  return readChannel(unwrap(payload, 'verification channel'));
}

export function parseVerifyResult(payload: unknown): VerifyOtpResult {
  const data = unwrap(payload, 'verification result');
  const type = oneOf(CONTACT_TYPES, data.type);
  const nextStep = oneOf(NEXT_STEPS, data.nextStep);
  if (!type || !nextStep || data.status !== 'VERIFIED' || typeof data.complete !== 'boolean') {
    throw invalid('verification result');
  }
  return { type, complete: data.complete, nextStep };
}

/** `{ data: { identifier } }`: digits with country code, e.g. `919876543210`. */
export function parseMobileWidgetTarget(payload: unknown): string {
  const { identifier } = unwrap(payload, 'mobile widget target');
  if (typeof identifier !== 'string' || !/^\d{10,15}$/.test(identifier)) {
    throw invalid('mobile widget target');
  }
  return identifier;
}

import { createHmac, randomBytes } from 'node:crypto';

import { z } from 'zod';

import { safeEqual } from '../../common/security/tokens.js';
import type { CertificateRules } from '../system-settings/index.js';

import type { CertificateStatus, CertificateType } from './certificates.tables.js';

/**
 * Pure rules of scorecards and certificates (docs/certificates-api.md): eligibility, numbers,
 * signed download links, template configuration and status transitions. No I/O here.
 */

// --- eligibility -------------------------------------------------------------------------------

export interface ResultFacts {
  /** `LEVEL_1`, `LEVEL_2`, … (the level code, normalized). */
  readonly levelKey: string;
  /** 1 for Level 1, 2 for Level 2, … */
  readonly levelSequence: number;
  readonly qualificationStatus: 'QUALIFIED' | 'NOT_QUALIFIED' | 'PENDING_RANKING';
  readonly overallRank: number | null;
  readonly percentile: number | null;
}

/**
 * The certificate types a finalized, published result earns. Decided only here, from stored
 * facts and the organization's rules; nothing comes from the request.
 */
export function certificateTypesFor(
  facts: ResultFacts,
  rules: CertificateRules,
): CertificateType[] {
  const types: CertificateType[] = [];
  if (rules.participationLevels.includes(facts.levelKey)) types.push('PARTICIPATION');
  const qualified = facts.qualificationStatus === 'QUALIFIED';
  if (facts.levelSequence === 1 && qualified) types.push('LEVEL_1_QUALIFIED');
  if (facts.levelSequence === 2 && qualified) types.push('LEVEL_2_QUALIFIED');
  if (facts.levelSequence === 3 && facts.overallRank !== null) {
    if (facts.overallRank <= rules.winnerMaxRank) {
      types.push('LEVEL_3_WINNER');
    } else if (
      facts.overallRank <= rules.meritMaxRank ||
      (rules.meritMinPercentile !== null &&
        facts.percentile !== null &&
        facts.percentile >= rules.meritMinPercentile)
    ) {
      types.push('LEVEL_3_MERIT');
    }
  }
  return types;
}

/**
 * Exam cycle label (interim rule, to confirm: there is no exam-cycle record yet): the Indian
 * academic year (April to March) of the exam's start, e.g. `2026-27`.
 */
export function examCycleOf(at: Date | null, timeZone = 'Asia/Kolkata'): string | null {
  if (!at) return null;
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: 'numeric',
  }).formatToParts(at);
  const year = Number(parts.find((part) => part.type === 'year')?.value);
  const month = Number(parts.find((part) => part.type === 'month')?.value);
  const start = month >= 4 ? year : year - 1;
  return `${String(start)}-${String((start + 1) % 100).padStart(2, '0')}`;
}

// --- numbers -----------------------------------------------------------------------------------

/** Crockford base32 (no I, L, O, U): unambiguous when read aloud or typed. */
const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const RANDOM_LENGTH = 10; // 50 random bits: not sequential, not guessable.

function randomCode(length = RANDOM_LENGTH): string {
  const bytes = randomBytes(length);
  let code = '';
  for (const byte of bytes) code += ALPHABET.charAt(byte % 32);
  return code;
}

export const CERTIFICATE_NUMBER_PATTERN = /^CERT-\d{4}-[0-9A-HJKMNP-TV-Z]{10}$/;
export const SCORECARD_NUMBER_PATTERN = /^SC-\d{4}-[0-9A-HJKMNP-TV-Z]{10}$/;

export function newCertificateNumber(now: Date): string {
  return `CERT-${String(now.getUTCFullYear())}-${randomCode()}`;
}

export function newScorecardNumber(now: Date): string {
  return `SC-${String(now.getUTCFullYear())}-${randomCode()}`;
}

/** Upper-cases and trims what a person typed or scanned; null when it cannot be a number. */
export function normalizeCertificateNumber(value: string): string | null {
  const normalized = value.trim().toUpperCase();
  return CERTIFICATE_NUMBER_PATTERN.test(normalized) ? normalized : null;
}

// --- signed download links -----------------------------------------------------------------------

export type LinkKind = 'certificate' | 'scorecard';
export type LinkAudience = 'student' | 'admin';

export interface LinkPayload {
  readonly kind: LinkKind;
  /** The certificate's or scorecard's internal id (never a storage key). */
  readonly id: string;
  readonly audience: LinkAudience;
  /** Expiry, seconds since the epoch. */
  readonly exp: number;
}

const linkPayloadSchema = z.object({
  kind: z.enum(['certificate', 'scorecard']),
  id: z.uuid(),
  audience: z.enum(['student', 'admin']),
  exp: z.number().int(),
});

/** A key used only for download links, derived from the cookie secret. */
export function linkSigningKey(cookieSecret: string): Buffer {
  return createHmac('sha256', cookieSecret).update('oes:certificate-download-links:v1').digest();
}

function sign(body: string, key: Buffer): string {
  return createHmac('sha256', key).update(body).digest('base64url');
}

export function createLinkToken(payload: LinkPayload, key: Buffer): string {
  const body = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  return `${body}.${sign(body, key)}`;
}

/** The payload of a genuine link; `invalid` for anything forged or malformed. */
export function readLinkToken(
  token: string,
  key: Buffer,
  now: Date,
): LinkPayload | 'invalid' | 'expired' {
  const [body, signature, extra] = token.split('.');
  if (!body || !signature || extra !== undefined) return 'invalid';
  if (!safeEqual(signature, sign(body, key))) return 'invalid';
  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
  } catch {
    return 'invalid';
  }
  const payload = linkPayloadSchema.safeParse(parsed);
  if (!payload.success) return 'invalid';
  if (payload.data.exp * 1000 <= now.getTime()) return 'expired';
  return payload.data;
}

// --- templates -----------------------------------------------------------------------------------

/** Placeholders a template's texts may use; anything else is rejected when saving. */
export const TEMPLATE_PLACEHOLDERS = [
  'studentName',
  'examName',
  'levelName',
  'examCycle',
  'rank',
  'schoolName',
  'issueDate',
] as const;
export type PlaceholderValues = Partial<Record<(typeof TEMPLATE_PLACEHOLDERS)[number], string>>;

const PLACEHOLDER = /\{\{\s*([A-Za-z]+)\s*\}\}/g;

export function unknownPlaceholders(text: string): string[] {
  const allowed: readonly string[] = TEMPLATE_PLACEHOLDERS;
  return [...text.matchAll(PLACEHOLDER)]
    .map((match) => match[1] ?? '')
    .filter((name) => !allowed.includes(name));
}

/** Replaces `{{name}}` with its value; a value that is not available becomes empty. */
export function fillPlaceholders(text: string, values: PlaceholderValues): string {
  return text
    .replace(PLACEHOLDER, (_match, name: string) => values[name as keyof PlaceholderValues] ?? '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

const placeholderText = (max: number, min = 0) =>
  z
    .string()
    .trim()
    .min(min)
    .max(max)
    .superRefine((value, ctx) => {
      const unknown = unknownPlaceholders(value);
      if (unknown.length > 0) {
        ctx.addIssue({
          code: 'custom',
          message: `Unknown placeholder(s): ${unknown.join(', ')}. Allowed: ${TEMPLATE_PLACEHOLDERS.join(', ')}.`,
        });
      }
    });

/** What a template configures (stored as JSON with every default filled in). */
export const templateConfigurationSchema = z
  .object({
    title: z.string().trim().min(1).max(120),
    achievementText: placeholderText(500, 1),
    rankText: placeholderText(200).default(''),
    showRank: z.boolean(),
    showSchool: z.boolean(),
    showQrCode: z.boolean(),
    signatories: z
      .array(
        z.object({
          name: z.string().trim().min(1).max(80),
          designation: z.string().trim().max(80).default(''),
        }),
      )
      .max(3)
      .default([]),
    footerText: z.string().trim().max(300).default(''),
    orientation: z.enum(['LANDSCAPE', 'PORTRAIT']).default('LANDSCAPE'),
    accentColor: z
      .string()
      .regex(/^#[0-9A-Fa-f]{6}$/, 'Use a colour such as #1F3A8A.')
      .default('#1F3A8A'),
  })
  .strict();
export type TemplateConfiguration = z.infer<typeof templateConfigurationSchema>;

/** A stored configuration, read leniently: an invalid one falls back to safe defaults. */
export function readConfiguration(stored: unknown): TemplateConfiguration {
  const parsed = templateConfigurationSchema.safeParse(stored);
  if (parsed.success) return parsed.data;
  return templateConfigurationSchema.parse({
    title: 'Certificate',
    achievementText: 'has taken part in {{examName}}, {{levelName}}.',
    showRank: false,
    showSchool: true,
    showQrCode: true,
  });
}

/**
 * Which certificate type a template may be made for, at which level: the qualified, winner and
 * merit types belong to one level each; participation to any.
 */
export function templateLevelIssue(type: CertificateType, level: string): string | null {
  const fixed: Partial<Record<CertificateType, string>> = {
    LEVEL_1_QUALIFIED: 'LEVEL_1',
    LEVEL_2_QUALIFIED: 'LEVEL_2',
    LEVEL_3_WINNER: 'LEVEL_3',
    LEVEL_3_MERIT: 'LEVEL_3',
  };
  const expected = fixed[type];
  return expected && expected !== level ? `A ${type} template is for ${expected}.` : null;
}

// --- status ------------------------------------------------------------------------------------

/** A certificate can be revoked while it is being generated or once issued. */
export function canRevoke(status: CertificateStatus): boolean {
  return status === 'ISSUED' || status === 'GENERATING';
}

/**
 * Regeneration: an issued certificate gets a new revision (and number); one still being generated
 * has its generation retried. Revoked and superseded certificates are history.
 */
export function regenerationKind(status: CertificateStatus): 'NEW_REVISION' | 'RETRY' | null {
  if (status === 'ISSUED') return 'NEW_REVISION';
  if (status === 'GENERATING') return 'RETRY';
  return null;
}

/** Public verification outcome of a stored status (not-yet-issued certificates do not exist). */
export function verificationStatus(
  status: CertificateStatus,
): 'VALID' | 'REVOKED' | 'SUPERSEDED' | null {
  if (status === 'ISSUED') return 'VALID';
  if (status === 'REVOKED') return 'REVOKED';
  if (status === 'SUPERSEDED') return 'SUPERSEDED';
  return null;
}

// --- generation jobs ---------------------------------------------------------------------------

export const GENERATION_MAX_ATTEMPTS = 3;
export const GENERATION_STUCK_MS = 10 * 60_000;

/** Delay before retry `attempt` (1-based): 30 s, 60 s, 120 s, … capped at 30 minutes. */
export function generationBackoffMs(attempt: number): number {
  return Math.min(30_000 * 2 ** Math.max(0, attempt - 1), 30 * 60_000);
}

/** A short, client-safe failure text (no stack, no SQL). */
export function failureText(error: unknown): string {
  const message = error instanceof Error ? error.message : 'Generation failed.';
  return message.replace(/\s+/g, ' ').slice(0, 300);
}

// --- labels and files --------------------------------------------------------------------------

export const CERTIFICATE_TYPE_LABELS: Readonly<Record<CertificateType, string>> = {
  PARTICIPATION: 'Participation',
  LEVEL_1_QUALIFIED: 'Level 1 Qualified',
  LEVEL_2_QUALIFIED: 'Level 2 Qualified',
  LEVEL_3_WINNER: 'Level 3 Winner',
  LEVEL_3_MERIT: 'Level 3 Merit',
};

/** File names carry the document number only: never the student's name. */
export function certificateFileName(number: string): string {
  return `certificate-${number}.pdf`;
}

export function scorecardFileName(number: string): string {
  return `scorecard-${number}.pdf`;
}

/** `LEVEL_2` → `Level 2`. */
export function levelLabel(key: string): string {
  const [first = '', ...rest] = key.split('_').filter((word) => word !== '');
  return [first.charAt(0) + first.slice(1).toLowerCase(), ...rest].join(' ');
}

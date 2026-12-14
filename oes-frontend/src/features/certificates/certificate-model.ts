import { type ApiError } from '@/services/api/api-error';
import {
  type CertificateStatus,
  type CertificateType,
  type GenerationStatus,
  REASON_MAX,
  REASON_MIN,
  type TemplateConfiguration,
  type TemplateInput,
  type TemplateStatus,
  type VerificationStatus,
} from '@/types/certificates';
import { type Option, type Tone } from '@/types/ui';

/** Presentation of the backend's certificate data. Nothing here decides eligibility or status. */

export const TYPE_LABELS: Readonly<Record<CertificateType, string>> = {
  PARTICIPATION: 'Participation',
  LEVEL_1_QUALIFIED: 'Level 1 Qualified',
  LEVEL_2_QUALIFIED: 'Level 2 Qualified',
  LEVEL_3_WINNER: 'Level 3 Winner',
  LEVEL_3_MERIT: 'Level 3 Merit',
};

export const STATUS_META: Readonly<Record<CertificateStatus, { label: string; tone: Tone }>> = {
  GENERATING: { label: 'Being prepared', tone: 'info' },
  ISSUED: { label: 'Issued', tone: 'success' },
  REVOKED: { label: 'Revoked', tone: 'error' },
  SUPERSEDED: { label: 'Replaced', tone: 'neutral' },
};

export const TEMPLATE_STATUS_META: Readonly<Record<TemplateStatus, { label: string; tone: Tone }>> =
  {
    ACTIVE: { label: 'Active', tone: 'success' },
    INACTIVE: { label: 'Inactive', tone: 'neutral' },
  };

export const GENERATION_META: Readonly<Record<GenerationStatus, { label: string; tone: Tone }>> = {
  QUEUED: { label: 'Queued', tone: 'info' },
  PROCESSING: { label: 'Generating', tone: 'info' },
  COMPLETED: { label: 'Generated', tone: 'success' },
  FAILED: { label: 'Failed, will retry', tone: 'warning' },
  DEAD: { label: 'Failed', tone: 'error' },
};

export const HISTORY_LABELS: Readonly<Record<string, string>> = {
  CREATED: 'Certificate created',
  ISSUED: 'Certificate issued',
  REVOKED: 'Certificate revoked',
  SUPERSEDED: 'Replaced by a newer certificate',
  REGENERATION_REQUESTED: 'Regeneration requested',
  GENERATION_RETRIED: 'Generation retried',
  GENERATION_FAILED: 'Generation failed',
};

export const LEVELS = ['LEVEL_1', 'LEVEL_2', 'LEVEL_3'] as const;

/** `LEVEL_2` → `Level 2`. */
export function levelLabel(level: string): string {
  const [first = '', ...rest] = level.split('_').filter((word) => word !== '');
  return [first.charAt(0) + first.slice(1).toLowerCase(), ...rest].join(' ');
}

export const TYPE_OPTIONS: readonly Option[] = Object.entries(TYPE_LABELS).map(
  ([value, label]) => ({ value, label }),
);
export const LEVEL_OPTIONS: readonly Option[] = LEVELS.map((value) => ({
  value,
  label: levelLabel(value),
}));
export const STATUS_OPTIONS: readonly Option[] = Object.entries(STATUS_META).map(
  ([value, meta]) => ({ value, label: meta.label }),
);
export const PAGE_SIZE_OPTIONS = [20, 50, 100] as const;

/** The qualified, winner and merit types belong to one level each (the backend enforces it). */
export const FIXED_LEVEL: Partial<Record<CertificateType, string>> = {
  LEVEL_1_QUALIFIED: 'LEVEL_1',
  LEVEL_2_QUALIFIED: 'LEVEL_2',
  LEVEL_3_WINNER: 'LEVEL_3',
  LEVEL_3_MERIT: 'LEVEL_3',
};

export function formatDate(value: string | null): string {
  if (!value) return '—';
  const date = new Date(value.length === 10 ? `${value}T00:00:00` : value);
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat('en-IN', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  }).format(date);
}

export function formatDateTime(value: string | null): string {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeStyle: 'short' }).format(date);
}

// --- verification ------------------------------------------------------------------------------

export const VERIFICATION_TEXT: Readonly<
  Record<
    VerificationStatus,
    { title: string; message: string; tone: 'success' | 'error' | 'warning' }
  >
> = {
  VALID: {
    title: 'Valid certificate',
    message: 'This certificate was issued by the examination board and is valid.',
    tone: 'success',
  },
  REVOKED: {
    title: 'Certificate revoked',
    message: 'This certificate has been revoked and is no longer valid.',
    tone: 'error',
  },
  SUPERSEDED: {
    title: 'Certificate replaced',
    message: 'This certificate was replaced by a newer one and is no longer valid.',
    tone: 'warning',
  },
};

/** What a typed certificate number becomes (the server decides whether it exists). */
export function cleanCertificateNumber(value: string): string {
  return value.trim().toUpperCase().replace(/\s+/g, '');
}

// --- errors ------------------------------------------------------------------------------------

/** The backend's client-safe message when it sent one, else the generic text for the error kind. */
export function serverMessage(error: ApiError): string {
  const message = error.errorBody?.message;
  return typeof message === 'string' && message.trim() !== '' ? message : error.userMessage;
}

/** Readable text for a failed download, from the backend's code. */
export function downloadErrorText(error: ApiError): string {
  switch (error.code) {
    case 'CERTIFICATE_REVOKED':
      return 'This certificate has been revoked and cannot be downloaded.';
    case 'CERTIFICATE_NOT_ISSUED':
      return 'This certificate is not ready for download yet. Please try again later.';
    case 'CERTIFICATE_NOT_FOUND':
      return 'This certificate is not available.';
    default:
      break;
  }
  if (error.kind === 'network' || error.kind === 'timeout') {
    return 'The download failed. Check your connection and try again.';
  }
  return serverMessage(error) || 'The download failed. Please try again.';
}

export interface ActionFailure {
  readonly title: string;
  readonly message: string;
  /** The data on screen is out of date: read it again. */
  readonly reload: boolean;
}

export function describeFailure(error: ApiError, action: string): ActionFailure {
  if (error.code === 'TEMPLATE_VERSION_CONFLICT') {
    return {
      title: 'The template changed',
      message:
        'Someone saved a newer version of this template. The list was refreshed: open it again and reapply your changes.',
      reload: true,
    };
  }
  if (error.code === 'CERTIFICATE_STATUS_CONFLICT' || error.kind === 'conflict') {
    return {
      title: `Could not ${action}`,
      message: serverMessage(error) || 'The certificate changed in the meantime. It was refreshed.',
      reload: true,
    };
  }
  if (error.kind === 'forbidden') {
    return {
      title: 'Not allowed',
      message: 'You do not have permission to do this.',
      reload: false,
    };
  }
  if (error.kind === 'validation') {
    const details = error.fieldErrors.map((detail) => detail.issue).join(' ');
    return {
      title: 'Please check the form',
      message: details || serverMessage(error),
      reload: false,
    };
  }
  return {
    title: `Could not ${action}`,
    message: serverMessage(error) || 'Something went wrong. Please try again.',
    reload: false,
  };
}

export function validateReason(reason: string): string | undefined {
  const length = reason.trim().length;
  if (length < REASON_MIN) return `Enter a reason of at least ${String(REASON_MIN)} characters.`;
  if (length > REASON_MAX) return `Keep the reason under ${String(REASON_MAX)} characters.`;
  return undefined;
}

// --- template form -----------------------------------------------------------------------------

export const PLACEHOLDERS = [
  'studentName',
  'examName',
  'levelName',
  'examCycle',
  'rank',
  'schoolName',
  'issueDate',
] as const;

export const DEFAULT_CONFIGURATION: TemplateConfiguration = {
  title: 'Certificate of Participation',
  achievementText: 'has participated in {{examName}}, {{levelName}}.',
  rankText: '',
  showRank: false,
  showSchool: true,
  showQrCode: true,
  signatories: [{ name: 'Controller of Examinations', designation: 'Examination Board' }],
  footerText: 'Verify this certificate by scanning the QR code or at the verification page.',
  orientation: 'LANDSCAPE',
  accentColor: '#1F3A8A',
};

export type TemplateFormErrors = Partial<
  Record<
    | 'name'
    | 'certificateType'
    | 'level'
    | 'title'
    | 'achievementText'
    | 'rankText'
    | 'accentColor'
    | 'signatories'
    | 'footerText',
    string
  >
>;

function placeholderIssue(text: string): string | undefined {
  const allowed: readonly string[] = PLACEHOLDERS;
  const unknown = [...text.matchAll(/\{\{\s*([A-Za-z]+)\s*\}\}/g)]
    .map((match) => match[1] ?? '')
    .filter((name) => !allowed.includes(name));
  return unknown.length > 0 ? `Unknown placeholder: ${unknown.join(', ')}.` : undefined;
}

/** Client-side checks for a quick answer; the backend validates everything again. */
export function validateTemplate(input: TemplateInput): TemplateFormErrors {
  const errors: TemplateFormErrors = {};
  const { configuration: config } = input;
  if (input.name.trim() === '') errors.name = 'Enter a template name.';
  else if (input.name.trim().length > 120) errors.name = 'Keep the name under 120 characters.';
  const fixed = FIXED_LEVEL[input.certificateType];
  if (fixed && fixed !== input.level) errors.level = `This type is for ${levelLabel(fixed)}.`;
  if (config.title.trim() === '') errors.title = 'Enter the certificate title.';
  else if (config.title.trim().length > 120) errors.title = 'Keep the title under 120 characters.';
  if (config.achievementText.trim() === '') errors.achievementText = 'Enter the achievement text.';
  else if (config.achievementText.length > 500) {
    errors.achievementText = 'Keep the text under 500 characters.';
  } else {
    const issue = placeholderIssue(config.achievementText);
    if (issue) errors.achievementText = issue;
  }
  const rankIssue = placeholderIssue(config.rankText);
  if (rankIssue) errors.rankText = rankIssue;
  else if (config.rankText.length > 200) errors.rankText = 'Keep the text under 200 characters.';
  if (!/^#[0-9A-Fa-f]{6}$/.test(config.accentColor)) {
    errors.accentColor = 'Use a colour such as #1F3A8A.';
  }
  if (config.signatories.some((signatory) => signatory.name.trim() === '')) {
    errors.signatories = 'Every signatory needs a name.';
  }
  if (config.footerText.length > 300) errors.footerText = 'Keep the footer under 300 characters.';
  return errors;
}

/** The form's values, trimmed, as sent to the server. */
export function templatePayload(input: TemplateInput): TemplateInput {
  const { configuration: config } = input;
  return {
    name: input.name.trim(),
    certificateType: input.certificateType,
    level: input.level,
    configuration: {
      ...config,
      title: config.title.trim(),
      achievementText: config.achievementText.trim(),
      rankText: config.rankText.trim(),
      footerText: config.footerText.trim(),
      signatories: config.signatories.map((signatory) => ({
        name: signatory.name.trim(),
        designation: signatory.designation.trim(),
      })),
    },
  };
}

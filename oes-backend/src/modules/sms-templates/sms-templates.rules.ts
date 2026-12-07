import { renderTemplate, scanTemplate, type TemplateData } from '../email-templates/index.js';

import {
  type MessageEventType,
  messagePlaceholders,
  messageSampleData,
} from './message-events.catalog.js';

/** Pure rules of SMS templates: length, placeholders, DLT compliance and rendering. */

export const TEMPLATE_STATUSES = ['DRAFT', 'ACTIVE', 'INACTIVE'] as const;
export type TemplateStatus = (typeof TEMPLATE_STATUSES)[number];

/** What a save may ask for. ACTIVE is reached only through the status endpoint. */
export const SAVE_STATUSES = ['DRAFT', 'INACTIVE'] as const;
export type SaveStatus = (typeof SAVE_STATUSES)[number];

export const SMS_TEMPLATE_LIMITS = {
  name: 150,
  templateText: 1000,
  dltTemplateId: 30,
  dltApprovedText: 1000,
} as const;

/** Letters, digits, `_` and `-`. Operators issue numeric IDs; test routes use other forms. */
export const DLT_TEMPLATE_ID_PATTERN = /^[A-Za-z0-9_-]{4,30}$/;

export interface SmsTemplateContent {
  readonly templateText: string;
  readonly dltTemplateId: string | null;
  /** The text the operator approved, with `{#var#}` where variables go. */
  readonly dltApprovedText: string | null;
}

// --- length -------------------------------------------------------------------------------------

const GSM_BASIC =
  '@£$¥èéùìòÇ\nØø\rÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ !"#¤%&\'()*+,-./0123456789:;<=>?¡ABCDEFGHIJKLMNOPQRSTUVWXYZÄÖÑÜ§¿abcdefghijklmnopqrstuvwxyzäöñüà';
/** Each of these takes two units in a GSM-7 message. */
const GSM_EXTENDED = '^{}\\[~]|€\f';

export type SmsEncoding = 'GSM_7' | 'UNICODE';

export interface SmsMetrics {
  /** Units the operator counts: a GSM extended character counts twice. */
  readonly characterCount: number;
  readonly encoding: SmsEncoding;
  /** How many SMS parts the message is sent (and billed) as. */
  readonly segments: number;
}

/**
 * How an operator counts a message. Any character outside the GSM-7 alphabet (Hindi text, most
 * emoji) switches the whole message to Unicode, where a part holds 70 characters instead of 160.
 */
export function smsMetrics(text: string): SmsMetrics {
  let units = 0;
  let unicode = false;
  for (const character of text) {
    if (GSM_BASIC.includes(character)) units += 1;
    else if (GSM_EXTENDED.includes(character)) units += 2;
    else unicode = true;
  }
  if (unicode) {
    // UTF-16 code units: what a Unicode SMS is measured in.
    const length = text.length;
    return {
      characterCount: length,
      encoding: 'UNICODE',
      segments: length === 0 ? 0 : length <= 70 ? 1 : Math.ceil(length / 67),
    };
  }
  return {
    characterCount: units,
    encoding: 'GSM_7',
    segments: units === 0 ? 0 : units <= 160 ? 1 : Math.ceil(units / 153),
  };
}

// --- DLT ----------------------------------------------------------------------------------------

export interface DltValidation {
  readonly valid: boolean;
  /** Why it is not valid, or a note; null when there is nothing to say. */
  readonly message: string | null;
}

const VARIABLE = '\u0000';
const structure = (text: string, variable: RegExp) =>
  text.replace(variable, VARIABLE).replace(/\s+/g, ' ').trim();

/**
 * Operators deliver an SMS only when its text matches the registered template. This checks what
 * can be checked here: that an ID is present (when the deployment requires one) and, when the
 * approved text was recorded, that the wording is identical and every `{#var#}` is a placeholder.
 */
export function validateDlt(content: SmsTemplateContent, dltRequired: boolean): DltValidation {
  if (!content.dltTemplateId) {
    return dltRequired
      ? { valid: false, message: 'A DLT template ID is required before activation.' }
      : { valid: true, message: null };
  }
  if (!DLT_TEMPLATE_ID_PATTERN.test(content.dltTemplateId)) {
    return { valid: false, message: 'The DLT template ID is not in a valid format.' };
  }
  if (content.dltApprovedText === null || content.dltApprovedText.trim() === '') {
    return {
      valid: true,
      message:
        'The approved DLT text is not recorded, so the wording could not be compared with it.',
    };
  }
  const matches =
    structure(content.templateText, /\{\{[^{}]*\}\}/g) ===
    structure(content.dltApprovedText, /\{#var#\}/gi);
  return matches
    ? { valid: true, message: null }
    : {
        valid: false,
        message:
          'Template does not match the approved DLT text. Keep the wording identical and put a placeholder wherever the approved text has {#var#}.',
      };
}

// --- validation ---------------------------------------------------------------------------------

export interface SmsTemplateValidation extends SmsMetrics {
  /** True when the template may be activated. */
  readonly valid: boolean;
  readonly usedPlaceholders: string[];
  readonly unsupportedPlaceholders: string[];
  /** Malformed tokens as written, or a note about unclosed braces. */
  readonly invalidPlaceholders: string[];
  readonly missingRequiredPlaceholders: string[];
  readonly dltValidation: DltValidation;
}

/**
 * The authoritative check: activation is refused unless `valid` is true. The length is that of
 * the message rendered with the event's sample values, which is what a recipient would get.
 */
export function validateSmsTemplate(
  eventType: MessageEventType,
  content: SmsTemplateContent,
  dltRequired: boolean,
): SmsTemplateValidation {
  const definitions = messagePlaceholders(eventType);
  const supported: ReadonlySet<string> = new Set(definitions.map((item) => item.name));
  const scan = scanTemplate(content.templateText);
  const usedPlaceholders = [...scan.placeholders];
  const unsupportedPlaceholders = usedPlaceholders.filter((name) => !supported.has(name));
  const invalidPlaceholders = [
    ...scan.invalidTokens,
    ...(scan.unbalanced ? ['Unclosed "{{" or "}}" in the template text'] : []),
  ];
  const missingRequiredPlaceholders = definitions
    .filter((item) => item.required && !scan.placeholders.includes(item.name))
    .map((item) => item.name);
  const dltValidation = validateDlt(content, dltRequired);
  return {
    valid:
      unsupportedPlaceholders.length === 0 &&
      invalidPlaceholders.length === 0 &&
      missingRequiredPlaceholders.length === 0 &&
      dltValidation.valid,
    ...smsMetrics(renderSms(content.templateText, messageSampleData(eventType)).text),
    usedPlaceholders,
    unsupportedPlaceholders,
    invalidPlaceholders,
    missingRequiredPlaceholders,
    dltValidation,
  };
}

/** One readable line per problem, for the error returned when activation is refused. */
export function validationIssues(validation: SmsTemplateValidation): string[] {
  return [
    ...validation.unsupportedPlaceholders.map(
      (name) => `{{${name}}} is not available for this event type.`,
    ),
    ...validation.invalidPlaceholders.map((token) =>
      token.startsWith('{{') ? `${token} is not a valid placeholder.` : `${token}.`,
    ),
    ...validation.missingRequiredPlaceholders.map(
      (name) => `{{${name}}} is required and missing from the template text.`,
    ),
    ...(validation.dltValidation.valid || validation.dltValidation.message === null
      ? []
      : [validation.dltValidation.message]),
  ];
}

// --- rendering ----------------------------------------------------------------------------------

export function renderSms(
  templateText: string,
  data: TemplateData,
  onMissing?: (name: string) => string,
): { text: string; unresolvedPlaceholders: string[] } {
  const rendered = renderTemplate(templateText, data, {
    format: 'text',
    ...(onMissing ? { onMissing } : {}),
  });
  return { text: rendered.output, unresolvedPlaceholders: [...rendered.missing] };
}

export const previewMissingMarker = (name: string) => `[${name}]`;

/** Preview data: the event's sample values, overridden by what the admin supplied. */
export function previewData(
  eventType: MessageEventType,
  supplied: Readonly<Record<string, unknown>> = {},
): Record<string, string> {
  const data = messageSampleData(eventType);
  for (const [name, value] of Object.entries(supplied)) {
    if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
      data[name] = String(value);
    }
  }
  return data;
}

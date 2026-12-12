import {
  renderTemplate,
  scanTemplate,
  singleLine,
  type TemplateData,
} from './email-template-engine.js';
import { type EmailEventType, placeholdersFor, sampleDataFor } from './email-templates.catalog.js';

/** Pure rules of email templates: content validation, rendering and the test-email marking. */

export const TEMPLATE_STATUSES = ['DRAFT', 'ACTIVE', 'INACTIVE'] as const;
export type TemplateStatus = (typeof TEMPLATE_STATUSES)[number];

/** What a save may ask for. ACTIVE is reached only through the status endpoint. */
export const SAVE_STATUSES = ['DRAFT', 'INACTIVE'] as const;
export type SaveStatus = (typeof SAVE_STATUSES)[number];

export const TEMPLATE_LIMITS = {
  name: 150,
  subject: 200,
  htmlBody: 100_000,
  textBody: 50_000,
} as const;

export interface TemplateContent {
  readonly subject: string;
  readonly htmlBody: string;
  readonly textBody: string;
}

export type BodyField = 'htmlBody' | 'textBody';

export interface TemplateValidation {
  /** True when the template may be activated. */
  readonly valid: boolean;
  readonly usedPlaceholders: string[];
  /** Well-formed placeholders the event type does not supply. */
  readonly unsupportedPlaceholders: string[];
  /** Malformed tokens as written, e.g. `{{student name}}`, or a note about unclosed braces. */
  readonly invalidPlaceholders: string[];
  /** Required placeholders a body does not use. Each body must stand on its own. */
  readonly missingRequiredPlaceholders: { name: string; missingIn: BodyField[] }[];
}

const FIELD_LABELS: Readonly<Record<keyof TemplateContent, string>> = {
  subject: 'subject',
  htmlBody: 'HTML body',
  textBody: 'plain-text body',
};

/**
 * Checks a template's placeholders against its event type. This is the authoritative check:
 * activation is refused unless `valid` is true.
 */
export function validateTemplateContent(
  eventType: EmailEventType,
  content: TemplateContent,
): TemplateValidation {
  const definitions = placeholdersFor(eventType);
  const supported: ReadonlySet<string> = new Set(definitions.map((item) => item.name));
  const scans = {
    subject: scanTemplate(content.subject),
    htmlBody: scanTemplate(content.htmlBody),
    textBody: scanTemplate(content.textBody),
  };
  const used = new Set<string>();
  const invalid = new Set<string>();
  for (const field of ['subject', 'htmlBody', 'textBody'] as const) {
    const scan = scans[field];
    for (const name of scan.placeholders) used.add(name);
    for (const token of scan.invalidTokens) invalid.add(token);
    if (scan.unbalanced) invalid.add(`Unclosed "{{" or "}}" in the ${FIELD_LABELS[field]}`);
  }
  const usedPlaceholders = [...used];
  const unsupportedPlaceholders = usedPlaceholders.filter((name) => !supported.has(name));
  const missingRequiredPlaceholders = definitions
    .filter((definition) => definition.required)
    .map((definition) => ({
      name: definition.name,
      missingIn: (['htmlBody', 'textBody'] as const).filter(
        (field) => !scans[field].placeholders.includes(definition.name),
      ),
    }))
    .filter((entry) => entry.missingIn.length > 0);
  const invalidPlaceholders = [...invalid];
  return {
    valid:
      unsupportedPlaceholders.length === 0 &&
      invalidPlaceholders.length === 0 &&
      missingRequiredPlaceholders.length === 0,
    usedPlaceholders,
    unsupportedPlaceholders,
    invalidPlaceholders,
    missingRequiredPlaceholders,
  };
}

/** One readable line per problem, for the error returned when activation is refused. */
export function validationIssues(validation: TemplateValidation): string[] {
  return [
    ...validation.unsupportedPlaceholders.map(
      (name) => `{{${name}}} is not available for this event type.`,
    ),
    ...validation.invalidPlaceholders.map((token) =>
      token.startsWith('{{') ? `${token} is not a valid placeholder.` : `${token}.`,
    ),
    ...validation.missingRequiredPlaceholders.map(
      (entry) =>
        `{{${entry.name}}} is required and missing from the ${entry.missingIn
          .map((field) => FIELD_LABELS[field])
          .join(' and the ')}.`,
    ),
  ];
}

/**
 * Markup an email must not carry. Email clients drop most of it anyway; refusing it at save time
 * keeps active content out of the stored template and out of the preview. This is a guard, not a
 * sanitizer: the frontend still shows HTML previews only inside a sandboxed frame.
 */
const UNSAFE_HTML: readonly { pattern: RegExp; issue: string }[] = [
  {
    pattern: /<\s*\/?\s*(script|iframe|object|embed|form|base|meta|link)\b/i,
    issue:
      'Remove script, iframe, object, embed, form, base, meta and link tags; emails cannot use them.',
  },
  {
    pattern: /<[^>]*\son[a-z]+\s*=/i,
    issue: 'Remove event handler attributes such as onclick or onload.',
  },
  {
    pattern: /(href|src|action)\s*=\s*["']?\s*(javascript|vbscript|data)\s*:/i,
    issue: 'Links and images must not use javascript:, vbscript: or data: addresses.',
  },
];

export function unsafeHtmlIssues(html: string): string[] {
  return UNSAFE_HTML.filter(({ pattern }) => pattern.test(html)).map(({ issue }) => issue);
}

export interface RenderedEmail {
  readonly subject: string;
  readonly html: string;
  readonly text: string;
  /** Placeholders the template uses that had no value. */
  readonly unresolvedPlaceholders: string[];
}

/** Renders the three parts of an email with the same data. */
export function renderEmail(
  content: TemplateContent,
  data: TemplateData,
  onMissing?: (name: string) => string,
): RenderedEmail {
  const options = onMissing ? { onMissing } : {};
  const subject = renderTemplate(content.subject, data, { format: 'text', ...options });
  const html = renderTemplate(content.htmlBody, data, { format: 'html', ...options });
  const text = renderTemplate(content.textBody, data, { format: 'text', ...options });
  return {
    subject: singleLine(subject.output),
    html: html.output,
    text: text.output,
    unresolvedPlaceholders: [...new Set([...subject.missing, ...html.missing, ...text.missing])],
  };
}

/** How a placeholder without a sample value appears in a preview: visible, never blank. */
export const previewMissingMarker = (name: string) => `[${name}]`;

/**
 * Preview data: the event's sample values, overridden by what the admin supplied. Only string,
 * number and boolean values are taken; anything else is ignored.
 */
export function previewData(
  eventType: EmailEventType,
  supplied: Readonly<Record<string, unknown>> = {},
): Record<string, string> {
  const data = sampleDataFor(eventType);
  for (const [name, value] of Object.entries(supplied)) {
    if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
      data[name] = String(value);
    }
  }
  return data;
}

export const TEST_SUBJECT_PREFIX = '[TEST] ';
const TEST_EXPLANATION =
  'It was sent from email template management with sample data and does not relate to a real registration, payment, exam or result.';
export const TEST_NOTICE = `This is a test email. ${TEST_EXPLANATION}`;
const TEST_BANNER = `<div style="margin:0 0 16px;padding:12px 16px;border:1px solid #b45309;background:#fffbeb;color:#78350f;font-family:Arial,sans-serif;font-size:14px;"><strong>Test email.</strong> ${TEST_EXPLANATION}</div>`;

/** Marks a rendered email as a test in the subject and at the top of both bodies. */
export function markAsTest(email: RenderedEmail): RenderedEmail {
  // Inside <body> when the template is a full document, otherwise in front of the fragment.
  const body = /<body\b[^>]*>/i.exec(email.html);
  const at = body ? body.index + body[0].length : 0;
  return {
    ...email,
    subject: `${TEST_SUBJECT_PREFIX}${email.subject}`.slice(0, 500),
    html: `${email.html.slice(0, at)}${TEST_BANNER}${email.html.slice(at)}`,
    text: `*** TEST EMAIL ***\n${TEST_NOTICE}\n\n${email.text}`,
  };
}

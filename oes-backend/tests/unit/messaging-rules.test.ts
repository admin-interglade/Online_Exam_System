import { describe, expect, it } from 'vitest';

import {
  allowedByPreferences,
  DEFAULT_PREFERENCES,
  fallbackStatus,
  isE164,
  rate,
  retryDelaySeconds,
  statusAfterProviderEvent,
} from '../../src/modules/message-notifications/message-notifications.rules.js';
import {
  MESSAGE_EVENT_TYPES,
  MESSAGE_EVENTS,
} from '../../src/modules/sms-templates/message-events.catalog.js';
import {
  previewData,
  renderSms,
  smsMetrics,
  validateDlt,
  validateSmsTemplate,
  validationIssues,
} from '../../src/modules/sms-templates/sms-templates.rules.js';

const content = (templateText: string, dltTemplateId: string | null = '1107160000000012345') => ({
  templateText,
  dltTemplateId,
  dltApprovedText: null,
});

describe('SMS template rules', () => {
  it('counts GSM-7 and Unicode messages the way an operator bills them', () => {
    expect(smsMetrics('a'.repeat(160))).toEqual({
      characterCount: 160,
      encoding: 'GSM_7',
      segments: 1,
    });
    expect(smsMetrics('a'.repeat(161)).segments).toBe(2);
    // An extended GSM character costs two units.
    expect(smsMetrics('€').characterCount).toBe(2);
    const hindi = smsMetrics('नमस्ते');
    expect(hindi.encoding).toBe('UNICODE');
    expect(smsMetrics('न'.repeat(71)).segments).toBe(2);
  });

  it('reports unsupported, malformed and missing required placeholders', () => {
    const validation = validateSmsTemplate(
      'EXAM_RESULT',
      content('Hi {{studentName}}, {{unknownThing}} {{ 9bad }}'),
      true,
    );
    expect(validation.valid).toBe(false);
    expect(validation.unsupportedPlaceholders).toContain('unknownThing');
    expect(validation.invalidPlaceholders.length).toBeGreaterThan(0);
    expect(validation.missingRequiredPlaceholders).toEqual(
      expect.arrayContaining(['examName', 'resultUrl']),
    );
    expect(validationIssues(validation).length).toBeGreaterThan(0);
  });

  it('accepts a complete template and counts the rendered sample', () => {
    const validation = validateSmsTemplate(
      'EXAM_RESULT',
      content('Hi {{studentName}}, your {{examName}} result: {{resultUrl}}'),
      true,
    );
    expect(validation.valid).toBe(true);
    expect(validation.dltValidation.valid).toBe(true);
    const rendered = renderSms(
      'Hi {{studentName}}, your {{examName}} result: {{resultUrl}}',
      previewData('EXAM_RESULT'),
    );
    expect(validation.characterCount).toBe(smsMetrics(rendered.text).characterCount);
    expect(rendered.unresolvedPlaceholders).toEqual([]);
  });

  it('requires a DLT template ID only when the deployment says so', () => {
    expect(validateDlt(content('x', null), true).valid).toBe(false);
    expect(validateDlt(content('x', null), false).valid).toBe(true);
    expect(validateDlt(content('x', 'bad id!'), false).valid).toBe(false);
  });

  it('flags a template whose text differs from the DLT-approved text', () => {
    const mismatch = validateDlt(
      {
        templateText: 'Hello {{studentName}}, result out',
        dltTemplateId: '1107160000000012345',
        dltApprovedText: 'Dear {#var#}, your result is published',
      },
      true,
    );
    expect(mismatch.valid).toBe(false);
    const match = validateDlt(
      {
        templateText: 'Dear {{studentName}}, your result is published',
        dltTemplateId: '1107160000000012345',
        dltApprovedText: 'Dear {#var#}, your result is published',
      },
      true,
    );
    expect(match.valid).toBe(true);
  });
});

describe('message events', () => {
  it('never lets a sensitive event fall back to email or be promotional', () => {
    for (const code of MESSAGE_EVENT_TYPES) {
      const event = MESSAGE_EVENTS[code];
      if (event.sensitive) {
        expect(event.emailFallback, code).toBe(false);
        expect(event.mandatory, code).toBe(true);
      }
      if (event.mandatory) expect(event.promotional, code).toBe(false);
    }
  });
});

describe('message delivery rules', () => {
  it('applies provider events only where they make sense', () => {
    expect(statusAfterProviderEvent('SENT', 'DELIVERED')).toBe('DELIVERED');
    expect(statusAfterProviderEvent('QUEUED', 'DELIVERED')).toBeNull();
    expect(statusAfterProviderEvent('SENT', 'READ')).toBe('READ');
    expect(statusAfterProviderEvent('DELIVERED', 'READ')).toBe('READ');
    expect(statusAfterProviderEvent('READ', 'DELIVERED')).toBeNull();
    expect(statusAfterProviderEvent('SENT', 'REJECTED')).toBe('REJECTED');
    expect(statusAfterProviderEvent('DELIVERED', 'FAILED')).toBeNull();
    expect(statusAfterProviderEvent('FAILED', 'DELIVERED')).toBeNull();
  });

  it('doubles the retry delay up to an hour', () => {
    expect(retryDelaySeconds(1, 30)).toBe(30);
    expect(retryDelaySeconds(2, 30)).toBe(60);
    expect(retryDelaySeconds(3, 30)).toBe(120);
    expect(retryDelaySeconds(30, 30)).toBe(3600);
  });

  it('validates E.164 numbers', () => {
    expect(isE164('+919876543210')).toBe(true);
    expect(isE164('9876543210')).toBe(false);
    expect(isE164('+0123456789')).toBe(false);
    expect(isE164('+91 98765 43210')).toBe(false);
  });

  it('derives the fallback status from the linked email', () => {
    expect(fallbackStatus('NOT_REQUIRED', null)).toBe('NOT_REQUIRED');
    expect(fallbackStatus('UNAVAILABLE', null)).toBe('FAILED');
    expect(fallbackStatus('REQUESTED', 'QUEUED')).toBe('QUEUED');
    expect(fallbackStatus('REQUESTED', 'PROCESSING')).toBe('QUEUED');
    expect(fallbackStatus('REQUESTED', 'DELIVERED')).toBe('SENT');
    expect(fallbackStatus('REQUESTED', 'BOUNCED')).toBe('FAILED');
  });

  it('computes rates with one decimal and no division by zero', () => {
    expect(rate(1, 3)).toBe(33.3);
    expect(rate(0, 0)).toBeNull();
  });

  it('always allows mandatory events and gates promotional ones', () => {
    const off = { sms: false, whatsapp: false, email: false, promotional: false };
    expect(allowedByPreferences(MESSAGE_EVENTS.OTP_VERIFICATION, 'sms', off)).toBe(true);
    expect(allowedByPreferences(MESSAGE_EVENTS.EXAM_RESULT, 'sms', off)).toBe(false);
    expect(allowedByPreferences(MESSAGE_EVENTS.EXAM_RESULT, 'sms', DEFAULT_PREFERENCES)).toBe(true);
    expect(
      allowedByPreferences(MESSAGE_EVENTS.PROMOTIONAL_MESSAGE, 'sms', DEFAULT_PREFERENCES),
    ).toBe(false);
    expect(
      allowedByPreferences(MESSAGE_EVENTS.PROMOTIONAL_MESSAGE, 'sms', {
        ...DEFAULT_PREFERENCES,
        promotional: true,
      }),
    ).toBe(true);
  });
});

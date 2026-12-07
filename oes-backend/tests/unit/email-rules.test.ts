import { describe, expect, it } from 'vitest';

import {
  retryDelaySeconds,
  statusAfterProviderEvent,
} from '../../src/modules/email-notifications/email-notifications.rules.js';
import {
  renderTemplate,
  scanTemplate,
  singleLine,
} from '../../src/modules/email-templates/email-template-engine.js';
import {
  EMAIL_EVENT_TYPES,
  EMAIL_EVENTS,
  sampleDataFor,
} from '../../src/modules/email-templates/email-templates.catalog.js';
import {
  markAsTest,
  previewData,
  previewMissingMarker,
  renderEmail,
  TEST_SUBJECT_PREFIX,
  unsafeHtmlIssues,
  validateTemplateContent,
  validationIssues,
} from '../../src/modules/email-templates/email-templates.rules.js';

const RESULT = {
  subject: 'Result for {{examName}}',
  htmlBody: '<p>Hello {{ studentName }}, {{examName}}: <a href="{{resultUrl}}">view</a></p>',
  textBody: 'Hello {{studentName}}, {{examName}}: {{resultUrl}}',
};

describe('email template engine', () => {
  it('finds placeholders, malformed tokens and unclosed braces', () => {
    expect(scanTemplate('{{a}} {{ b }} {{a}}').placeholders).toEqual(['a', 'b']);
    const scan = scanTemplate('{{student name}} {{#if x}} {{ok}} {{9lives}}');
    expect(scan.placeholders).toEqual(['ok']);
    expect(scan.invalidTokens).toEqual(['{{student name}}', '{{#if x}}', '{{9lives}}']);
    expect(scan.unbalanced).toBe(false);
    expect(scanTemplate('Hello {{name').unbalanced).toBe(true);
    expect(scanTemplate('{{{name}}}').unbalanced).toBe(false);
    expect(scanTemplate('a }} b').unbalanced).toBe(true);
  });

  it('escapes values in HTML and leaves them alone in text', () => {
    const data = { name: '<b>Tom & "Jerry"</b>' };
    expect(renderTemplate('<p>{{name}}</p>', data, { format: 'html' }).output).toBe(
      '<p>&lt;b&gt;Tom &amp; &quot;Jerry&quot;&lt;/b&gt;</p>',
    );
    expect(renderTemplate('{{name}}', data, { format: 'text' }).output).toBe(data.name);
  });

  it('never re-reads a value as a template and ignores inherited properties', () => {
    const rendered = renderTemplate(
      '{{a}} {{constructor}} {{toString}}',
      { a: '{{b}}', b: 'x' },
      {
        format: 'text',
      },
    );
    expect(rendered.output).toBe('{{b}}  ');
    expect(rendered.missing).toEqual(['constructor', 'toString']);
  });

  it('reports placeholders without a value and writes the fallback', () => {
    const rendered = renderTemplate(
      '{{a}}-{{b}}-{{c}}',
      { a: 1, b: '', c: null },
      {
        format: 'html',
        onMissing: (name) => `[${name}]`,
      },
    );
    expect(rendered.output).toBe('1-[b]-[c]');
    expect(rendered.missing).toEqual(['b', 'c']);
  });

  it('keeps a subject on one line', () => {
    expect(singleLine('Result\r\nBcc: someone@example.com\t now')).toBe(
      'Result Bcc: someone@example.com now',
    );
  });
});

describe('email template validation', () => {
  it('accepts a template that uses every required placeholder in both bodies', () => {
    const validation = validateTemplateContent('EXAM_RESULT', RESULT);
    expect(validation.valid).toBe(true);
    expect(validation.usedPlaceholders.sort()).toEqual(['examName', 'resultUrl', 'studentName']);
    expect(validationIssues(validation)).toEqual([]);
  });

  it('reports unsupported, malformed and missing required placeholders', () => {
    const validation = validateTemplateContent('EXAM_RESULT', {
      subject: 'Result {{paymentAmount}}',
      htmlBody: '<p>{{studentName}} {{student name}} {{examName}} {{resultUrl}} {{oops</p>',
      textBody: '{{studentName}}',
    });
    expect(validation.valid).toBe(false);
    expect(validation.unsupportedPlaceholders).toEqual(['paymentAmount']);
    expect(validation.invalidPlaceholders).toEqual([
      '{{student name}}',
      'Unclosed "{{" or "}}" in the HTML body',
    ]);
    expect(validation.missingRequiredPlaceholders).toEqual([
      { name: 'examName', missingIn: ['textBody'] },
      { name: 'resultUrl', missingIn: ['textBody'] },
    ]);
    expect(validationIssues(validation)).toHaveLength(5);
  });

  it('gives every event type samples for all its placeholders', () => {
    for (const eventType of EMAIL_EVENT_TYPES) {
      const samples = sampleDataFor(eventType);
      for (const placeholder of EMAIL_EVENTS[eventType].placeholders) {
        expect(samples[placeholder.name], `${eventType}.${placeholder.name}`).toBeTruthy();
      }
    }
  });

  it('refuses active content in the HTML body', () => {
    expect(unsafeHtmlIssues('<p onclick="x()">Hi</p>')).toHaveLength(1);
    expect(unsafeHtmlIssues('<SCRIPT>alert(1)</SCRIPT>')).toHaveLength(1);
    expect(unsafeHtmlIssues('<a href="javascript:alert(1)">x</a>')).toHaveLength(1);
    expect(unsafeHtmlIssues('<iframe src="https://x"></iframe>')).toHaveLength(1);
    expect(
      unsafeHtmlIssues('<p style="color:red">Hi <a href="{{resultUrl}}">result</a></p>'),
    ).toEqual([]);
  });
});

describe('email rendering', () => {
  it('previews with sample data, supplied overrides and visible gaps', () => {
    const data = previewData('EXAM_RESULT', { studentName: 'Asha', score: 91, nested: { a: 1 } });
    expect(data.studentName).toBe('Asha');
    expect(data.score).toBe('91');
    expect(data).not.toHaveProperty('nested');
    const email = renderEmail(
      { ...RESULT, htmlBody: `${RESULT.htmlBody}{{unknownThing}}` },
      data,
      previewMissingMarker,
    );
    expect(email.subject).toBe('Result for Level 1 Exam');
    expect(email.html).toContain('Hello Asha');
    expect(email.html).toContain('[unknownThing]');
    expect(email.unresolvedPlaceholders).toEqual(['unknownThing']);
  });

  it('marks a test email in the subject and both bodies, inside <body> when there is one', () => {
    const fragment = markAsTest({
      subject: 'S',
      html: '<p>x</p>',
      text: 't',
      unresolvedPlaceholders: [],
    });
    expect(fragment.subject).toBe(`${TEST_SUBJECT_PREFIX}S`);
    expect(fragment.html.startsWith('<div')).toBe(true);
    expect(fragment.text.startsWith('*** TEST EMAIL ***')).toBe(true);
    const document = markAsTest({
      subject: 'S',
      html: '<html><body class="a"><p>x</p></body></html>',
      text: 't',
      unresolvedPlaceholders: [],
    });
    expect(document.html.startsWith('<html><body class="a"><div')).toBe(true);
  });
});

describe('email delivery rules', () => {
  it('applies provider events only where they make sense', () => {
    expect(statusAfterProviderEvent('SENT', 'DELIVERED')).toBe('DELIVERED');
    expect(statusAfterProviderEvent('SENT', 'BOUNCED')).toBe('BOUNCED');
    expect(statusAfterProviderEvent('DELIVERED', 'BOUNCED')).toBe('BOUNCED');
    expect(statusAfterProviderEvent('SENT', 'FAILED')).toBe('FAILED');
    for (const status of ['QUEUED', 'PROCESSING', 'BOUNCED', 'FAILED', 'CANCELLED'] as const) {
      expect(statusAfterProviderEvent(status, 'DELIVERED')).toBeNull();
    }
    expect(statusAfterProviderEvent('DELIVERED', 'DELIVERED')).toBeNull();
    expect(statusAfterProviderEvent('DELIVERED', 'FAILED')).toBeNull();
  });

  it('doubles the retry delay up to one hour', () => {
    expect([1, 2, 3, 4].map((attempts) => retryDelaySeconds(attempts, 60))).toEqual([
      60, 120, 240, 480,
    ]);
    expect(retryDelaySeconds(12, 60)).toBe(3600);
    expect(retryDelaySeconds(0, 60)).toBe(60);
  });
});

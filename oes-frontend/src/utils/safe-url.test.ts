import { describe, expect, it } from 'vitest';

import { safeHttpsUrl } from './safe-url';

describe('safeHttpsUrl', () => {
  it('accepts absolute https addresses and normalizes them', () => {
    expect(safeHttpsUrl('https://example.org/a?b=1#c')).toBe('https://example.org/a?b=1#c');
    expect(safeHttpsUrl('  https://example.org  ')).toBe('https://example.org/');
    expect(safeHttpsUrl('HTTPS://EXAMPLE.ORG/Path')).toBe('https://example.org/Path');
  });

  it('refuses every other scheme', () => {
    for (const value of [
      'javascript:alert(1)',
      'JaVaScRiPt:alert(1)',
      'data:text/html,<script>alert(1)</script>',
      'vbscript:msgbox(1)',
      'http://example.org',
      'ftp://example.org/file',
      'file:///etc/passwd',
      'blob:https://example.org/uuid',
      'mailto:a@b.c',
    ]) {
      expect(safeHttpsUrl(value)).toBeNull();
    }
  });

  it('refuses relative, protocol-relative and credentialed addresses', () => {
    for (const value of [
      '/study-materials/a',
      '//example.org/a',
      'example.org/a',
      'https://user:pass@example.org/',
      'https://user@example.org/',
    ]) {
      expect(safeHttpsUrl(value)).toBeNull();
    }
  });

  it('refuses control characters, spaces, empties and huge values', () => {
    for (const value of [
      '',
      '   ',
      'https://exa mple.org',
      'https://example.org/\u0000',
      'https://example.org/\nx',
      `https://example.org/${'a'.repeat(2100)}`,
    ]) {
      expect(safeHttpsUrl(value)).toBeNull();
    }
    expect(safeHttpsUrl(null)).toBeNull();
    expect(safeHttpsUrl(undefined)).toBeNull();
  });
});

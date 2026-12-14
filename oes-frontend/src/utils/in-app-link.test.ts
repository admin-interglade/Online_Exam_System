import { describe, expect, it } from 'vitest';

import { safeInAppLink } from './in-app-link';

describe('safeInAppLink', () => {
  it('keeps an app path with its query and hash', () => {
    expect(safeInAppLink('/app/student/study-materials/abc?x=1#top')).toBe(
      '/app/student/study-materials/abc?x=1#top',
    );
  });

  it.each([
    'https://evil.example/app',
    '//evil.example/app',
    '/\\evil.example',
    'javascript:alert(1)',
    'app/student',
    '',
    '/app/\nx',
  ])('refuses %j', (link) => {
    expect(safeInAppLink(link)).toBeNull();
  });

  it('refuses a missing link', () => {
    expect(safeInAppLink(null)).toBeNull();
    expect(safeInAppLink(undefined)).toBeNull();
  });
});

import { describe, expect, it } from 'vitest';

import { isPhoneDevice } from './device-class';

describe('isPhoneDevice', () => {
  it.each([
    ['iPhone', 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) Mobile/15E148', true],
    [
      'Android phone',
      'Mozilla/5.0 (Linux; Android 14; Pixel 7) Chrome/126 Mobile Safari/537',
      true,
    ],
    ['iPad', 'Mozilla/5.0 (iPad; CPU OS 17_4 like Mac OS X) Mobile/15E148', false],
    ['Android tablet', 'Mozilla/5.0 (Linux; Android 14; SM-X710) Chrome/126 Safari/537', false],
    ['Windows', 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/126 Safari/537', false],
  ])('%s', (_name, userAgent, expected) => {
    expect(isPhoneDevice({ userAgent })).toBe(expected);
  });

  it('falls back to the client hint, and never marks a tablet as a phone', () => {
    expect(isPhoneDevice({ userAgent: 'x', userAgentData: { mobile: true } })).toBe(true);
    expect(isPhoneDevice({ userAgent: 'iPad Mobile', userAgentData: { mobile: true } })).toBe(
      false,
    );
  });
});

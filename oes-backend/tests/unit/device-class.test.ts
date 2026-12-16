import { describe, expect, it } from 'vitest';

import { deviceClassOf } from '../../src/common/http/device-class.js';

const UA = {
  iphone:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1',
  ipad: 'Mozilla/5.0 (iPad; CPU OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1',
  androidPhone:
    'Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Mobile Safari/537.36',
  androidTablet:
    'Mozilla/5.0 (Linux; Android 14; SM-X710) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36',
  windows:
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36',
  mac: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Safari/605.1.15',
};

describe('deviceClassOf', () => {
  it.each([
    ['iPhone', UA.iphone, 'PHONE'],
    ['Android phone', UA.androidPhone, 'PHONE'],
    ['iPad', UA.ipad, 'TABLET'],
    ['Android tablet', UA.androidTablet, 'TABLET'],
    ['Windows', UA.windows, 'DESKTOP'],
    ['Mac', UA.mac, 'DESKTOP'],
  ] as const)('classifies %s', (_name, userAgent, expected) => {
    expect(deviceClassOf({ userAgent })).toBe(expected);
  });

  it('never calls an iPad a phone although its user agent says Mobile', () => {
    expect(deviceClassOf({ userAgent: UA.ipad, clientHintMobile: '?1' })).toBe('TABLET');
  });

  it('uses the client hint when the user agent is unrecognisable', () => {
    expect(deviceClassOf({ userAgent: 'curl/8', clientHintMobile: '?1' })).toBe('PHONE');
    expect(deviceClassOf({ userAgent: 'curl/8', clientHintMobile: '?0' })).toBe('DESKTOP');
  });

  it('treats a missing user agent as a computer (the policy is best effort)', () => {
    expect(deviceClassOf({})).toBe('DESKTOP');
  });
});

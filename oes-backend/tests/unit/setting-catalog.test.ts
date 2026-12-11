import { describe, expect, it } from 'vitest';

import {
  checkRules,
  checkValue,
  MANAGED_SETTING_KEYS,
  sanitizeText,
  SETTING_KEYS,
  settingCatalog,
} from '../../src/modules/system-settings/setting-catalog.js';
import { testConfig } from '../helpers/test-app.js';

const catalog = settingCatalog(testConfig());
const definition = (key: string) => {
  const found = catalog.find((item) => item.key === key);
  if (!found) throw new Error(`missing ${key}`);
  return found;
};

describe('setting catalog (ADR 0011)', () => {
  it('has unique keys that match the stored key format, and every default is valid', () => {
    const keys = catalog.map((item) => item.key);
    expect(new Set(keys).size).toBe(keys.length);
    expect([...MANAGED_SETTING_KEYS].sort()).toEqual([...keys].sort());
    for (const item of catalog) {
      expect(item.key).toMatch(/^[a-z][a-z0-9-]*(\.[a-z][a-z0-9-]*)+$/);
      expect(checkValue(item, item.defaultValue)).toMatchObject({ ok: true });
    }
  });

  it('checks types and ranges', () => {
    const limit = definition(SETTING_KEYS.dailyPracticeLimit);
    expect(checkValue(limit, 0)).toEqual({ ok: false, issue: 'Value must be between 1 and 50.' });
    expect(checkValue(limit, 2.5)).toMatchObject({ ok: false });
    expect(checkValue(limit, '5')).toMatchObject({ ok: false });
    expect(checkValue(definition(SETTING_KEYS.reattemptsEligibility), 'SOMETIMES')).toMatchObject({
      ok: false,
    });
    expect(checkValue(definition(SETTING_KEYS.bannerMessage), 'x'.repeat(301))).toMatchObject({
      ok: false,
    });
  });

  it('accepts a real calendar date, or empty, for the age cut-off date', () => {
    const cutoff = definition(SETTING_KEYS.ageCutoffDate);
    expect(cutoff).toMatchObject({ dataType: 'DATE', category: 'REGISTRATION', defaultValue: '' });
    expect(checkValue(cutoff, '2027-06-01')).toEqual({ ok: true, value: '2027-06-01' });
    expect(checkValue(cutoff, '')).toEqual({ ok: true, value: '' });
    expect(checkValue(cutoff, '2027-02-29')).toMatchObject({ ok: false });
    expect(checkValue(cutoff, '01/06/2027')).toMatchObject({ ok: false });
    expect(checkValue(cutoff, 20270601)).toMatchObject({ ok: false });
  });

  it('sanitizes banner text', () => {
    expect(sanitizeText(' a\u0000b \r\n c ')).toBe('ab c');
  });

  it('reports a rule only when one of its keys changed', () => {
    const effective = new Map<string, number | boolean | string>([
      [SETTING_KEYS.lockoutDurationMinutes, 60],
      [SETTING_KEYS.lockoutResetWindowMinutes, 30],
      [SETTING_KEYS.violationWarningThreshold, 3],
      [SETTING_KEYS.violationDisqualifyThreshold, 10],
      [SETTING_KEYS.bannerEnabled, false],
      [SETTING_KEYS.bannerMessage, ''],
    ]);
    expect(checkRules(effective, new Set([SETTING_KEYS.dailyPracticeLimit]))).toEqual([]);
    expect(checkRules(effective, new Set([SETTING_KEYS.lockoutDurationMinutes]))).toHaveLength(1);
  });
});

import { describe, expect, it } from 'vitest';

import {
  hasHistoryFilters,
  readHistoryQuery,
  sameValues,
  STATUS_STYLE,
  writeHistoryQuery,
} from './preferences-model';

describe('student notification history URL state', () => {
  it('reads valid filters and drops the rest', () => {
    expect(
      readHistoryQuery(
        new URLSearchParams('channel=EMAIL&from=2026-12-01&to=2026-12-07&page=2&pageSize=50'),
      ),
    ).toEqual({ channel: 'EMAIL', from: '2026-12-01', to: '2026-12-07', page: 2, pageSize: 50 });
    const fallback = readHistoryQuery(
      new URLSearchParams('channel=PUSH&from=yesterday&to=2026-13-40&page=-1&pageSize=7'),
    );
    expect(fallback).toEqual({ channel: null, from: null, to: null, page: 1, pageSize: 20 });
    expect(hasHistoryFilters(fallback)).toBe(false);
    expect(readHistoryQuery(new URLSearchParams('from=2026-12-07&to=2026-12-01'))).toMatchObject({
      from: '2026-12-07',
      to: null,
    });
  });

  it('round-trips and omits defaults', () => {
    const query = { channel: 'SMS' as const, from: null, to: '2026-12-07', page: 3, pageSize: 20 };
    expect(writeHistoryQuery(query).toString()).toBe('channel=SMS&to=2026-12-07&page=3');
    expect(readHistoryQuery(writeHistoryQuery(query))).toEqual(query);
    expect(hasHistoryFilters(query)).toBe(true);
  });

  it('compares preferences and labels every status', () => {
    const values = { sms: true, whatsapp: false, email: true, promotional: false };
    expect(sameValues(values, { ...values })).toBe(true);
    expect(sameValues(values, { ...values, promotional: true })).toBe(false);
    expect(STATUS_STYLE.BOUNCED.label).toBe('Bounced');
    expect(STATUS_STYLE.READ.label).toBe('Read');
  });
});

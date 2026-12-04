import { describe, expect, it } from 'vitest';

import { DEFAULT_QUERY, readQuery, writeQuery } from './list-model';

describe('school student list model', () => {
  it('reads the dashboard drill-down names and ignores a school id', () => {
    const query = readQuery(
      new URLSearchParams('categoryStatus=PENDING_REVIEW&accountStatus=ACTIVE&grade=7&schoolId=x'),
    );
    expect(query).toMatchObject({ category: 'PENDING_REVIEW', status: 'ACTIVE', grade: 7 });
    expect(query).not.toHaveProperty('schoolId');
  });

  it('round-trips filters, sort and page, dropping defaults', () => {
    const query = {
      ...DEFAULT_QUERY,
      q: 'asha',
      activation: 'EXPIRED' as const,
      consent: 'PENDING' as const,
      page: 3,
      sort: { field: 'name' as const, direction: 'asc' as const },
    };
    const params = writeQuery(query);
    expect(params.toString()).toBe('q=asha&activation=EXPIRED&consent=PENDING&sort=name&page=3');
    expect(readQuery(params)).toEqual(query);
    expect(writeQuery(DEFAULT_QUERY).toString()).toBe('');
  });
});

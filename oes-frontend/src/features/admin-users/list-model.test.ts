import { describe, expect, it } from 'vitest';

import { DEFAULT_QUERY, hasFilters, readQuery, toSortField, writeQuery } from './list-model';

describe('admin user list model', () => {
  it('round-trips search, filters, sort and page through the URL', () => {
    const query = {
      ...DEFAULT_QUERY,
      q: 'priya',
      role: 'ORGANIZATION_ADMIN' as const,
      status: 'INVITATION_PENDING' as const,
      page: 3,
      pageSize: 50,
      sort: { field: 'role' as const, direction: 'desc' as const },
    };
    expect(readQuery(writeQuery(query))).toEqual(query);
    expect(writeQuery(DEFAULT_QUERY).toString()).toBe('');
  });

  it('falls back to defaults for unknown or malformed parameters', () => {
    const query = readQuery(
      new URLSearchParams('role=SCHOOL_ADMIN&status=DELETED&page=-1&pageSize=7&sort=-password'),
    );
    expect(query).toEqual(DEFAULT_QUERY);
    expect(hasFilters(query)).toBe(false);
    expect(hasFilters({ ...query, role: 'PORTAL_ADMIN' })).toBe(true);
    expect(toSortField('lastLoginAt')).toBe('name');
  });
});

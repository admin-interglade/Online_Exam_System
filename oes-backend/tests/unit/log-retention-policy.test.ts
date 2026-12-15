import { describe, expect, it } from 'vitest';

import { ConfigValidationError } from '../../src/config/index.js';
import { logRetentionModule } from '../../src/modules/log-retention/index.js';
import {
  RETENTION_DEFAULT_DAYS,
  RETENTION_MIN_DAYS,
  RETENTION_RULES,
  RETENTION_TABLES,
} from '../../src/modules/log-retention/log-retention.policy.js';
import { testConfig } from '../helpers/test-app.js';

/**
 * The retention allow-list (docs/log-retention.md): only housekeeping tables, never a protected
 * one, defaults that respect their floors, overrides that cannot go below them, and a job that
 * exists only when the operator switched retention on.
 */
describe('log retention policy', () => {
  const PROTECTED = [
    'audit_events',
    'proctoring_events',
    'proctoring_snapshots',
    'payments',
    'payment_transactions',
    'exam_attempts',
    'attempt_answers',
    'exam_submissions',
    'results',
    'certificates',
    'users',
    'student_profiles',
  ];

  it('never lists a protected table', () => {
    for (const table of PROTECTED) {
      expect(RETENTION_TABLES as readonly string[], table).not.toContain(table);
    }
  });

  it('has a rule, a default and a floor for every table, and defaults above the floor', () => {
    for (const table of RETENTION_TABLES) {
      expect(RETENTION_RULES[table].age, table).toBeTruthy();
      expect(RETENTION_RULES[table].why, table).toBeTruthy();
      expect(RETENTION_DEFAULT_DAYS[table], table).toBeGreaterThanOrEqual(
        RETENTION_MIN_DAYS[table],
      );
      expect(RETENTION_MIN_DAYS[table], table).toBeGreaterThanOrEqual(1);
    }
  });

  it('keeps the rule fragments free of anything but column names and plain conditions', () => {
    for (const table of RETENTION_TABLES) {
      const rule = RETENTION_RULES[table];
      for (const fragment of [rule.age, rule.where]) {
        expect(fragment, table).not.toMatch(/[;]|--|\/\*|\bdrop\b|\bdelete\b|\bupdate\b/i);
      }
    }
  });

  it('is off, and a dry run, by default', () => {
    const config = testConfig();
    expect(config.retention).toMatchObject({ enabled: false, dryRun: true, overrides: {} });
    expect(config.workerHealthPort).toBe(0);
  });

  it('accepts overrides at or above the floor', () => {
    const config = testConfig({ RETENTION_OVERRIDES: '{"login_events":400,"auth_sessions":90}' });
    expect(config.retention.overrides).toEqual({ login_events: 400, auth_sessions: 90 });
  });

  it('refuses an override below its floor, for an unknown table, or that is not JSON', () => {
    expect(() => testConfig({ RETENTION_OVERRIDES: '{"login_events":10}' })).toThrow(
      ConfigValidationError,
    );
    expect(() => testConfig({ RETENTION_OVERRIDES: '{"audit_events":400}' })).toThrow(
      ConfigValidationError,
    );
    expect(() => testConfig({ RETENTION_OVERRIDES: 'not json' })).toThrow(ConfigValidationError);
    expect(() => testConfig({ RETENTION_OVERRIDES: '{"login_events":99999}' })).toThrow(
      ConfigValidationError,
    );
  });

  it('offers its job only when retention is enabled', () => {
    const dependencies = (env: Record<string, string>) =>
      ({
        config: testConfig(env),
        db: {},
        logger: { child: () => ({}) },
        audit: {},
      }) as never;
    expect(logRetentionModule.jobs?.(dependencies({}))).toEqual([]);
    const jobs = logRetentionModule.jobs?.(dependencies({ RETENTION_ENABLED: 'true' }));
    expect(jobs?.map((job) => job.name)).toEqual(['log-retention']);
  });
});

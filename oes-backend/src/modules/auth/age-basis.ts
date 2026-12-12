import { z } from 'zod';

import type { DbExecutor } from '../../database/transaction.js';
import {
  effectiveValue,
  SETTING_KEYS,
  SystemSettingsRepository,
} from '../system-settings/index.js';

const cutoffSchema = z.union([z.literal(''), z.iso.date()]);

/**
 * The organization's age cut-off date (System Settings, `registration.age-cutoff-date`), or
 * null when none is set. Read on every use (no cache), so a change applies everywhere at once.
 * A malformed stored value is ignored, as if unset.
 */
export async function readAgeCutoffDate(
  db: DbExecutor,
  organizationId: string,
): Promise<string | null> {
  const rows = await new SystemSettingsRepository(db).findApplicable(
    { organizationId },
    SETTING_KEYS.ageCutoffDate,
  );
  const effective = effectiveValue(rows);
  if (!effective.found) return null;
  const parsed = cutoffSchema.safeParse(effective.value);
  return parsed.success && parsed.data !== '' ? parsed.data : null;
}

/**
 * The date a student's age is counted on: the configured cut-off date, or `fallback` (today
 * for a new registration, the registration date for a later correction) when none is set.
 * Every registration path, the eligibility checker and admin corrections use this one rule.
 */
export async function resolveAgeAsOf(
  db: DbExecutor,
  organizationId: string,
  fallback: string,
): Promise<string> {
  return (await readAgeCutoffDate(db, organizationId)) ?? fallback;
}

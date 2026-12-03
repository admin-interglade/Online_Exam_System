import { type Role, ROLES } from '../../common/constants/roles.js';
import type { DbExecutor } from '../../database/transaction.js';
import { SchoolsService } from '../schools/index.js';

import { primaryRole } from './access.js';

/**
 * Whether the school behind a School Admin is active (ADR 0008). Other roles do not depend on a
 * school's status, so they always get `true` without a query.
 */
export async function schoolActiveFor(
  db: DbExecutor,
  account: { readonly organization_id: string; readonly school_id: string | null },
  roles: readonly Role[],
): Promise<boolean> {
  if (primaryRole(roles) !== ROLES.SCHOOL_ADMIN || account.school_id === null) return true;
  return new SchoolsService(db).isActiveSchool(account.organization_id, account.school_id, db);
}

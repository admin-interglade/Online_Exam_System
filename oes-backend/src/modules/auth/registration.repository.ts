import type { Role } from '../../common/constants/roles.js';
import type { DbExecutor } from '../../database/transaction.js';

import type { NewStudentProfileRow, NewUserRow } from './auth.tables.js';

/** Data access for registration. No business rules here. */
export class RegistrationRepository {
  constructor(private readonly db: DbExecutor) {}

  /**
   * Which of the given identifiers already belong to an account. Uniqueness is platform-wide
   * (they identify the account at login), so this lookup is intentionally not tenant-scoped,
   * and it returns only the matching values, never the accounts.
   */
  async findTakenIdentifiers(email: string, mobile: string) {
    const rows = await this.db
      .selectFrom('users')
      .select(['email', 'mobile'])
      .where((eb) => eb.or([eb('email', '=', email), eb('mobile', '=', mobile)]))
      .limit(2)
      .execute();
    return {
      emailTaken: rows.some((row) => row.email === email),
      mobileTaken: rows.some((row) => row.mobile === mobile),
    };
  }

  async createUser(values: NewUserRow): Promise<{ id: string }> {
    return this.db.insertInto('users').values(values).returning('id').executeTakeFirstOrThrow();
  }

  async assignRole(userId: string, role: Role): Promise<void> {
    await this.db.insertInto('user_roles').values({ user_id: userId, role_code: role }).execute();
  }

  async createStudentProfile(values: NewStudentProfileRow): Promise<void> {
    await this.db.insertInto('student_profiles').values(values).execute();
  }
}

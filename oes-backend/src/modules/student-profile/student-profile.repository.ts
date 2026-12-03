import type { DbExecutor } from '../../database/transaction.js';

/** Data access for the student profile. Every query is keyed by the authenticated user id. */
export class StudentProfileRepository {
  constructor(private readonly db: DbExecutor) {}

  /** The profile joined with its login identity and school. Never selects the password hash. */
  async findProfile(userId: string) {
    return this.db
      .selectFrom('student_profiles as sp')
      .innerJoin('users as u', 'u.id', 'sp.user_id')
      .leftJoin('schools as s', 's.id', 'sp.school_id')
      .select([
        'sp.user_id',
        'sp.organization_id',
        'sp.full_name',
        'sp.date_of_birth',
        'sp.grade',
        'sp.gender',
        'sp.parent_guardian_name',
        'sp.address',
        'sp.school_id',
        'sp.school_name_other',
        'sp.photo_storage_key',
        'sp.photo_content_type',
        'sp.photo_updated_at',
        'u.email',
        'u.mobile',
        'u.email_verified',
        'u.mobile_verified',
        's.name as school_name',
      ])
      .where('sp.user_id', '=', userId)
      .executeTakeFirst();
  }

  /** Locks the account row for the duration of the transaction. */
  async lockAccount(userId: string) {
    return this.db
      .selectFrom('users')
      .select(['id', 'email', 'mobile'])
      .where('id', '=', userId)
      .forUpdate()
      .executeTakeFirst();
  }

  async lockPhotoKey(userId: string): Promise<string | null> {
    const row = await this.db
      .selectFrom('student_profiles')
      .select('photo_storage_key')
      .where('user_id', '=', userId)
      .forUpdate()
      .executeTakeFirst();
    return row?.photo_storage_key ?? null;
  }

  async updateContacts(
    userId: string,
    values: {
      email?: string;
      mobile?: string;
      email_verified?: boolean;
      mobile_verified?: boolean;
    },
  ): Promise<void> {
    await this.db.updateTable('users').set(values).where('id', '=', userId).execute();
  }

  async updateProfile(
    userId: string,
    values: {
      address?: string;
      parent_guardian_name?: string;
      photo_storage_key?: string;
      photo_content_type?: string;
      photo_size_bytes?: number;
      photo_sha256?: string;
      photo_updated_at?: Date;
    },
  ): Promise<void> {
    await this.db
      .updateTable('student_profiles')
      .set(values)
      .where('user_id', '=', userId)
      .execute();
  }

  async findPhoto(userId: string) {
    return this.db
      .selectFrom('student_profiles')
      .select(['photo_storage_key', 'photo_content_type'])
      .where('user_id', '=', userId)
      .executeTakeFirst();
  }
}

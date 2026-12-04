import { type RawBuilder, sql } from 'kysely';

import { ROLES } from '../../common/constants/roles.js';
import type { DbExecutor } from '../../database/transaction.js';
import type { Gender, InvitationStoredStatus } from '../auth/index.js';

import type {
  ConsentStatus,
  DeliveryStatus,
  RegistrationSource,
} from './school-students.tables.js';

/**
 * Data access for students registered and managed by their school (ADR 0013). Every query is
 * bounded by the organization AND the School Admin's school; a student of another school is
 * simply not found. Tables of other modules (`users`, `student_profiles`, `schools`,
 * `student_categories`, `account_invitations`) are reached with bound `sql` templates, as in
 * ADR 0007.
 */

export interface SchoolScope {
  readonly organizationId: string;
  readonly schoolId: string;
}

export interface SchoolStudentFilters {
  readonly q?: string | undefined;
  readonly grade?: number | undefined;
  readonly category?: string | undefined;
  readonly status?: 'ACTIVE' | 'PENDING_PAYMENT' | 'DEACTIVATED' | 'MERGED' | undefined;
  readonly activation?: 'PENDING' | 'EXPIRED' | 'COMPLETED' | undefined;
  readonly consent?: ConsentStatus | undefined;
}

export type SchoolStudentSortField = 'name' | 'grade' | 'registeredAt';

const SORT_SQL: Readonly<Record<SchoolStudentSortField, RawBuilder<unknown>>> = {
  name: sql`lower(sp.full_name)`,
  grade: sql`sp.grade`,
  registeredAt: sql`sp.created_at`,
};

const like = (term: string) => `%${term.replace(/[\\%_]/g, (character) => `\\${character}`)}%`;

export interface SchoolStudentRow {
  user_id: string;
  full_name: string;
  email: string;
  mobile: string;
  user_status: string;
  email_verified: boolean;
  mobile_verified: boolean;
  grade: number;
  gender: Gender;
  date_of_birth: string;
  age_at_registration: number;
  parent_guardian_name: string;
  address: string;
  school_id: string;
  school_name: string;
  school_code: string | null;
  category_id: string | null;
  category_name: string | null;
  category_status: 'ASSIGNED' | 'PENDING_REVIEW';
  category_review_reason: 'NO_MATCHING_CATEGORY' | 'MULTIPLE_MATCHING_CATEGORIES' | null;
  created_at: Date;
  updated_at: Date;
  registration_date: string;
  deactivated_at: Date | null;
  deactivation_reason: string | null;
  deactivated_by_name: string | null;
  merged_into_user_id: string | null;
  invitation_status: InvitationStoredStatus | null;
  invitation_expires_at: Date | null;
  registered_by_school: boolean;
  activation_email_status: DeliveryStatus | null;
  activation_sms_status: DeliveryStatus | null;
  activation_last_sent_at: Date | null;
  activation_send_count: number | null;
  consent_status: ConsentStatus | null;
  consent_given_at: Date | null;
  consent_guardian_name: string | null;
  consent_guardian_relationship: string | null;
  guardian_email: string | null;
  guardian_mobile: string | null;
}

const STUDENT_SELECT = sql`
  sp.user_id, sp.full_name, u.email, u.mobile, u.status as user_status, u.email_verified,
  u.mobile_verified, sp.grade, sp.gender, to_char(sp.date_of_birth, 'YYYY-MM-DD') as date_of_birth,
  sp.age_at_registration, sp.parent_guardian_name, sp.address, sp.school_id,
  s.name as school_name, s.code as school_code, sp.category_id, c.name as category_name,
  sp.category_status, sp.category_review_reason, sp.created_at,
  greatest(sp.updated_at, u.updated_at) as updated_at,
  to_char((sp.created_at at time zone 'Asia/Kolkata')::date, 'YYYY-MM-DD') as registration_date,
  sp.deactivated_at, sp.deactivation_reason, dby.display_name as deactivated_by_name,
  sp.merged_into_user_id, inv.status as invitation_status, inv.expires_at as invitation_expires_at,
  (ssr.student_id is not null) as registered_by_school, ssr.activation_email_status,
  ssr.activation_sms_status, ssr.activation_last_sent_at, ssr.activation_send_count,
  gc.status as consent_status, gc.given_at as consent_given_at,
  gc.guardian_name as consent_guardian_name,
  gc.guardian_relationship as consent_guardian_relationship, gc.guardian_email, gc.guardian_mobile
`;

const STUDENT_FROM = sql`
  from student_profiles sp
  join users u on u.id = sp.user_id
  join schools s on s.id = sp.school_id and s.organization_id = sp.organization_id
  left join student_categories c on c.id = sp.category_id
  left join users dby on dby.id = sp.deactivated_by
  left join account_invitations inv on inv.user_id = sp.user_id
  left join school_student_registrations ssr on ssr.student_id = sp.user_id
  left join guardian_consents gc on gc.student_id = sp.user_id
`;

function whereClause(scope: SchoolScope, filters: SchoolStudentFilters): RawBuilder<unknown> {
  const parts: RawBuilder<unknown>[] = [
    sql`sp.organization_id = ${scope.organizationId}`,
    sql`sp.school_id = ${scope.schoolId}`,
  ];
  if (filters.q) {
    const term = like(filters.q.toLowerCase());
    const digits = filters.q.replace(/\D/g, '');
    parts.push(
      sql`(lower(sp.full_name) like ${term} or u.email like ${term}${
        digits.length >= 3 ? sql` or u.mobile like ${like(digits)}` : sql``
      })`,
    );
  }
  if (filters.grade !== undefined) parts.push(sql`sp.grade = ${filters.grade}`);
  if (filters.category === 'PENDING_REVIEW') parts.push(sql`sp.category_status = 'PENDING_REVIEW'`);
  else if (filters.category) parts.push(sql`sp.category_id = ${filters.category}`);
  switch (filters.status) {
    case 'ACTIVE':
      parts.push(sql`u.status = 'ACTIVE' and sp.merged_into_user_id is null`);
      break;
    case 'PENDING_PAYMENT':
      parts.push(sql`u.status = 'PENDING_PAYMENT' and sp.merged_into_user_id is null`);
      break;
    case 'DEACTIVATED':
      parts.push(sql`u.status in ('DISABLED', 'SUSPENDED') and sp.merged_into_user_id is null`);
      break;
    case 'MERGED':
      parts.push(sql`sp.merged_into_user_id is not null`);
      break;
    default:
      break;
  }
  switch (filters.activation) {
    case 'COMPLETED':
      parts.push(sql`(inv.id is null or inv.status = 'ACCEPTED')`);
      break;
    case 'PENDING':
      parts.push(sql`inv.status <> 'ACCEPTED' and inv.expires_at > now()`);
      break;
    case 'EXPIRED':
      parts.push(sql`inv.status <> 'ACCEPTED' and inv.expires_at <= now()`);
      break;
    default:
      break;
  }
  if (filters.consent) parts.push(sql`gc.status = ${filters.consent}`);
  return sql.join(parts, sql` and `);
}

export interface NewSchoolStudent {
  readonly organizationId: string;
  readonly schoolId: string;
  readonly registeredBy: string;
  readonly source: RegistrationSource;
  readonly bulkUploadId: string | null;
  readonly bulkUploadRow: number | null;
  readonly requestId: string | null;
  readonly name: string;
  readonly dateOfBirth: string;
  readonly age: number;
  readonly grade: number;
  readonly gender: Gender;
  readonly parentGuardianName: string;
  readonly address: string;
  readonly email: string;
  readonly mobile: string;
  readonly guardianEmail: string | null;
  readonly guardianMobile: string | null;
  readonly passwordHash: string;
  readonly category:
    | { readonly status: 'ASSIGNED'; readonly id: string }
    | { readonly status: 'PENDING_REVIEW'; readonly reason: string };
  readonly consentStatus: ConsentStatus;
  readonly invitationTokenHash: string;
  readonly invitationExpiresAt: Date;
}

export class SchoolStudentsRepository {
  constructor(private readonly db: DbExecutor) {}

  async school(scope: SchoolScope) {
    const result = await sql<{
      id: string;
      name: string;
      code: string | null;
      city: string | null;
      is_active: boolean;
    }>`
      select id, name, code, city, is_active from schools
      where id = ${scope.schoolId} and organization_id = ${scope.organizationId}
    `.execute(this.db);
    return result.rows[0];
  }

  async categories(organizationId: string) {
    const result = await sql<{ id: string; name: string }>`
      select id, name from student_categories
      where organization_id = ${organizationId} and is_active
      order by priority, name
    `.execute(this.db);
    return result.rows;
  }

  /**
   * Which of these emails and mobile numbers already belong to an account. Uniqueness is
   * platform-wide (they are sign-in identifiers), so this lookup is not tenant-scoped and returns
   * only the matching values, never the accounts.
   */
  async findTaken(emails: readonly string[], mobiles: readonly string[]) {
    if (emails.length === 0 && mobiles.length === 0) {
      return { emails: new Set<string>(), mobiles: new Set<string>() };
    }
    const result = await sql<{ email: string; mobile: string }>`
      select email, mobile from users
      where email = any(${[...emails]}::text[]) or mobile = any(${[...mobiles]}::text[])
    `.execute(this.db);
    const emailSet = new Set(emails);
    const mobileSet = new Set(mobiles);
    return {
      emails: new Set(result.rows.map((row) => row.email).filter((value) => emailSet.has(value))),
      mobiles: new Set(
        result.rows.map((row) => row.mobile).filter((value) => mobileSet.has(value)),
      ),
    };
  }

  /** Creates the account, profile, activation link, registration and consent records. */
  async insertStudent(values: NewSchoolStudent): Promise<string> {
    const user = await this.db
      .insertInto('users')
      .values({
        organization_id: values.organizationId,
        school_id: values.schoolId,
        email: values.email,
        mobile: values.mobile,
        password_hash: values.passwordHash,
        // Same as self-registration: active once the registration fee is paid. To confirm.
        status: 'PENDING_PAYMENT',
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    await sql`update users set created_by = ${values.registeredBy} where id = ${user.id}`.execute(
      this.db,
    );
    await this.db
      .insertInto('user_roles')
      .values({ user_id: user.id, role_code: ROLES.STUDENT })
      .execute();
    await this.db
      .insertInto('student_profiles')
      .values({
        user_id: user.id,
        organization_id: values.organizationId,
        school_id: values.schoolId,
        school_name_other: null,
        full_name: values.name,
        date_of_birth: values.dateOfBirth,
        age_at_registration: values.age,
        grade: values.grade,
        gender: values.gender,
        parent_guardian_name: values.parentGuardianName,
        address: values.address,
        category_id: values.category.status === 'ASSIGNED' ? values.category.id : null,
        category_status: values.category.status,
        category_review_reason:
          values.category.status === 'PENDING_REVIEW'
            ? (values.category.reason as 'NO_MATCHING_CATEGORY' | 'MULTIPLE_MATCHING_CATEGORIES')
            : null,
      })
      .execute();
    await this.db
      .insertInto('account_invitations')
      .values({
        user_id: user.id,
        organization_id: values.organizationId,
        school_id: values.schoolId,
        token_hash: values.invitationTokenHash,
        expires_at: values.invitationExpiresAt,
        invited_by: values.registeredBy,
      })
      .execute();
    await this.db
      .insertInto('school_student_registrations')
      .values({
        student_id: user.id,
        organization_id: values.organizationId,
        school_id: values.schoolId,
        registered_by: values.registeredBy,
        source: values.source,
        bulk_upload_id: values.bulkUploadId,
        bulk_upload_row: values.bulkUploadRow,
        request_id: values.requestId,
      })
      .execute();
    await this.db
      .insertInto('guardian_consents')
      .values({
        student_id: user.id,
        organization_id: values.organizationId,
        status: values.consentStatus,
        guardian_email: values.guardianEmail,
        guardian_mobile: values.guardianMobile,
      })
      .execute();
    return user.id;
  }

  async findByRequestId(scope: SchoolScope, requestId: string): Promise<string | undefined> {
    const row = await this.db
      .selectFrom('school_student_registrations')
      .select('student_id')
      .where('organization_id', '=', scope.organizationId)
      .where('school_id', '=', scope.schoolId)
      .where('request_id', '=', requestId)
      .executeTakeFirst();
    return row?.student_id;
  }

  async search(
    scope: SchoolScope,
    filters: SchoolStudentFilters,
    sort: readonly { field: SchoolStudentSortField; direction: 'asc' | 'desc' }[],
    page: { limit: number; offset: number },
  ): Promise<SchoolStudentRow[]> {
    const order = sql.join(
      [
        ...sort.map(({ field, direction }) =>
          direction === 'asc' ? sql`${SORT_SQL[field]} asc` : sql`${SORT_SQL[field]} desc`,
        ),
        sql`sp.user_id asc`,
      ],
      sql`, `,
    );
    const result = await sql<SchoolStudentRow>`
      select ${STUDENT_SELECT} ${STUDENT_FROM}
      where ${whereClause(scope, filters)}
      order by ${order}
      limit ${page.limit} offset ${page.offset}
    `.execute(this.db);
    return result.rows;
  }

  async count(scope: SchoolScope, filters: SchoolStudentFilters): Promise<number> {
    const result = await sql<{ total: string }>`
      select count(*) as total ${STUDENT_FROM} where ${whereClause(scope, filters)}
    `.execute(this.db);
    return Number(result.rows[0]?.total ?? 0);
  }

  async find(scope: SchoolScope, id: string): Promise<SchoolStudentRow | undefined> {
    const result = await sql<SchoolStudentRow>`
      select ${STUDENT_SELECT} ${STUDENT_FROM}
      where ${whereClause(scope, {})} and sp.user_id = ${id}
    `.execute(this.db);
    return result.rows[0];
  }

  /** Locks the student's profile and account rows if the student belongs to the school. */
  async lock(scope: SchoolScope, id: string): Promise<boolean> {
    const result = await sql<{ user_id: string }>`
      select sp.user_id from student_profiles sp join users u on u.id = sp.user_id
      where sp.user_id = ${id} and sp.organization_id = ${scope.organizationId}
        and sp.school_id = ${scope.schoolId}
      for update of sp, u
    `.execute(this.db);
    return result.rows.length > 0;
  }

  async updateProfile(
    id: string,
    values: {
      name?: string | undefined;
      gender?: Gender | undefined;
      parentGuardianName?: string | undefined;
      address?: string | undefined;
    },
  ): Promise<void> {
    const set = {
      ...(values.name !== undefined ? { full_name: values.name } : {}),
      ...(values.gender !== undefined ? { gender: values.gender } : {}),
      ...(values.parentGuardianName !== undefined
        ? { parent_guardian_name: values.parentGuardianName }
        : {}),
      ...(values.address !== undefined ? { address: values.address } : {}),
    };
    if (Object.keys(set).length === 0) return;
    await this.db.updateTable('student_profiles').set(set).where('user_id', '=', id).execute();
  }

  async updateGuardianContacts(
    scope: SchoolScope,
    id: string,
    values: {
      guardianEmail?: string | null | undefined;
      guardianMobile?: string | null | undefined;
    },
  ): Promise<void> {
    const set = {
      ...(values.guardianEmail !== undefined ? { guardian_email: values.guardianEmail } : {}),
      ...(values.guardianMobile !== undefined ? { guardian_mobile: values.guardianMobile } : {}),
    };
    if (Object.keys(set).length === 0) return;
    // Students registered before consent tracking (self-registered) get a record on first edit.
    await this.db
      .insertInto('guardian_consents')
      .values({
        student_id: id,
        organization_id: scope.organizationId,
        status: 'NOT_REQUIRED',
        guardian_email: values.guardianEmail ?? null,
        guardian_mobile: values.guardianMobile ?? null,
      })
      .onConflict((conflict) => conflict.column('student_id').doUpdateSet(set))
      .execute();
  }

  /** Changes sign-in identifiers. The caller checks uniqueness; the unique indexes close races. */
  async updateContact(
    id: string,
    values: { email?: string | undefined; mobile?: string | undefined },
  ): Promise<void> {
    const set = {
      ...(values.email !== undefined ? { email: values.email, email_verified: false } : {}),
      ...(values.mobile !== undefined ? { mobile: values.mobile, mobile_verified: false } : {}),
    };
    if (Object.keys(set).length === 0) return;
    await this.db.updateTable('users').set(set).where('id', '=', id).execute();
  }

  async recordActivationDelivery(
    id: string,
    values: { email: DeliveryStatus; sms: DeliveryStatus; at: Date },
  ): Promise<void> {
    await this.db
      .updateTable('school_student_registrations')
      .set((eb) => ({
        activation_email_status: values.email,
        activation_sms_status: values.sms,
        activation_last_sent_at: values.at,
        activation_send_count: eb('activation_send_count', '+', 1),
      }))
      .where('student_id', '=', id)
      .execute();
  }

  /** The current invitation of a school-registered student, locked. */
  async lockInvitation(scope: SchoolScope, id: string) {
    return this.db
      .selectFrom('account_invitations')
      .innerJoin(
        'school_student_registrations',
        'school_student_registrations.student_id',
        'account_invitations.user_id',
      )
      .select([
        'account_invitations.id',
        'account_invitations.status',
        'school_student_registrations.activation_last_sent_at',
      ])
      .where('account_invitations.user_id', '=', id)
      .where('school_student_registrations.organization_id', '=', scope.organizationId)
      .where('school_student_registrations.school_id', '=', scope.schoolId)
      .forUpdate('account_invitations')
      .executeTakeFirst();
  }

  async rotateInvitation(id: string, values: { tokenHash: string; expiresAt: Date }) {
    await this.db
      .updateTable('account_invitations')
      .set({ token_hash: values.tokenHash, expires_at: values.expiresAt, status: 'PENDING' })
      .where('user_id', '=', id)
      .where('status', '<>', 'ACCEPTED')
      .execute();
  }

  // --- the student's own consent ----------------------------------------------------------------

  async ownConsent(studentId: string) {
    return this.db
      .selectFrom('guardian_consents')
      .select(['status', 'given_at', 'guardian_name', 'guardian_relationship', 'organization_id'])
      .where('student_id', '=', studentId)
      .executeTakeFirst();
  }

  async lockOwnConsent(studentId: string) {
    return this.db
      .selectFrom('guardian_consents')
      .select(['status', 'organization_id'])
      .where('student_id', '=', studentId)
      .forUpdate()
      .executeTakeFirst();
  }

  async recordConsent(
    studentId: string,
    values: {
      guardianName: string;
      guardianRelationship: string;
      version: string;
      at: Date;
      ip: string | null;
      userAgent: string | null;
    },
  ): Promise<void> {
    await this.db
      .updateTable('guardian_consents')
      .set({
        status: 'GIVEN',
        given_at: values.at,
        given_by: studentId,
        guardian_name: values.guardianName,
        guardian_relationship: values.guardianRelationship,
        consent_version: values.version,
        given_ip: values.ip,
        given_user_agent: values.userAgent,
      })
      .where('student_id', '=', studentId)
      .where('status', '=', 'PENDING')
      .execute();
  }
}

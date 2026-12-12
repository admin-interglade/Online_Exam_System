import { type RawBuilder, sql } from 'kysely';

import type { DbExecutor } from '../../database/transaction.js';

import type { Criteria } from './level3.schemas.js';
import type {
  ActiveStatus,
  AdmitCardStatus,
  AllocationStatus,
  AttendanceStatus,
  ShortlistStatus,
} from './level3.tables.js';

/**
 * Data access for Level 3 (docs/level3-api.md). Dates and clock times are read as text
 * (`to_char`), so no driver conversion shifts them. Capacity is enforced by the service under the
 * row locks `lockVenue` and `lockSlot` take; counts are always counted, never stored.
 */

const DAY = sql`'YYYY-MM-DD'`;
const CLOCK = sql`'HH24:MI'`;

export interface ExamInfo {
  id: string;
  organization_id: string;
  category_id: string;
  title: string;
  status: string;
  level_sequence: number;
  level_name: string;
  exam_level_id: string;
  starts_at: Date | null;
  ends_at: Date | null;
  organization_name: string;
}

export interface ConfigRow {
  exam_id: string;
  level2_exam_id: string | null;
  criteria: Criteria;
  criteria_version: number;
  confirmation_opens_at: Date | null;
  confirmation_closes_at: Date | null;
  shortlist_published_at: Date | null;
  admit_cards_published_at: Date | null;
}

export interface CandidateRow {
  attempt_id: string;
  student_id: string;
  school_id: string | null;
  category_id: string | null;
  score: number;
  rank: number | null;
  percentile: number | null;
  qualified: boolean;
  evaluated_at: Date;
  published_at: Date;
}

export interface ShortlistRowIn {
  organizationId: string;
  examId: string;
  studentId: string;
  schoolId: string | null;
  attemptId: string;
  score: number;
  rank: number | null;
  percentile: number | null;
  qualification: 'QUALIFIED' | 'NOT_QUALIFIED';
  status: ShortlistStatus;
  criteriaVersion: number;
}

export interface ExistingShortlist {
  id: string;
  student_id: string;
  shortlist_status: ShortlistStatus;
  qualification_status: 'QUALIFIED' | 'NOT_QUALIFIED';
  level2_score: string | null;
  level2_rank: number | null;
  criteria_version: number;
  notified_version: number | null;
}

export interface ShortlistListRow {
  id: string;
  student_id: string;
  student_name: string;
  application_number: string;
  school_id: string | null;
  school_name: string | null;
  city: string | null;
  level2_score: string | null;
  level2_rank: number | null;
  level2_percentile: string | null;
  qualification_status: 'QUALIFIED' | 'NOT_QUALIFIED';
  shortlist_status: ShortlistStatus;
  criteria_version: number;
  allocation_id: string | null;
  roll_number: string | null;
}

export interface VenueRow {
  id: string;
  exam_id: string;
  organization_id: string;
  name: string;
  address: string;
  city: string;
  state: string;
  pincode: string;
  latitude: string | null;
  longitude: string | null;
  capacity: number;
  contact_person: string | null;
  contact_number: string | null;
  contact_email: string | null;
  status: ActiveStatus;
  allocated_count: number;
  slot_count: number;
  updated_at: Date;
}

export interface SlotRow {
  id: string;
  venue_id: string;
  exam_id: string;
  exam_date: string;
  reporting_time: string;
  start_time: string;
  end_time: string;
  capacity: number;
  status: ActiveStatus;
  allocated_count: number;
  venue_capacity: number;
  venue_status: ActiveStatus;
  updated_at: Date;
}

export interface AllocationRow {
  id: string;
  organization_id: string;
  exam_id: string;
  student_id: string;
  school_id: string | null;
  venue_id: string;
  slot_id: string;
  roll_number: string;
  allocation_status: AllocationStatus;
  attendance_status: AttendanceStatus;
  confirmed_at: Date | null;
  allocated_at: Date;
  student_name: string;
  school_name: string | null;
  school_city: string | null;
  venue_name: string;
  address: string;
  city: string;
  state: string;
  pincode: string;
  exam_date: string;
  reporting_time: string;
  start_time: string;
  end_time: string;
  exam_title: string;
  card_id: string | null;
  card_status: AdmitCardStatus | null;
}

export interface MovedAllocation {
  id: string;
  organization_id: string;
  exam_id: string;
  roll_number: string;
  student_id: string;
  school_id: string | null;
}

export interface CardRow {
  id: string;
  organization_id: string;
  exam_id: string;
  allocation_id: string;
  admit_card_number: string;
  document_version: number;
  status: AdmitCardStatus;
  generated_at: Date;
  published_at: Date | null;
}

export interface CardListRow extends CardRow {
  student_name: string;
  roll_number: string;
}

/** Everything the admit card PDF shows. */
export interface CardDocument extends CardRow {
  organization_display: string;
  exam_title: string;
  student_id: string;
  student_name: string;
  application_number: string;
  roll_number: string;
  school_name: string | null;
  venue_name: string;
  address: string;
  city: string;
  state: string;
  pincode: string;
  exam_date: string;
  reporting_time: string;
  start_time: string;
  end_time: string;
  allocation_status: AllocationStatus;
  attendance_status: AttendanceStatus;
  photo_storage_key: string | null;
  photo_content_type: string | null;
}

export interface PlanSlotRow {
  slot_id: string;
  venue_id: string;
  venue_name: string;
  city: string;
  state: string;
  exam_date: string;
  start_time: string;
  capacity: number;
  allocated: number;
  venue_capacity: number;
  venue_allocated: number;
}

export interface StudentRecipient {
  user_id: string;
  organization_id: string;
  school_id: string | null;
  full_name: string;
  email: string;
  school_name: string | null;
}

export interface SchoolAdminRecipient {
  user_id: string;
  email: string;
  name: string;
  school_name: string;
}

const APPLICATION_NUMBER = sql<string>`'APP-' || upper(substr(replace(sp.user_id::text, '-', ''), 1, 8))`;

const ALLOCATION_SELECT = sql`
  select a.id, a.organization_id, a.exam_id, a.student_id, a.school_id, a.venue_id, a.slot_id,
         a.roll_number, a.allocation_status, a.attendance_status, a.confirmed_at, a.allocated_at,
         sp.full_name as student_name, sch.name as school_name, sch.city as school_city,
         v.name as venue_name, v.address, v.city, v.state, v.pincode, e.title as exam_title,
         to_char(s.exam_date, ${DAY}) as exam_date,
         to_char(s.reporting_time, ${CLOCK}) as reporting_time,
         to_char(s.start_time, ${CLOCK}) as start_time, to_char(s.end_time, ${CLOCK}) as end_time,
         c.id as card_id, c.status as card_status
  from level3_allocations a
  join student_profiles sp on sp.user_id = a.student_id
  join exams e on e.id = a.exam_id
  left join schools sch on sch.id = a.school_id
  join level3_venues v on v.id = a.venue_id
  join level3_slots s on s.id = a.slot_id
  left join lateral (
    select id, status from level3_admit_cards
    where allocation_id = a.id order by document_version desc limit 1
  ) c on true`;

const escapeLike = (value: string) => `%${value.replace(/[\\%_]/g, '\\$&')}%`;

export class Level3Repository {
  constructor(private readonly db: DbExecutor) {}

  // ==========================================================================================
  // Exams and configuration
  // ==========================================================================================

  async exam(organizationId: string, examId: string): Promise<ExamInfo | undefined> {
    const result = await sql<ExamInfo>`
      select e.id, e.organization_id, e.category_id, e.title, e.status, l.sequence as level_sequence,
             l.name as level_name, e.exam_level_id, e.starts_at, e.ends_at,
             o.name as organization_name
      from exams e
      join exam_levels l on l.id = e.exam_level_id
      join organizations o on o.id = e.organization_id
      where e.id = ${examId} and e.organization_id = ${organizationId}`.execute(this.db);
    return result.rows[0];
  }

  /** The exam without an organization check (the student and public sides). */
  async examById(examId: string): Promise<ExamInfo | undefined> {
    const result = await sql<ExamInfo>`
      select e.id, e.organization_id, e.category_id, e.title, e.status, l.sequence as level_sequence,
             l.name as level_name, e.exam_level_id, e.starts_at, e.ends_at,
             o.name as organization_name
      from exams e
      join exam_levels l on l.id = e.exam_level_id
      join organizations o on o.id = e.organization_id
      where e.id = ${examId}`.execute(this.db);
    return result.rows[0];
  }

  async config(examId: string): Promise<ConfigRow | undefined> {
    const result = await sql<ConfigRow>`
      select exam_id, level2_exam_id, criteria, criteria_version, confirmation_opens_at,
             confirmation_closes_at, shortlist_published_at, admit_cards_published_at
      from level3_exam_config where exam_id = ${examId}`.execute(this.db);
    return result.rows[0];
  }

  /** Creates the row when missing; returns the stored config (locked for the transaction). */
  async lockConfig(organizationId: string, examId: string): Promise<ConfigRow> {
    await sql`
      insert into level3_exam_config (exam_id, organization_id) values (${examId}, ${organizationId})
      on conflict (exam_id) do nothing`.execute(this.db);
    const result = await sql<ConfigRow>`
      select exam_id, level2_exam_id, criteria, criteria_version, confirmation_opens_at,
             confirmation_closes_at, shortlist_published_at, admit_cards_published_at
      from level3_exam_config where exam_id = ${examId} for update`.execute(this.db);
    return result.rows[0] as ConfigRow;
  }

  async saveConfig(
    examId: string,
    values: {
      level2ExamId: string;
      criteria: Criteria;
      criteriaVersion: number;
      opensAt: Date | null;
      closesAt: Date | null;
      updatedBy: string | null;
    },
  ): Promise<void> {
    await sql`
      update level3_exam_config
      set level2_exam_id = ${values.level2ExamId},
          criteria = ${JSON.stringify(values.criteria)}::jsonb,
          criteria_version = ${values.criteriaVersion}, confirmation_opens_at = ${values.opensAt},
          confirmation_closes_at = ${values.closesAt}, updated_by = ${values.updatedBy}
      where exam_id = ${examId}`.execute(this.db);
  }

  async stampShortlistPublished(examId: string, at: Date): Promise<void> {
    await sql`update level3_exam_config set shortlist_published_at = ${at}
              where exam_id = ${examId}`.execute(this.db);
  }

  async stampCardsPublished(examId: string, at: Date): Promise<void> {
    await sql`update level3_exam_config set admit_cards_published_at = ${at}
              where exam_id = ${examId}`.execute(this.db);
  }

  // ==========================================================================================
  // Level 2 results
  // ==========================================================================================

  async level2Publication(
    level2ExamId: string,
  ): Promise<{ published: number; provisional: number }> {
    const result = await sql<{ published: string; provisional: string }>`
      select count(*) filter (where status = 'PUBLISHED') as published,
             count(*) filter (where status = 'PROVISIONAL') as provisional
      from results where exam_id = ${level2ExamId}`.execute(this.db);
    const row = result.rows[0];
    return { published: Number(row?.published ?? 0), provisional: Number(row?.provisional ?? 0) };
  }

  /** Every Level 2 candidate with a published result and an active, completed evaluation. */
  async level2Candidates(level2ExamId: string): Promise<CandidateRow[]> {
    const result = await sql<CandidateRow>`
      select ev.attempt_id, ev.student_id, sp.school_id, sp.category_id,
             ev.score::float8 as score, rk.overall_rank as rank, rk.percentile::float8 as percentile,
             (ev.qualification_status = 'QUALIFIED') as qualified, ev.evaluated_at,
             res.published_at
      from exam_evaluations ev
      join results res on res.attempt_id = ev.attempt_id and res.status = 'PUBLISHED'
      join student_profiles sp on sp.user_id = ev.student_id
      left join exam_rankings rk on rk.evaluation_id = ev.id
      where ev.exam_id = ${level2ExamId} and ev.is_active and ev.status = 'COMPLETED'
      order by rk.overall_rank nulls last, ev.score desc, ev.student_id`.execute(this.db);
    return result.rows;
  }

  async level2QualifiedFor(studentId: string, organizationId: string): Promise<boolean> {
    const result = await sql<{ found: boolean }>`
      select exists (
        select 1 from exam_evaluations ev
        join results res on res.attempt_id = ev.attempt_id and res.status = 'PUBLISHED'
        join exams e on e.id = ev.exam_id
        join exam_levels l on l.id = e.exam_level_id
        where ev.student_id = ${studentId} and ev.organization_id = ${organizationId}
          and ev.is_active and ev.status = 'COMPLETED' and ev.qualification_status = 'QUALIFIED'
          and l.sequence = 2) as found`.execute(this.db);
    return result.rows[0]?.found ?? false;
  }

  // ==========================================================================================
  // Shortlist
  // ==========================================================================================

  async shortlists(examId: string): Promise<ExistingShortlist[]> {
    const result = await sql<ExistingShortlist>`
      select id, student_id, shortlist_status, qualification_status, level2_score,
             level2_rank, criteria_version, notified_version
      from level3_shortlists where exam_id = ${examId}`.execute(this.db);
    return result.rows;
  }

  async upsertShortlists(rows: readonly ShortlistRowIn[]): Promise<void> {
    for (let index = 0; index < rows.length; index += 400) {
      const chunk = rows.slice(index, index + 400);
      await this.db
        .insertInto('level3_shortlists')
        .values(
          chunk.map((row) => ({
            organization_id: row.organizationId,
            exam_id: row.examId,
            student_id: row.studentId,
            school_id: row.schoolId,
            source_level2_attempt_id: row.attemptId,
            level2_score: row.score,
            level2_rank: row.rank,
            level2_percentile: row.percentile,
            qualification_status: row.qualification,
            shortlist_status: row.status,
            criteria_version: row.criteriaVersion,
          })),
        )
        .onConflict((conflict) =>
          conflict.columns(['exam_id', 'student_id']).doUpdateSet((eb) => ({
            school_id: eb.ref('excluded.school_id'),
            source_level2_attempt_id: eb.ref('excluded.source_level2_attempt_id'),
            level2_score: eb.ref('excluded.level2_score'),
            level2_rank: eb.ref('excluded.level2_rank'),
            level2_percentile: eb.ref('excluded.level2_percentile'),
            qualification_status: eb.ref('excluded.qualification_status'),
            shortlist_status: eb.ref('excluded.shortlist_status'),
            criteria_version: eb.ref('excluded.criteria_version'),
          })),
        )
        .execute();
    }
  }

  async studentsWithActiveAllocation(examId: string): Promise<Set<string>> {
    const result = await sql<{ student_id: string }>`
      select student_id from level3_allocations
      where exam_id = ${examId} and allocation_status = 'ACTIVE'`.execute(this.db);
    return new Set(result.rows.map((row) => row.student_id));
  }

  async shortlistCounts(examId: string, schoolId: string | null) {
    const result = await sql<{ shortlisted: string; not_shortlisted: string; qualified: string }>`
      select count(*) filter (where shortlist_status = 'SHORTLISTED') as shortlisted,
             count(*) filter (where shortlist_status = 'NOT_SHORTLISTED') as not_shortlisted,
             count(*) filter (where qualification_status = 'QUALIFIED') as qualified,
             count(*) as candidates
      from level3_shortlists
      where exam_id = ${examId} ${schoolId ? sql`and school_id = ${schoolId}` : sql``}`.execute(
      this.db,
    );
    const row = result.rows[0];
    return {
      shortlisted: Number(row?.shortlisted ?? 0),
      notShortlisted: Number(row?.not_shortlisted ?? 0),
      qualified: Number(row?.qualified ?? 0),
    };
  }

  async listShortlist(
    examId: string,
    filter: {
      schoolId: string | null;
      search?: string | undefined;
      city?: string | undefined;
      status?: ShortlistStatus | undefined;
      qualification?: string | undefined;
      sort: string;
      limit: number;
      offset: number;
    },
  ): Promise<{ rows: ShortlistListRow[]; total: number }> {
    const conditions: RawBuilder<unknown>[] = [sql`l.exam_id = ${examId}`];
    if (filter.schoolId) conditions.push(sql`l.school_id = ${filter.schoolId}`);
    if (filter.status) conditions.push(sql`l.shortlist_status = ${filter.status}`);
    if (filter.qualification) {
      conditions.push(sql`l.qualification_status = ${filter.qualification}`);
    }
    if (filter.city) conditions.push(sql`lower(sch.city) = lower(${filter.city})`);
    if (filter.search) {
      const pattern = escapeLike(filter.search);
      conditions.push(sql`(sp.full_name ilike ${pattern} or ${APPLICATION_NUMBER} ilike ${pattern}
        or sch.name ilike ${pattern} or al.roll_number ilike ${pattern})`);
    }
    const where = sql.join(conditions, sql` and `);
    const order =
      filter.sort === '-rank'
        ? sql`l.level2_rank desc nulls last`
        : filter.sort === 'score'
          ? sql`l.level2_score asc nulls last`
          : filter.sort === '-score'
            ? sql`l.level2_score desc nulls last`
            : filter.sort === 'name'
              ? sql`sp.full_name asc`
              : sql`l.level2_rank asc nulls last`;
    const from = sql`
      from level3_shortlists l
      join student_profiles sp on sp.user_id = l.student_id
      left join schools sch on sch.id = l.school_id
      left join level3_allocations al
        on al.exam_id = l.exam_id and al.student_id = l.student_id and al.allocation_status = 'ACTIVE'
      where ${where}`;
    const total = await sql<{ count: string }>`select count(*) as count ${from}`.execute(this.db);
    const rows = await sql<ShortlistListRow>`
      select l.id, l.student_id, sp.full_name as student_name,
             ${APPLICATION_NUMBER} as application_number, l.school_id, sch.name as school_name,
             sch.city, l.level2_score, l.level2_rank, l.level2_percentile, l.qualification_status,
             l.shortlist_status, l.criteria_version, al.id as allocation_id, al.roll_number
      ${from} order by ${order}, l.student_id limit ${filter.limit} offset ${filter.offset}`.execute(
      this.db,
    );
    return { rows: rows.rows, total: Number(total.rows[0]?.count ?? 0) };
  }

  async shortlistedStudents(examId: string, studentIds?: readonly string[]) {
    const result = await sql<{
      shortlist_id: string;
      student_id: string;
      school_id: string | null;
      rank: number | null;
      city: string | null;
      state: string | null;
      address: string;
    }>`
      select l.id as shortlist_id, l.student_id, l.school_id, l.level2_rank as rank,
             sch.city, sch.state, sp.address
      from level3_shortlists l
      join student_profiles sp on sp.user_id = l.student_id
      left join schools sch on sch.id = l.school_id
      where l.exam_id = ${examId} and l.shortlist_status = 'SHORTLISTED'
        and not exists (
          select 1 from level3_allocations a
          where a.exam_id = l.exam_id and a.student_id = l.student_id
            and a.allocation_status = 'ACTIVE')
        ${studentIds && studentIds.length > 0 ? sql`and l.student_id in (${sql.join(studentIds)})` : sql``}
      order by l.level2_rank nulls last, l.student_id`.execute(this.db);
    return result.rows;
  }

  async shortlistOf(examId: string, studentId: string) {
    const result = await sql<{
      id: string;
      shortlist_status: ShortlistStatus;
      qualification_status: 'QUALIFIED' | 'NOT_QUALIFIED';
      school_id: string | null;
    }>`select id, shortlist_status, qualification_status, school_id from level3_shortlists
       where exam_id = ${examId} and student_id = ${studentId}`.execute(this.db);
    return result.rows[0];
  }

  /** The student's most recent shortlist row of any exam, with that exam's configuration. */
  async shortlistForStudent(studentId: string) {
    const result = await sql<{
      exam_id: string;
      shortlist_status: ShortlistStatus;
      qualification_status: 'QUALIFIED' | 'NOT_QUALIFIED';
      shortlist_published_at: Date | null;
      confirmation_opens_at: Date | null;
      confirmation_closes_at: Date | null;
      admit_cards_published_at: Date | null;
    }>`
      select l.exam_id, l.shortlist_status, l.qualification_status, c.shortlist_published_at,
             c.confirmation_opens_at, c.confirmation_closes_at, c.admit_cards_published_at
      from level3_shortlists l
      left join level3_exam_config c on c.exam_id = l.exam_id
      where l.student_id = ${studentId}
      order by l.created_at desc limit 1`.execute(this.db);
    return result.rows[0];
  }

  /** The shortlisted students whose notification for this criteria version is not sent. */
  async unnotifiedShortlisted(examId: string, version: number) {
    const result = await sql<{ id: string; student_id: string }>`
      select id, student_id from level3_shortlists
      where exam_id = ${examId} and shortlist_status = 'SHORTLISTED'
        and (notified_version is null or notified_version < ${version})`.execute(this.db);
    return result.rows;
  }

  async markNotified(ids: readonly string[], version: number): Promise<void> {
    if (ids.length === 0) return;
    await sql`update level3_shortlists set notified_version = ${version}
              where id in (${sql.join(ids)})`.execute(this.db);
  }

  // ==========================================================================================
  // Venues and slots
  // ==========================================================================================

  private venueSelect(where: RawBuilder<unknown>) {
    return sql<VenueRow>`
      select v.id, v.exam_id, v.organization_id, v.name, v.address, v.city, v.state, v.pincode,
             v.latitude::float8::text as latitude, v.longitude::float8::text as longitude,
             v.capacity, v.contact_person, v.contact_number, v.contact_email, v.status,
             (select count(*)::int from level3_allocations a
               where a.venue_id = v.id and a.allocation_status = 'ACTIVE') as allocated_count,
             (select count(*)::int from level3_slots s where s.venue_id = v.id) as slot_count,
             v.updated_at
      from level3_venues v where ${where}
      order by v.name, v.id`;
  }

  async venues(examId: string): Promise<VenueRow[]> {
    return (await this.venueSelect(sql`v.exam_id = ${examId}`).execute(this.db)).rows;
  }

  async venue(organizationId: string, venueId: string): Promise<VenueRow | undefined> {
    return (
      await this.venueSelect(
        sql`v.id = ${venueId} and v.organization_id = ${organizationId}`,
      ).execute(this.db)
    ).rows[0];
  }

  async lockVenue(
    venueId: string,
  ): Promise<{ id: string; capacity: number; status: ActiveStatus }> {
    const result = await sql<{ id: string; capacity: number; status: ActiveStatus }>`
      select id, capacity, status from level3_venues where id = ${venueId} for update`.execute(
      this.db,
    );
    return result.rows[0] as { id: string; capacity: number; status: ActiveStatus };
  }

  async insertVenue(values: {
    organizationId: string;
    examId: string;
    name: string;
    address: string;
    city: string;
    state: string;
    pincode: string;
    latitude: number | null;
    longitude: number | null;
    capacity: number;
    contactPerson: string | null;
    contactNumber: string | null;
    contactEmail: string | null;
    createdBy: string | null;
  }): Promise<string> {
    const row = await this.db
      .insertInto('level3_venues')
      .values({
        organization_id: values.organizationId,
        exam_id: values.examId,
        name: values.name,
        address: values.address,
        city: values.city,
        state: values.state,
        pincode: values.pincode,
        latitude: values.latitude,
        longitude: values.longitude,
        capacity: values.capacity,
        contact_person: values.contactPerson,
        contact_number: values.contactNumber,
        contact_email: values.contactEmail,
        created_by: values.createdBy,
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    return row.id;
  }

  async updateVenue(venueId: string, set: Record<string, unknown>): Promise<void> {
    if (Object.keys(set).length === 0) return;
    await this.db
      .updateTable('level3_venues')
      .set(set as never)
      .where('id', '=', venueId)
      .execute();
  }

  async venueHasAllocations(venueId: string): Promise<boolean> {
    const result = await sql<{ found: boolean }>`
      select exists (select 1 from level3_allocations where venue_id = ${venueId}) as found`.execute(
      this.db,
    );
    return result.rows[0]?.found ?? false;
  }

  async deleteVenue(venueId: string): Promise<void> {
    await sql`delete from level3_slots where venue_id = ${venueId}`.execute(this.db);
    await sql`delete from level3_venues where id = ${venueId}`.execute(this.db);
  }

  private slotSelect(where: RawBuilder<unknown>) {
    return sql<SlotRow>`
      select s.id, s.venue_id, v.exam_id, to_char(s.exam_date, ${DAY}) as exam_date,
             to_char(s.reporting_time, ${CLOCK}) as reporting_time,
             to_char(s.start_time, ${CLOCK}) as start_time, to_char(s.end_time, ${CLOCK}) as end_time,
             s.capacity, s.status, v.capacity as venue_capacity, v.status as venue_status,
             (select count(*)::int from level3_allocations a
               where a.slot_id = s.id and a.allocation_status = 'ACTIVE') as allocated_count,
             s.updated_at
      from level3_slots s join level3_venues v on v.id = s.venue_id
      where ${where}
      order by s.exam_date, s.start_time, s.id`;
  }

  async slots(venueId: string): Promise<SlotRow[]> {
    return (await this.slotSelect(sql`s.venue_id = ${venueId}`).execute(this.db)).rows;
  }

  async slot(venueId: string, slotId: string): Promise<SlotRow | undefined> {
    return (
      await this.slotSelect(sql`s.id = ${slotId} and s.venue_id = ${venueId}`).execute(this.db)
    ).rows[0];
  }

  async slotById(slotId: string): Promise<SlotRow | undefined> {
    return (await this.slotSelect(sql`s.id = ${slotId}`).execute(this.db)).rows[0];
  }

  async lockSlot(slotId: string): Promise<{ id: string; capacity: number; status: ActiveStatus }> {
    const result = await sql<{ id: string; capacity: number; status: ActiveStatus }>`
      select id, capacity, status from level3_slots where id = ${slotId} for update`.execute(
      this.db,
    );
    return result.rows[0] as { id: string; capacity: number; status: ActiveStatus };
  }

  async slotAllocatedCount(slotId: string): Promise<number> {
    const result = await sql<{ count: number }>`
      select count(*)::int as count from level3_allocations
      where slot_id = ${slotId} and allocation_status = 'ACTIVE'`.execute(this.db);
    return result.rows[0]?.count ?? 0;
  }

  async venueAllocatedCount(venueId: string): Promise<number> {
    const result = await sql<{ count: number }>`
      select count(*)::int as count from level3_allocations
      where venue_id = ${venueId} and allocation_status = 'ACTIVE'`.execute(this.db);
    return result.rows[0]?.count ?? 0;
  }

  /** The other active slots of a venue, for the overlap check. */
  async otherSlots(venueId: string, excludeSlotId: string | null) {
    const result = await sql<{
      id: string;
      exam_date: string;
      start_time: string;
      end_time: string;
    }>`
      select id, to_char(exam_date, ${DAY}) as exam_date,
             to_char(start_time, ${CLOCK}) as start_time, to_char(end_time, ${CLOCK}) as end_time
      from level3_slots
      where venue_id = ${venueId} and status = 'ACTIVE'
        ${excludeSlotId ? sql`and id <> ${excludeSlotId}` : sql``}`.execute(this.db);
    return result.rows;
  }

  async insertSlot(
    venueId: string,
    values: {
      examDate: string;
      reportingTime: string;
      startTime: string;
      endTime: string;
      capacity: number;
    },
  ): Promise<string> {
    const result = await sql<{ id: string }>`
      insert into level3_slots (venue_id, exam_date, reporting_time, start_time, end_time, capacity)
      values (${venueId}, ${values.examDate}::date, ${values.reportingTime}::time,
              ${values.startTime}::time, ${values.endTime}::time, ${values.capacity})
      returning id`.execute(this.db);
    return (result.rows[0] as { id: string }).id;
  }

  async updateSlot(
    slotId: string,
    values: {
      examDate: string;
      reportingTime: string;
      startTime: string;
      endTime: string;
      capacity: number;
      status: ActiveStatus;
    },
  ): Promise<void> {
    await sql`
      update level3_slots
      set exam_date = ${values.examDate}::date, reporting_time = ${values.reportingTime}::time,
          start_time = ${values.startTime}::time, end_time = ${values.endTime}::time,
          capacity = ${values.capacity}, status = ${values.status}
      where id = ${slotId}`.execute(this.db);
  }

  async slotHasAllocations(slotId: string): Promise<boolean> {
    const result = await sql<{ found: boolean }>`
      select exists (select 1 from level3_allocations where slot_id = ${slotId}) as found`.execute(
      this.db,
    );
    return result.rows[0]?.found ?? false;
  }

  async deleteSlot(slotId: string): Promise<void> {
    await sql`delete from level3_slots where id = ${slotId}`.execute(this.db);
  }

  /** Slots (with live counts) the automatic allocation may use. */
  async planSlots(examId: string, venueIds: readonly string[]): Promise<PlanSlotRow[]> {
    const result = await sql<PlanSlotRow>`
      select s.id as slot_id, v.id as venue_id, v.name as venue_name, v.city, v.state,
             to_char(s.exam_date, ${DAY}) as exam_date, to_char(s.start_time, ${CLOCK}) as start_time,
             s.capacity, v.capacity as venue_capacity,
             (select count(*)::int from level3_allocations a
               where a.slot_id = s.id and a.allocation_status = 'ACTIVE') as allocated,
             (select count(*)::int from level3_allocations a
               where a.venue_id = v.id and a.allocation_status = 'ACTIVE') as venue_allocated
      from level3_slots s join level3_venues v on v.id = s.venue_id
      where v.exam_id = ${examId} and v.status = 'ACTIVE' and s.status = 'ACTIVE'
        ${venueIds.length > 0 ? sql`and v.id in (${sql.join(venueIds)})` : sql``}
      order by s.exam_date, s.start_time, v.name`.execute(this.db);
    return result.rows;
  }

  async slotSchools(
    slotIds: readonly string[],
  ): Promise<{ slot_id: string; school_id: string; n: number }[]> {
    if (slotIds.length === 0) return [];
    const result = await sql<{ slot_id: string; school_id: string; n: number }>`
      select slot_id, school_id, count(*)::int as n from level3_allocations
      where slot_id in (${sql.join(slotIds)}) and allocation_status = 'ACTIVE'
        and school_id is not null
      group by slot_id, school_id`.execute(this.db);
    return result.rows;
  }

  // ==========================================================================================
  // Allocations
  // ==========================================================================================

  async nextRollSequence(examId: string): Promise<number> {
    const result = await sql<{ last_value: number }>`
      insert into level3_roll_sequences (exam_id, last_value) values (${examId}, 1)
      on conflict (exam_id) do update set last_value = level3_roll_sequences.last_value + 1
      returning last_value`.execute(this.db);
    return (result.rows[0] as { last_value: number }).last_value;
  }

  async insertAllocation(values: {
    organizationId: string;
    examId: string;
    studentId: string;
    shortlistId: string | null;
    schoolId: string | null;
    venueId: string;
    slotId: string;
    rollNumber: string;
    allocatedBy: string | null;
    via: 'ADMIN' | 'AUTO';
  }): Promise<string> {
    const row = await this.db
      .insertInto('level3_allocations')
      .values({
        organization_id: values.organizationId,
        exam_id: values.examId,
        student_id: values.studentId,
        shortlist_id: values.shortlistId,
        school_id: values.schoolId,
        venue_id: values.venueId,
        slot_id: values.slotId,
        roll_number: values.rollNumber,
        allocated_by: values.allocatedBy,
        allocated_via: values.via,
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    return row.id;
  }

  async insertHistory(values: {
    allocationId: string;
    action: 'ALLOCATED' | 'REALLOCATED' | 'CANCELLED';
    previousVenueId: string | null;
    previousSlotId: string | null;
    newVenueId: string | null;
    newSlotId: string | null;
    reason: string | null;
    changedBy: string | null;
  }): Promise<void> {
    await this.db
      .insertInto('level3_allocation_history')
      .values({
        allocation_id: values.allocationId,
        action: values.action,
        previous_venue_id: values.previousVenueId,
        previous_slot_id: values.previousSlotId,
        new_venue_id: values.newVenueId,
        new_slot_id: values.newSlotId,
        reason: values.reason,
        changed_by: values.changedBy,
      })
      .execute();
  }

  async allocation(id: string): Promise<AllocationRow | undefined> {
    const result = await sql<AllocationRow>`${ALLOCATION_SELECT} where a.id = ${id}`.execute(
      this.db,
    );
    return result.rows[0];
  }

  async lockAllocation(id: string) {
    const result = await sql<{
      id: string;
      allocation_status: AllocationStatus;
      venue_id: string;
      slot_id: string;
      student_id: string;
      exam_id: string;
      organization_id: string;
    }>`
      select id, allocation_status, venue_id, slot_id, student_id, exam_id, organization_id
      from level3_allocations where id = ${id} for update`.execute(this.db);
    return result.rows[0];
  }

  async activeAllocationOf(examId: string, studentId: string): Promise<AllocationRow | undefined> {
    const result = await sql<AllocationRow>`
      ${ALLOCATION_SELECT}
      where a.exam_id = ${examId} and a.student_id = ${studentId}
        and a.allocation_status = 'ACTIVE'`.execute(this.db);
    return result.rows[0];
  }

  /** The student's latest active allocation of any Level 3 exam. */
  async activeAllocationForStudent(studentId: string): Promise<AllocationRow | undefined> {
    const result = await sql<AllocationRow>`
      ${ALLOCATION_SELECT}
      where a.student_id = ${studentId} and a.allocation_status = 'ACTIVE'
      order by a.allocated_at desc limit 1`.execute(this.db);
    return result.rows[0];
  }

  async activeAllocationsOfVenue(venueId: string) {
    const result = await sql<MovedAllocation>`
      select id, organization_id, exam_id, roll_number, student_id, school_id
      from level3_allocations where venue_id = ${venueId} and allocation_status = 'ACTIVE'
      order by roll_number for update`.execute(this.db);
    return result.rows;
  }

  async activeAllocationsOfSlot(slotId: string) {
    const result = await sql<MovedAllocation>`
      select id, organization_id, exam_id, roll_number, student_id, school_id
      from level3_allocations where slot_id = ${slotId} and allocation_status = 'ACTIVE'
      order by roll_number for update`.execute(this.db);
    return result.rows;
  }

  async resetAttendance(id: string): Promise<void> {
    await sql`update level3_allocations set attendance_status = 'PENDING', confirmed_at = null
              where id = ${id}`.execute(this.db);
  }

  async moveAllocation(id: string, venueId: string, slotId: string): Promise<void> {
    await sql`update level3_allocations
              set venue_id = ${venueId}, slot_id = ${slotId}, attendance_status = 'PENDING',
                  confirmed_at = null
              where id = ${id}`.execute(this.db);
  }

  async cancelAllocationRow(id: string, reason: string, at: Date): Promise<void> {
    await sql`update level3_allocations
              set allocation_status = 'CANCELLED', cancelled_at = ${at}, cancel_reason = ${reason}
              where id = ${id}`.execute(this.db);
  }

  async confirmAttendance(id: string, at: Date): Promise<void> {
    await sql`update level3_allocations
              set attendance_status = 'CONFIRMED', confirmed_at = ${at}
              where id = ${id}`.execute(this.db);
  }

  async listAllocations(
    examId: string,
    filter: {
      schoolId: string | null;
      venueId?: string | undefined;
      slotId?: string | undefined;
      search?: string | undefined;
      attendanceStatus?: string | undefined;
      admitCardStatus?: string | undefined;
      limit: number;
      offset: number;
    },
  ): Promise<{ rows: AllocationRow[]; total: number; confirmed: number }> {
    const conditions: RawBuilder<unknown>[] = [
      sql`a.exam_id = ${examId}`,
      sql`a.allocation_status = 'ACTIVE'`,
    ];
    if (filter.schoolId) conditions.push(sql`a.school_id = ${filter.schoolId}`);
    if (filter.venueId) conditions.push(sql`a.venue_id = ${filter.venueId}`);
    if (filter.slotId) conditions.push(sql`a.slot_id = ${filter.slotId}`);
    if (filter.attendanceStatus) {
      conditions.push(sql`a.attendance_status = ${filter.attendanceStatus}`);
    }
    if (filter.admitCardStatus === 'NONE') conditions.push(sql`c.status is null`);
    else if (filter.admitCardStatus) conditions.push(sql`c.status = ${filter.admitCardStatus}`);
    if (filter.search) {
      const pattern = escapeLike(filter.search);
      conditions.push(sql`(sp.full_name ilike ${pattern} or a.roll_number ilike ${pattern}
        or sch.name ilike ${pattern} or v.name ilike ${pattern})`);
    }
    const where = sql.join(conditions, sql` and `);
    const base = sql`
      from level3_allocations a
      join student_profiles sp on sp.user_id = a.student_id
      left join schools sch on sch.id = a.school_id
      join level3_venues v on v.id = a.venue_id
      left join lateral (
        select id, status from level3_admit_cards
        where allocation_id = a.id order by document_version desc limit 1
      ) c on true
      where ${where}`;
    const counts = await sql<{ total: string; confirmed: string }>`
      select count(*) as total,
             count(*) filter (where a.attendance_status = 'CONFIRMED') as confirmed
      ${base}`.execute(this.db);
    const rows = await sql<AllocationRow>`
      ${ALLOCATION_SELECT}
      where a.id in (
        select a.id ${base}
        order by a.roll_number limit ${filter.limit} offset ${filter.offset})
      order by a.roll_number`.execute(this.db);
    return {
      rows: rows.rows,
      total: Number(counts.rows[0]?.total ?? 0),
      confirmed: Number(counts.rows[0]?.confirmed ?? 0),
    };
  }

  async history(allocationId: string) {
    const result = await sql<{
      action: 'ALLOCATED' | 'REALLOCATED' | 'CANCELLED';
      previous_venue: string | null;
      previous_slot: string | null;
      new_venue: string | null;
      new_slot: string | null;
      reason: string | null;
      changed_by: string | null;
      changed_at: Date;
    }>`
      select h.action, pv.name as previous_venue, nv.name as new_venue,
             case when ps.id is null then null else
               to_char(ps.exam_date, ${DAY}) || ' ' || to_char(ps.start_time, ${CLOCK}) end
               as previous_slot,
             case when ns.id is null then null else
               to_char(ns.exam_date, ${DAY}) || ' ' || to_char(ns.start_time, ${CLOCK}) end
               as new_slot,
             h.reason, coalesce(u.display_name, u.email) as changed_by, h.changed_at
      from level3_allocation_history h
      left join level3_venues pv on pv.id = h.previous_venue_id
      left join level3_venues nv on nv.id = h.new_venue_id
      left join level3_slots ps on ps.id = h.previous_slot_id
      left join level3_slots ns on ns.id = h.new_slot_id
      left join users u on u.id = h.changed_by
      where h.allocation_id = ${allocationId}
      order by h.changed_at, h.id`.execute(this.db);
    return result.rows;
  }

  async allocationsForExam(examId: string, ids: readonly string[]): Promise<AllocationRow[]> {
    const result = await sql<AllocationRow>`
      ${ALLOCATION_SELECT}
      where a.exam_id = ${examId} and a.allocation_status = 'ACTIVE'
        ${ids.length > 0 ? sql`and a.id in (${sql.join(ids)})` : sql``}
      order by a.roll_number`.execute(this.db);
    return result.rows;
  }

  // ==========================================================================================
  // Admit cards
  // ==========================================================================================

  async currentCard(allocationId: string): Promise<CardRow | undefined> {
    const result = await sql<CardRow>`
      select id, organization_id, exam_id, allocation_id, admit_card_number, document_version,
             status, generated_at, published_at
      from level3_admit_cards
      where allocation_id = ${allocationId} and status in ('GENERATED', 'PUBLISHED')
      order by document_version desc limit 1`.execute(this.db);
    return result.rows[0];
  }

  async latestVersion(allocationId: string): Promise<number> {
    const result = await sql<{ v: number | null }>`
      select max(document_version) as v from level3_admit_cards
      where allocation_id = ${allocationId}`.execute(this.db);
    return result.rows[0]?.v ?? 0;
  }

  async insertCard(values: {
    organizationId: string;
    examId: string;
    allocationId: string;
    number: string;
    version: number;
    status: AdmitCardStatus;
    publishedAt: Date | null;
    reissuedAt: Date | null;
  }): Promise<string> {
    const row = await this.db
      .insertInto('level3_admit_cards')
      .values({
        organization_id: values.organizationId,
        exam_id: values.examId,
        allocation_id: values.allocationId,
        admit_card_number: values.number,
        document_version: values.version,
        status: values.status,
        published_at: values.publishedAt,
        reissued_at: values.reissuedAt,
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    return row.id;
  }

  /** Retires the current card(s) of an allocation; says whether one of them was published. */
  async retireCards(
    allocationId: string,
    to: 'SUPERSEDED' | 'CANCELLED',
    at: Date,
  ): Promise<{ wasPublished: boolean; any: boolean }> {
    const before = await sql<{ id: string; status: AdmitCardStatus }>`
      select id, status from level3_admit_cards
      where allocation_id = ${allocationId} and status in ('GENERATED', 'PUBLISHED')
      for update`.execute(this.db);
    if (before.rows.length === 0) return { any: false, wasPublished: false };
    await sql`update level3_admit_cards set status = ${to}, superseded_at = ${at}
              where allocation_id = ${allocationId} and status in ('GENERATED', 'PUBLISHED')`.execute(
      this.db,
    );
    return { any: true, wasPublished: before.rows.some((row) => row.status === 'PUBLISHED') };
  }

  async publishCards(examId: string, at: Date): Promise<{ id: string; allocation_id: string }[]> {
    const result = await sql<{ id: string; allocation_id: string }>`
      update level3_admit_cards set status = 'PUBLISHED', published_at = ${at}
      where exam_id = ${examId} and status = 'GENERATED'
      returning id, allocation_id`.execute(this.db);
    return result.rows;
  }

  async listCards(
    examId: string,
    filter: {
      schoolId: string | null;
      status?: string | undefined;
      search?: string | undefined;
      limit: number;
      offset: number;
    },
  ): Promise<{ rows: CardListRow[]; total: number }> {
    const conditions: RawBuilder<unknown>[] = [sql`c.exam_id = ${examId}`];
    if (filter.schoolId) conditions.push(sql`a.school_id = ${filter.schoolId}`);
    if (filter.status) conditions.push(sql`c.status = ${filter.status}`);
    if (filter.search) {
      const pattern = escapeLike(filter.search);
      conditions.push(
        sql`(sp.full_name ilike ${pattern} or a.roll_number ilike ${pattern}
          or c.admit_card_number ilike ${pattern})`,
      );
    }
    const base = sql`
      from level3_admit_cards c
      join level3_allocations a on a.id = c.allocation_id
      join student_profiles sp on sp.user_id = a.student_id
      where ${sql.join(conditions, sql` and `)}`;
    const total = await sql<{ count: string }>`select count(*) as count ${base}`.execute(this.db);
    const rows = await sql<CardListRow>`
      select c.id, c.organization_id, c.exam_id, c.allocation_id, c.admit_card_number,
             c.document_version, c.status, c.generated_at, c.published_at,
             sp.full_name as student_name, a.roll_number
      ${base} order by a.roll_number, c.document_version desc
      limit ${filter.limit} offset ${filter.offset}`.execute(this.db);
    return { rows: rows.rows, total: Number(total.rows[0]?.count ?? 0) };
  }

  async cardDocument(where: RawBuilder<unknown>): Promise<CardDocument | undefined> {
    const result = await sql<CardDocument>`
      select c.id, c.organization_id, c.exam_id, c.allocation_id, c.admit_card_number,
             c.document_version, c.status, c.generated_at, c.published_at,
             o.name as organization_display, e.title as exam_title, a.student_id,
             sp.full_name as student_name, ${APPLICATION_NUMBER} as application_number,
             a.roll_number, sch.name as school_name, v.name as venue_name, v.address, v.city,
             v.state, v.pincode, to_char(s.exam_date, ${DAY}) as exam_date,
             to_char(s.reporting_time, ${CLOCK}) as reporting_time,
             to_char(s.start_time, ${CLOCK}) as start_time, to_char(s.end_time, ${CLOCK}) as end_time,
             a.allocation_status, a.attendance_status, sp.photo_storage_key, sp.photo_content_type
      from level3_admit_cards c
      join level3_allocations a on a.id = c.allocation_id
      join exams e on e.id = c.exam_id
      join organizations o on o.id = c.organization_id
      join student_profiles sp on sp.user_id = a.student_id
      left join schools sch on sch.id = a.school_id
      join level3_venues v on v.id = a.venue_id
      join level3_slots s on s.id = a.slot_id
      where ${where}`.execute(this.db);
    return result.rows[0];
  }

  async logVerification(cardId: string | null, result: string, ip: string | null): Promise<void> {
    await this.db
      .insertInto('level3_admit_card_verifications')
      .values({ admit_card_id: cardId, result, ip })
      .execute();
  }

  // ==========================================================================================
  // People
  // ==========================================================================================

  async student(userId: string): Promise<StudentRecipient | undefined> {
    const result = await sql<StudentRecipient>`
      select sp.user_id, sp.organization_id, sp.school_id, sp.full_name, u.email,
             sch.name as school_name
      from student_profiles sp
      join users u on u.id = sp.user_id
      left join schools sch on sch.id = sp.school_id
      where sp.user_id = ${userId}`.execute(this.db);
    return result.rows[0];
  }

  async schoolAdmins(schoolId: string): Promise<SchoolAdminRecipient[]> {
    const result = await sql<SchoolAdminRecipient>`
      select u.id as user_id, u.email, coalesce(u.display_name, u.email) as name,
             sch.name as school_name
      from users u
      join user_roles r on r.user_id = u.id and r.role_code = 'SCHOOL_ADMIN'
      join schools sch on sch.id = u.school_id
      where u.school_id = ${schoolId} and u.status = 'ACTIVE'`.execute(this.db);
    return result.rows;
  }
}

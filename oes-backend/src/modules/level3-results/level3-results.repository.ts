import { randomBytes } from 'node:crypto';

import { type RawBuilder, sql } from 'kysely';

import type { DbExecutor } from '../../database/transaction.js';

import type {
  AttendanceMethod,
  AttendanceStatus,
  CertificateRule,
  CertificateType,
  FinalResult,
  ImportError,
  ImportRow,
  ImportStatus,
  LeaderboardVisibility,
  PendingPolicy,
  RankingStatus,
  ResultRowStatus,
  TieBreaker,
  WinnerType,
} from './level3-results.tables.js';

/**
 * Data access for Level 3 attendance, results, ranking and certificates
 * (docs/level3-results-api.md). Numbers come back as JS numbers (`::float8`), dates and clock
 * times as text (`to_char`). Services own the transactions; every method takes an executor.
 */
const DAY = sql`'YYYY-MM-DD'`;
const CLOCK = sql`'HH24:MI'`;
const APPLICATION = sql`'APP-' || upper(substr(replace(sp.user_id::text, '-', ''), 1, 8))`;
const escapeLike = (value: string) => `%${value.replace(/[\\%_]/g, '\\$&')}%`;
const CHUNK = 500;

export interface Scope {
  readonly venueId?: string | null | undefined;
  readonly slotId?: string | null | undefined;
  readonly schoolId?: string | null | undefined;
}

export interface ConfigRow {
  exam_id: string;
  organization_id: string;
  maximum_marks: number | null;
  qualifying_percentage: number | null;
  result_entry_opens_at: Date | null;
  result_entry_closes_at: Date | null;
  tie_breaker: TieBreaker;
  winner_count: number;
  runner_up_count: number;
  pending_attendance_policy: PendingPolicy;
  leaderboard_visibility: LeaderboardVisibility;
  allow_partial_import: boolean;
  certificate_types: CertificateRule;
  ranking_status: RankingStatus;
  ranking_version: number;
  ranking_calculated_at: Date | null;
  results_finalized_at: Date | null;
  results_published_at: Date | null;
}

export interface ExamMarks {
  total_marks: number;
  pass_marks: number | null;
}

export interface AttendanceRecord {
  id: string;
  organization_id: string;
  exam_id: string;
  allocation_id: string;
  student_id: string;
  status: AttendanceStatus;
  attendance_method: AttendanceMethod | null;
  check_in_time: Date | null;
  finalized_at: Date | null;
  student_name: string;
  roll_number: string;
  school_name: string | null;
  school_id: string | null;
  venue_id: string;
  slot_id: string;
}

export interface AttendanceListRow {
  allocation_id: string;
  student_id: string;
  roll_number: string;
  student_name: string;
  application_number: string;
  school_name: string | null;
  venue_name: string;
  exam_date: string;
  slot_id: string;
  start_time: string;
  end_time: string;
  attendance_status: AttendanceStatus;
  check_in_time: Date | null;
  method: AttendanceMethod | null;
  finalized: boolean;
}

export interface ScopeSlot {
  slot_id: string;
  exam_date: string;
  end_time: string;
}

export interface ScanCard {
  card_id: string;
  card_status: 'GENERATED' | 'PUBLISHED' | 'SUPERSEDED' | 'CANCELLED';
  document_version: number;
  exam_id: string;
  allocation_id: string;
  allocation_status: 'ACTIVE' | 'CANCELLED';
  student_id: string;
  slot_id: string;
  venue_id: string;
  exam_date: string;
  reporting_time: string;
  end_time: string;
}

export interface ResultRecord {
  id: string;
  exam_id: string;
  student_id: string;
  allocation_id: string | null;
  maximum_marks: number;
  score: number | null;
  percentage: number | null;
  result_status: ResultRowStatus;
  remarks: string | null;
  version: number;
}

export interface ResultListRow {
  student_id: string;
  roll_number: string;
  student_name: string;
  school_name: string | null;
  attendance_status: AttendanceStatus;
  score: number | null;
  percentage: number | null;
  result_status: ResultRowStatus | 'PENDING';
  result_id: string | null;
  version: number | null;
  remarks: string | null;
  maximum_marks: number;
}

export interface ImportStudentRow {
  roll_number: string;
  student_id: string;
  allocation_id: string;
  application_number: string;
  attendance: AttendanceStatus;
  result_status: string | null;
}

export interface ImportRecord {
  id: string;
  organization_id: string;
  exam_id: string;
  file_name: string;
  total_rows: number;
  valid_rows: number;
  invalid_rows: number;
  status: ImportStatus;
  rows: ImportRow[];
  errors: ImportError[];
  processed_count: number;
  failed_count: number;
}

export interface RankInputRow {
  result_id: string;
  student_id: string;
  result_status: ResultRowStatus;
  score: number | null;
  percentage: number | null;
  level2_score: number | null;
  level2_rank: number | null;
  category_id: string | null;
  school_id: string | null;
}

export interface RankingListRow {
  rank: number | null;
  category_rank: number | null;
  school_rank: number | null;
  student_id: string;
  student_name: string;
  roll_number: string;
  school_name: string | null;
  category: string | null;
  score: number | null;
  maximum_marks: number;
  percentage: number | null;
  result: FinalResult;
  winner_type: WinnerType | null;
}

export interface CertificateCandidate {
  student_id: string;
  result_id: string;
  rank: number | null;
  winner_type: WinnerType | null;
  result: FinalResult;
}

export interface CertificateListRow {
  id: string;
  certificate_number: string;
  student_name: string;
  roll_number: string | null;
  certificate_type: CertificateType;
  status: 'ISSUED' | 'REVOKED';
  rank: number | null;
  issue_date: string;
}

export interface CertificateDocument {
  id: string;
  certificate_number: string;
  certificate_type: CertificateType;
  status: 'ISSUED' | 'REVOKED';
  rank: number | null;
  winner_type: WinnerType | null;
  verification_token: string;
  issue_date: string;
  student_name: string;
  organization_name: string;
  exam_title: string;
  level_name: string;
  student_id: string;
}

export interface StudentResultRow {
  exam_id: string;
  exam_title: string;
  roll_number: string;
  score: number | null;
  maximum_marks: number;
  percentage: number | null;
  rank: number | null;
  category_rank: number | null;
  result: FinalResult | null;
  winner_type: WinnerType | null;
  certificate_available: boolean;
}

export interface LeaderboardRow {
  rank: number;
  student_name: string;
  school_name: string | null;
  score: number | null;
  category: string | null;
  winner_type: WinnerType | null;
}

export interface Recipient {
  student_id: string;
  school_id: string | null;
  rank: number | null;
  winner_type: WinnerType | null;
  result: FinalResult;
  has_certificate: boolean;
}

const CONFIG_COLUMNS = sql`
  exam_id, organization_id, maximum_marks::float8 as maximum_marks,
  qualifying_percentage::float8 as qualifying_percentage, result_entry_opens_at,
  result_entry_closes_at, tie_breaker, winner_count, runner_up_count, pending_attendance_policy,
  leaderboard_visibility, allow_partial_import, certificate_types, ranking_status,
  ranking_version, ranking_calculated_at, results_finalized_at, results_published_at`;

export class Level3ResultsRepository {
  constructor(private readonly db: DbExecutor) {}

  // ==========================================================================================
  // Config
  // ==========================================================================================

  async config(examId: string): Promise<ConfigRow | undefined> {
    const result = await sql<
      ConfigRow & { qualifying_percentage: number | null }
    >`select ${CONFIG_COLUMNS} from level3_result_config where exam_id = ${examId}`.execute(
      this.db,
    );
    return result.rows[0];
  }

  /** Creates the config row when missing and locks it for the rest of the transaction. */
  async lockConfig(organizationId: string, examId: string): Promise<ConfigRow> {
    await sql`
      insert into level3_result_config (exam_id, organization_id)
      values (${examId}, ${organizationId}) on conflict (exam_id) do nothing`.execute(this.db);
    const result = await sql<ConfigRow>`
      select ${CONFIG_COLUMNS} from level3_result_config
      where exam_id = ${examId} for update`.execute(this.db);
    return result.rows[0] as ConfigRow;
  }

  async saveConfig(
    examId: string,
    values: {
      maximumMarks: number | null;
      qualifyingPercentage: number | null;
      opensAt: Date | null;
      closesAt: Date | null;
      tieBreaker: TieBreaker;
      winnerCount: number;
      runnerUpCount: number;
      pendingPolicy: PendingPolicy;
      visibility: LeaderboardVisibility;
      allowPartial: boolean;
      certificateTypes: CertificateRule;
      updatedBy: string;
    },
  ): Promise<void> {
    await sql`
      update level3_result_config set
        maximum_marks = ${values.maximumMarks},
        qualifying_percentage = ${values.qualifyingPercentage},
        result_entry_opens_at = ${values.opensAt}, result_entry_closes_at = ${values.closesAt},
        tie_breaker = ${values.tieBreaker}, winner_count = ${values.winnerCount},
        runner_up_count = ${values.runnerUpCount},
        pending_attendance_policy = ${values.pendingPolicy},
        leaderboard_visibility = ${values.visibility},
        allow_partial_import = ${values.allowPartial},
        certificate_types = ${values.certificateTypes}, updated_by = ${values.updatedBy}
      where exam_id = ${examId}`.execute(this.db);
  }

  async setRankingStatus(examId: string, status: RankingStatus): Promise<void> {
    await sql`update level3_result_config set ranking_status = ${status}
              where exam_id = ${examId}`.execute(this.db);
  }

  async stampResultsFinalized(examId: string, at: Date, by: string): Promise<void> {
    await sql`
      update level3_result_config
      set results_finalized_at = ${at}, results_finalized_by = ${by},
          ranking_status = 'NOT_CALCULATED'
      where exam_id = ${examId}`.execute(this.db);
  }

  async stampRanking(examId: string, version: number, at: Date): Promise<void> {
    await sql`
      update level3_result_config
      set ranking_status = 'CALCULATED', ranking_version = ${version},
          ranking_calculated_at = ${at}
      where exam_id = ${examId}`.execute(this.db);
  }

  async stampPublished(examId: string, at: Date, by: string): Promise<void> {
    await sql`
      update level3_result_config set results_published_at = ${at}, results_published_by = ${by}
      where exam_id = ${examId}`.execute(this.db);
  }

  async examMarks(examId: string): Promise<ExamMarks | undefined> {
    const result = await sql<ExamMarks>`
      select total_marks::float8 as total_marks, pass_marks::float8 as pass_marks
      from exams where id = ${examId}`.execute(this.db);
    return result.rows[0];
  }

  // ==========================================================================================
  // Attendance
  // ==========================================================================================

  /** Creates the attendance row of every active allocation and cancels those of cancelled ones. */
  async syncAttendance(examId: string): Promise<void> {
    await sql`
      insert into level3_attendance (organization_id, exam_id, allocation_id, student_id)
      select a.organization_id, a.exam_id, a.id, a.student_id
      from level3_allocations a
      where a.exam_id = ${examId} and a.allocation_status = 'ACTIVE'
      on conflict (exam_id, student_id) do update
        set allocation_id = excluded.allocation_id,
            status = case when level3_attendance.status = 'CANCELLED' then 'PENDING'
                          else level3_attendance.status end
        where level3_attendance.allocation_id <> excluded.allocation_id`.execute(this.db);
    await sql`
      update level3_attendance t set status = 'CANCELLED'
      where t.exam_id = ${examId} and t.status <> 'CANCELLED'
        and not exists (
          select 1 from level3_allocations a
          where a.exam_id = t.exam_id and a.student_id = t.student_id
            and a.allocation_status = 'ACTIVE')`.execute(this.db);
  }

  private scopeConditions(scope: Scope): RawBuilder<unknown>[] {
    const conditions: RawBuilder<unknown>[] = [];
    if (scope.venueId) conditions.push(sql`a.venue_id = ${scope.venueId}`);
    if (scope.slotId) conditions.push(sql`a.slot_id = ${scope.slotId}`);
    if (scope.schoolId) conditions.push(sql`a.school_id = ${scope.schoolId}`);
    return conditions;
  }

  async attendanceCounts(examId: string, scope: Scope) {
    const conditions = [
      sql`a.exam_id = ${examId}`,
      sql`a.allocation_status = 'ACTIVE'`,
      ...this.scopeConditions(scope),
    ];
    const result = await sql<{
      total: string;
      present: string;
      absent: string;
      finalized: string;
    }>`
      select count(*) as total,
             count(*) filter (where att.status = 'PRESENT') as present,
             count(*) filter (where att.status = 'ABSENT') as absent,
             count(*) filter (where att.finalized_at is not null) as finalized
      from level3_allocations a
      left join level3_attendance att on att.allocation_id = a.id
      where ${sql.join(conditions, sql` and `)}`.execute(this.db);
    const row = result.rows[0];
    return {
      total: Number(row?.total ?? 0),
      present: Number(row?.present ?? 0),
      absent: Number(row?.absent ?? 0),
      finalized: Number(row?.finalized ?? 0),
    };
  }

  async listAttendance(
    examId: string,
    filter: Scope & {
      search?: string | undefined;
      status?: AttendanceStatus | undefined;
      limit: number;
      offset: number;
    },
  ) {
    const conditions = [
      sql`a.exam_id = ${examId}`,
      sql`a.allocation_status = 'ACTIVE'`,
      ...this.scopeConditions(filter),
    ];
    if (filter.status) conditions.push(sql`att.status = ${filter.status}`);
    if (filter.search) {
      const like = escapeLike(filter.search);
      conditions.push(
        sql`(a.roll_number ilike ${like} or sp.full_name ilike ${like}
             or ${APPLICATION} ilike ${like} or sch.name ilike ${like})`,
      );
    }
    const from = sql`
      from level3_allocations a
      join level3_attendance att on att.allocation_id = a.id
      join student_profiles sp on sp.user_id = a.student_id
      left join schools sch on sch.id = a.school_id
      join level3_venues v on v.id = a.venue_id
      join level3_slots s on s.id = a.slot_id
      where ${sql.join(conditions, sql` and `)}`;
    const total = await sql<{ count: string }>`select count(*) as count ${from}`.execute(this.db);
    const rows = await sql<AttendanceListRow>`
      select a.id as allocation_id, a.student_id, a.roll_number, sp.full_name as student_name,
             ${APPLICATION} as application_number, sch.name as school_name, v.name as venue_name,
             to_char(s.exam_date, ${DAY}) as exam_date, s.id as slot_id,
             to_char(s.start_time, ${CLOCK}) as start_time,
             to_char(s.end_time, ${CLOCK}) as end_time,
             att.status as attendance_status, att.check_in_time,
             att.attendance_method as method, (att.finalized_at is not null) as finalized
      ${from} order by s.exam_date, s.start_time, a.roll_number
      limit ${filter.limit} offset ${filter.offset}`.execute(this.db);
    return { rows: rows.rows, total: Number(total.rows[0]?.count ?? 0) };
  }

  async attendanceOfAllocation(
    allocationId: string,
    lock = false,
  ): Promise<AttendanceRecord | undefined> {
    const result = await sql<AttendanceRecord>`
      select att.id, att.organization_id, att.exam_id, att.allocation_id, att.student_id,
             att.status, att.attendance_method, att.check_in_time, att.finalized_at,
             sp.full_name as student_name, a.roll_number, sch.name as school_name,
             a.school_id, a.venue_id, a.slot_id
      from level3_attendance att
      join level3_allocations a on a.id = att.allocation_id
      join student_profiles sp on sp.user_id = att.student_id
      left join schools sch on sch.id = a.school_id
      where att.allocation_id = ${allocationId} and a.allocation_status = 'ACTIVE'
      ${lock ? sql`for update of att` : sql``}`.execute(this.db);
    return result.rows[0];
  }

  async writeAttendance(
    id: string,
    values: {
      status: AttendanceStatus;
      method: AttendanceMethod;
      checkInTime: Date | null;
      by: string;
      at: Date;
      reason: string | null;
    },
  ): Promise<void> {
    await sql`
      update level3_attendance
      set status = ${values.status}, attendance_method = ${values.method},
          check_in_time = ${values.checkInTime}, marked_by = ${values.by},
          marked_at = ${values.at}, reason = ${values.reason}
      where id = ${id}`.execute(this.db);
  }

  async attendanceHistory(values: {
    attendanceId: string;
    previous: string | null;
    next: string;
    method: string;
    reason: string | null;
    correction: boolean;
    by: string;
  }): Promise<void> {
    await sql`
      insert into level3_attendance_history
        (attendance_id, previous_status, new_status, method, reason, correction, changed_by)
      values (${values.attendanceId}, ${values.previous}, ${values.next}, ${values.method},
              ${values.reason}, ${values.correction}, ${values.by})`.execute(this.db);
  }

  async cardForScan(cardId: string): Promise<ScanCard | undefined> {
    const result = await sql<ScanCard>`
      select c.id as card_id, c.status as card_status, c.document_version, c.exam_id,
             a.id as allocation_id, a.allocation_status, a.student_id, a.slot_id, a.venue_id,
             to_char(s.exam_date, ${DAY}) as exam_date,
             to_char(s.reporting_time, ${CLOCK}) as reporting_time,
             to_char(s.end_time, ${CLOCK}) as end_time
      from level3_admit_cards c
      join level3_allocations a on a.id = c.allocation_id
      join level3_slots s on s.id = a.slot_id
      where c.id = ${cardId}`.execute(this.db);
    return result.rows[0];
  }

  /** The slots of a scope that have active allocations (for the "slot is completed" rule). */
  async scopeSlots(examId: string, scope: Scope): Promise<ScopeSlot[]> {
    const conditions = [
      sql`a.exam_id = ${examId}`,
      sql`a.allocation_status = 'ACTIVE'`,
      ...this.scopeConditions(scope),
    ];
    const result = await sql<ScopeSlot>`
      select distinct s.id as slot_id, to_char(s.exam_date, ${DAY}) as exam_date,
             to_char(s.end_time, ${CLOCK}) as end_time
      from level3_allocations a join level3_slots s on s.id = a.slot_id
      where ${sql.join(conditions, sql` and `)}`.execute(this.db);
    return result.rows;
  }

  /** Attendance rows of a scope (locked), the base of finalization. */
  async lockScopeAttendance(examId: string, scope: Scope) {
    const conditions = [
      sql`a.exam_id = ${examId}`,
      sql`a.allocation_status = 'ACTIVE'`,
      ...this.scopeConditions(scope),
    ];
    const result = await sql<{ id: string; status: AttendanceStatus; finalized_at: Date | null }>`
      select att.id, att.status, att.finalized_at
      from level3_allocations a join level3_attendance att on att.allocation_id = a.id
      where ${sql.join(conditions, sql` and `)} for update of att`.execute(this.db);
    return result.rows;
  }

  async finalizeAttendanceRows(
    ids: readonly string[],
    markAbsentIds: readonly string[],
    by: string,
    at: Date,
  ): Promise<void> {
    if (markAbsentIds.length > 0) {
      await sql`
        update level3_attendance
        set status = 'ABSENT', attendance_method = 'MANUAL', marked_by = ${by}, marked_at = ${at},
            reason = 'Did not report (resolved when attendance was finalized)'
        where id = any(${sql.val([...markAbsentIds])}::uuid[])`.execute(this.db);
      await sql`
        insert into level3_attendance_history
          (attendance_id, previous_status, new_status, method, reason, changed_by)
        select id, 'PENDING', 'ABSENT', 'MANUAL', 'Resolved when attendance was finalized', ${by}
        from unnest(${sql.val([...markAbsentIds])}::uuid[]) as t(id)`.execute(this.db);
    }
    if (ids.length > 0) {
      await sql`
        update level3_attendance set finalized_at = ${at}, finalized_by = ${by}
        where id = any(${sql.val([...ids])}::uuid[]) and finalized_at is null`.execute(this.db);
    }
  }

  async attendanceFinalization(examId: string): Promise<{ total: number; open: number }> {
    const result = await sql<{ total: string; open: string }>`
      select count(*) as total, count(*) filter (where att.finalized_at is null) as open
      from level3_allocations a
      join level3_attendance att on att.allocation_id = a.id
      where a.exam_id = ${examId} and a.allocation_status = 'ACTIVE'`.execute(this.db);
    return {
      total: Number(result.rows[0]?.total ?? 0),
      open: Number(result.rows[0]?.open ?? 0),
    };
  }

  // ==========================================================================================
  // Results
  // ==========================================================================================

  async resultOf(
    examId: string,
    studentId: string,
    lock = false,
  ): Promise<ResultRecord | undefined> {
    const result = await sql<ResultRecord>`
      select id, exam_id, student_id, allocation_id, maximum_marks::float8 as maximum_marks,
             score::float8 as score, percentage::float8 as percentage, result_status, remarks,
             version
      from level3_results where exam_id = ${examId} and student_id = ${studentId}
      ${lock ? sql`for update` : sql``}`.execute(this.db);
    return result.rows[0];
  }

  async resultById(id: string, lock = false): Promise<ResultRecord | undefined> {
    const result = await sql<ResultRecord>`
      select id, exam_id, student_id, allocation_id, maximum_marks::float8 as maximum_marks,
             score::float8 as score, percentage::float8 as percentage, result_status, remarks,
             version
      from level3_results where id = ${id} ${lock ? sql`for update` : sql``}`.execute(this.db);
    return result.rows[0];
  }

  async insertResult(values: {
    organizationId: string;
    examId: string;
    studentId: string;
    allocationId: string;
    maximumMarks: number;
    score: number;
    percentage: number;
    remarks: string | null;
    by: string;
  }): Promise<{ id: string; version: number }> {
    const result = await sql<{ id: string; version: number }>`
      insert into level3_results
        (organization_id, exam_id, student_id, allocation_id, maximum_marks, score, percentage,
         result_status, remarks, source, entered_by)
      values (${values.organizationId}, ${values.examId}, ${values.studentId},
              ${values.allocationId}, ${values.maximumMarks}, ${values.score},
              ${values.percentage}, 'DRAFT', ${values.remarks}, 'MANUAL', ${values.by})
      returning id, version`.execute(this.db);
    return result.rows[0] as { id: string; version: number };
  }

  async updateResult(
    id: string,
    values: {
      score: number;
      percentage: number;
      remarks: string | null | undefined;
      by: string;
    },
  ): Promise<number> {
    const result = await sql<{ version: number }>`
      update level3_results
      set score = ${values.score}, percentage = ${values.percentage},
          remarks = ${values.remarks === undefined ? sql`remarks` : values.remarks},
          source = 'MANUAL', entered_by = ${values.by}, version = version + 1
      where id = ${id} returning version`.execute(this.db);
    return result.rows[0]?.version ?? 0;
  }

  async resultHistory(values: {
    resultId: string;
    version: number;
    action: 'ENTERED' | 'IMPORTED' | 'CORRECTED';
    previous: number | null;
    next: number | null;
    reason: string | null;
    by: string;
  }): Promise<void> {
    await sql`
      insert into level3_result_history
        (result_id, version, action, previous_score, new_score, reason, changed_by)
      values (${values.resultId}, ${values.version}, ${values.action}, ${values.previous},
              ${values.next}, ${values.reason}, ${values.by})`.execute(this.db);
  }

  async correctResult(id: string, score: number, percentage: number, by: string): Promise<number> {
    const result = await sql<{ version: number }>`
      update level3_results
      set score = ${score}, percentage = ${percentage}, entered_by = ${by}, version = version + 1
      where id = ${id} returning version`.execute(this.db);
    return result.rows[0]?.version ?? 0;
  }

  /** Shared CTE of the result list: every active allocation with its attendance and result. */
  private resultBase(examId: string, maximumMarks: number, scope: Scope) {
    const conditions = [
      sql`a.exam_id = ${examId}`,
      sql`a.allocation_status = 'ACTIVE'`,
      ...this.scopeConditions(scope),
    ];
    return sql`
      select a.student_id, a.roll_number, sp.full_name as student_name, sch.name as school_name,
             att.status as attendance_status, r.score::float8 as score,
             r.percentage::float8 as percentage, r.id as result_id, r.version, r.remarks,
             ${APPLICATION} as application_number,
             case when r.id is not null then r.result_status
                  when att.status = 'ABSENT' then 'ABSENT' else 'PENDING' end as result_status,
             ${maximumMarks}::float8 as maximum_marks, s.exam_date, s.start_time
      from level3_allocations a
      join level3_attendance att on att.allocation_id = a.id
      join student_profiles sp on sp.user_id = a.student_id
      left join schools sch on sch.id = a.school_id
      join level3_slots s on s.id = a.slot_id
      left join level3_results r on r.exam_id = a.exam_id and r.student_id = a.student_id
      where ${sql.join(conditions, sql` and `)}`;
  }

  async listResults(
    examId: string,
    maximumMarks: number,
    filter: Scope & {
      search?: string | undefined;
      resultStatus?: string | undefined;
      limit: number;
      offset: number;
    },
  ) {
    const conditions: RawBuilder<unknown>[] = [sql`true`];
    if (filter.resultStatus) conditions.push(sql`b.result_status = ${filter.resultStatus}`);
    if (filter.search) {
      const like = escapeLike(filter.search);
      conditions.push(
        sql`(b.roll_number ilike ${like} or b.student_name ilike ${like}
             or b.application_number ilike ${like} or b.school_name ilike ${like})`,
      );
    }
    const base = this.resultBase(examId, maximumMarks, filter);
    const where = sql.join(conditions, sql` and `);
    const total = await sql<{ count: string }>`
      with b as (${base}) select count(*) as count from b where ${where}`.execute(this.db);
    const rows = await sql<ResultListRow>`
      with b as (${base})
      select student_id, roll_number, student_name, school_name, attendance_status, score,
             percentage, result_status, result_id, version, remarks, maximum_marks
      from b where ${where}
      order by exam_date, start_time, roll_number
      limit ${filter.limit} offset ${filter.offset}`.execute(this.db);
    return { rows: rows.rows, total: Number(total.rows[0]?.count ?? 0) };
  }

  async resultDetail(examId: string, studentId: string, maximumMarks: number, scope: Scope) {
    const base = this.resultBase(examId, maximumMarks, scope);
    const result = await sql<ResultListRow>`
      with b as (${base})
      select student_id, roll_number, student_name, school_name, attendance_status, score,
             percentage, result_status, result_id, version, remarks, maximum_marks
      from b where student_id = ${studentId}`.execute(this.db);
    return result.rows[0];
  }

  async resultSummary(examId: string, scope: Scope) {
    const conditions = [
      sql`a.exam_id = ${examId}`,
      sql`a.allocation_status = 'ACTIVE'`,
      ...this.scopeConditions(scope),
    ];
    const result = await sql<{
      eligible: string;
      entered: string;
      finalized: string;
      published: string;
    }>`
      select count(*) filter (where att.status = 'PRESENT') as eligible,
             count(r.id) filter (where r.result_status in ('DRAFT', 'FINALIZED', 'PUBLISHED'))
               as entered,
             count(r.id) filter (where r.result_status = 'FINALIZED') as finalized,
             count(r.id) filter (where r.result_status = 'PUBLISHED') as published
      from level3_allocations a
      join level3_attendance att on att.allocation_id = a.id
      left join level3_results r on r.exam_id = a.exam_id and r.student_id = a.student_id
      where ${sql.join(conditions, sql` and `)}`.execute(this.db);
    const row = result.rows[0];
    const eligible = Number(row?.eligible ?? 0);
    const entered = Number(row?.entered ?? 0);
    return {
      eligible,
      entered,
      pending: Math.max(0, eligible - entered),
      finalized: Number(row?.finalized ?? 0),
      published: Number(row?.published ?? 0),
    };
  }

  /** PRESENT students without a result, for the finalize check. */
  async presentWithoutResult(examId: string): Promise<{ total: number; rolls: string[] }> {
    const result = await sql<{ roll_number: string }>`
      select a.roll_number
      from level3_allocations a
      join level3_attendance att on att.allocation_id = a.id and att.status = 'PRESENT'
      left join level3_results r on r.exam_id = a.exam_id and r.student_id = a.student_id
      where a.exam_id = ${examId} and a.allocation_status = 'ACTIVE' and r.id is null
      order by a.roll_number`.execute(this.db);
    return {
      total: result.rows.length,
      rolls: result.rows.slice(0, 50).map((row) => row.roll_number),
    };
  }

  async presentCount(examId: string): Promise<number> {
    const result = await sql<{ count: string }>`
      select count(*) as count from level3_attendance
      where exam_id = ${examId} and status = 'PRESENT'`.execute(this.db);
    return Number(result.rows[0]?.count ?? 0);
  }

  async finalizeResultRows(
    organizationId: string,
    examId: string,
    maximumMarks: number,
    at: Date,
  ): Promise<{ finalized: number; absent: number }> {
    const finalized = await sql`
      update level3_results set result_status = 'FINALIZED', finalized_at = ${at}
      where exam_id = ${examId} and result_status = 'DRAFT'`.execute(this.db);
    const absent = await sql`
      insert into level3_results
        (organization_id, exam_id, student_id, allocation_id, maximum_marks, score, percentage,
         result_status, source, finalized_at)
      select ${organizationId}, att.exam_id, att.student_id, att.allocation_id, ${maximumMarks},
             null, null, 'ABSENT', 'SYSTEM', ${at}
      from level3_attendance att
      where att.exam_id = ${examId} and att.status = 'ABSENT'
      on conflict (exam_id, student_id) do nothing`.execute(this.db);
    return {
      finalized: Number(finalized.numAffectedRows ?? 0),
      absent: Number(absent.numAffectedRows ?? 0),
    };
  }

  // ==========================================================================================
  // Import
  // ==========================================================================================

  async importStudents(examId: string): Promise<ImportStudentRow[]> {
    const result = await sql<ImportStudentRow>`
      select a.roll_number, a.student_id, a.id as allocation_id,
             ${APPLICATION} as application_number, att.status as attendance,
             r.result_status as result_status
      from level3_allocations a
      join level3_attendance att on att.allocation_id = a.id
      join student_profiles sp on sp.user_id = a.student_id
      left join level3_results r on r.exam_id = a.exam_id and r.student_id = a.student_id
      where a.exam_id = ${examId} and a.allocation_status = 'ACTIVE'`.execute(this.db);
    return result.rows;
  }

  async insertImport(values: {
    organizationId: string;
    examId: string;
    uploadedBy: string;
    fileName: string;
    totalRows: number;
    validRows: number;
    invalidRows: number;
    status: ImportStatus;
    rows: readonly ImportRow[];
    errors: readonly ImportError[];
  }): Promise<string> {
    const result = await sql<{ id: string }>`
      insert into level3_result_imports
        (organization_id, exam_id, uploaded_by, file_name, total_rows, valid_rows, invalid_rows,
         status, rows, errors)
      values (${values.organizationId}, ${values.examId}, ${values.uploadedBy}, ${values.fileName},
              ${values.totalRows}, ${values.validRows}, ${values.invalidRows}, ${values.status},
              ${JSON.stringify(values.rows)}::jsonb, ${JSON.stringify(values.errors)}::jsonb)
      returning id`.execute(this.db);
    return (result.rows[0] as { id: string }).id;
  }

  async importById(id: string, lock = false): Promise<ImportRecord | undefined> {
    const result = await sql<ImportRecord>`
      select id, organization_id, exam_id, file_name, total_rows, valid_rows, invalid_rows, status,
             rows, errors, processed_count, failed_count
      from level3_result_imports where id = ${id} ${lock ? sql`for update` : sql``}`.execute(
      this.db,
    );
    return result.rows[0];
  }

  async hasProcessingImport(examId: string): Promise<boolean> {
    const result = await sql`
      select 1 from level3_result_imports
      where exam_id = ${examId} and status = 'PROCESSING' limit 1`.execute(this.db);
    return result.rows.length > 0;
  }

  async completeImport(
    id: string,
    values: { status: ImportStatus; processed: number; failed: number; at: Date },
  ): Promise<void> {
    await sql`
      update level3_result_imports
      set status = ${values.status}, processed_count = ${values.processed},
          failed_count = ${values.failed}, confirmed_at = ${values.at}, completed_at = ${values.at}
      where id = ${id}`.execute(this.db);
  }

  /** Writes valid import rows as DRAFT results (new versions) with their history. */
  async upsertImportedDrafts(values: {
    organizationId: string;
    examId: string;
    importId: string;
    maximumMarks: number;
    by: string;
    rows: readonly ImportRow[];
  }): Promise<number> {
    let written = 0;
    for (let start = 0; start < values.rows.length; start += CHUNK) {
      const chunk = values.rows.slice(start, start + CHUNK);
      const percentages = chunk.map((row) =>
        values.maximumMarks > 0 ? Math.round((row.score / values.maximumMarks) * 10_000) / 100 : 0,
      );
      const result = await sql<{ id: string }>`
        with incoming as (
          select * from unnest(
            ${sql.val(chunk.map((row) => row.studentId))}::uuid[],
            ${sql.val(chunk.map((row) => row.allocationId))}::uuid[],
            ${sql.val(chunk.map((row) => row.score))}::numeric[],
            ${sql.val(percentages)}::numeric[],
            ${sql.val(chunk.map((row) => row.remarks ?? ''))}::text[]
          ) as t(student_id, allocation_id, score, percentage, remarks)
        ),
        previous as (
          select r.id, r.score from level3_results r
          join incoming i on i.student_id = r.student_id where r.exam_id = ${values.examId}
        ),
        written as (
          insert into level3_results
            (organization_id, exam_id, student_id, allocation_id, maximum_marks, score, percentage,
             result_status, remarks, source, import_id, entered_by)
          select ${values.organizationId}, ${values.examId}, i.student_id, i.allocation_id,
                 ${values.maximumMarks}, i.score, i.percentage, 'DRAFT',
                 nullif(i.remarks, ''), 'IMPORT', ${values.importId}, ${values.by}
          from incoming i
          on conflict (exam_id, student_id) do update
            set score = excluded.score, percentage = excluded.percentage,
                remarks = excluded.remarks, source = 'IMPORT', import_id = excluded.import_id,
                entered_by = excluded.entered_by, version = level3_results.version + 1
            where level3_results.result_status = 'DRAFT'
          returning id, version, score
        )
        insert into level3_result_history
          (result_id, version, action, previous_score, new_score, import_id, changed_by)
        select w.id, w.version, 'IMPORTED', p.score, w.score, ${values.importId}, ${values.by}
        from written w left join previous p on p.id = w.id
        returning result_id as id`.execute(this.db);
      written += result.rows.length;
    }
    return written;
  }

  // ==========================================================================================
  // Ranking
  // ==========================================================================================

  async rankingInputs(examId: string): Promise<RankInputRow[]> {
    const result = await sql<RankInputRow>`
      select r.id as result_id, r.student_id, r.result_status, r.score::float8 as score,
             r.percentage::float8 as percentage, sl.level2_score::float8 as level2_score,
             sl.level2_rank, sp.category_id, sp.school_id
      from level3_results r
      join student_profiles sp on sp.user_id = r.student_id
      left join level3_shortlists sl on sl.exam_id = r.exam_id and sl.student_id = r.student_id
      where r.exam_id = ${examId} and r.result_status in ('FINALIZED', 'PUBLISHED', 'ABSENT')`.execute(
      this.db,
    );
    return result.rows;
  }

  async replaceRankings(
    organizationId: string,
    examId: string,
    version: number,
    rows: readonly {
      resultId: string;
      studentId: string;
      rank: number | null;
      categoryRank: number | null;
      schoolRank: number | null;
      winnerType: WinnerType | null;
      result: FinalResult;
      categoryId: string | null;
      schoolId: string | null;
    }[],
  ): Promise<void> {
    await sql`delete from level3_rankings where exam_id = ${examId}`.execute(this.db);
    for (let start = 0; start < rows.length; start += CHUNK) {
      const chunk = rows.slice(start, start + CHUNK);
      await sql`
        insert into level3_rankings
          (organization_id, exam_id, student_id, result_id, ranking_version, rank, category_rank,
           school_rank, winner_type, result, category_id, school_id)
        select ${organizationId}, ${examId}, t.student_id, t.result_id, ${version}, t.rank,
               t.category_rank, t.school_rank, nullif(t.winner_type, ''), t.result,
               t.category_id, t.school_id
        from unnest(
          ${sql.val(chunk.map((row) => row.studentId))}::uuid[],
          ${sql.val(chunk.map((row) => row.resultId))}::uuid[],
          ${sql.val(chunk.map((row) => row.rank))}::int[],
          ${sql.val(chunk.map((row) => row.categoryRank))}::int[],
          ${sql.val(chunk.map((row) => row.schoolRank))}::int[],
          ${sql.val(chunk.map((row) => row.winnerType ?? ''))}::text[],
          ${sql.val(chunk.map((row) => row.result))}::text[],
          ${sql.val(chunk.map((row) => row.categoryId))}::uuid[],
          ${sql.val(chunk.map((row) => row.schoolId))}::uuid[]
        ) as t(student_id, result_id, rank, category_rank, school_rank, winner_type, result,
               category_id, school_id)`.execute(this.db);
    }
  }

  async listRankings(
    examId: string,
    maximumMarks: number,
    filter: Scope & {
      search?: string | undefined;
      categoryId?: string | undefined;
      limit: number;
      offset: number;
    },
  ) {
    const conditions = [sql`k.exam_id = ${examId}`];
    if (filter.schoolId) conditions.push(sql`k.school_id = ${filter.schoolId}`);
    if (filter.categoryId) conditions.push(sql`k.category_id = ${filter.categoryId}`);
    if (filter.search) {
      const like = escapeLike(filter.search);
      conditions.push(
        sql`(sp.full_name ilike ${like} or a.roll_number ilike ${like} or sch.name ilike ${like})`,
      );
    }
    const from = sql`
      from level3_rankings k
      join level3_results r on r.id = k.result_id
      join student_profiles sp on sp.user_id = k.student_id
      left join schools sch on sch.id = k.school_id
      left join student_categories c on c.id = k.category_id
      left join lateral (
        select roll_number from level3_allocations
        where exam_id = k.exam_id and student_id = k.student_id
        order by (allocation_status = 'ACTIVE') desc, allocated_at desc limit 1
      ) a on true
      where ${sql.join(conditions, sql` and `)}`;
    const total = await sql<{ count: string }>`select count(*) as count ${from}`.execute(this.db);
    const rows = await sql<RankingListRow>`
      select k.rank, k.category_rank, k.school_rank, k.student_id, sp.full_name as student_name,
             coalesce(a.roll_number, '') as roll_number, sch.name as school_name,
             c.name as category, r.score::float8 as score, ${maximumMarks}::float8 as maximum_marks,
             r.percentage::float8 as percentage, k.result, k.winner_type
      ${from} order by k.rank asc nulls last, a.roll_number
      limit ${filter.limit} offset ${filter.offset}`.execute(this.db);
    return { rows: rows.rows, total: Number(total.rows[0]?.count ?? 0) };
  }

  async rankingSummary(examId: string, schoolId: string | null) {
    const result = await sql<{ ranked: string; qualified: string }>`
      select count(*) filter (where rank is not null) as ranked,
             count(*) filter (where result = 'QUALIFIED') as qualified
      from level3_rankings where exam_id = ${examId}
      ${schoolId ? sql`and school_id = ${schoolId}` : sql``}`.execute(this.db);
    return {
      ranked: Number(result.rows[0]?.ranked ?? 0),
      qualified: Number(result.rows[0]?.qualified ?? 0),
    };
  }

  // ==========================================================================================
  // Publication and certificates
  // ==========================================================================================

  async publishResultRows(examId: string, at: Date): Promise<number> {
    const result = await sql`
      update level3_results
      set result_status = case when result_status = 'ABSENT' then 'ABSENT' else 'PUBLISHED' end,
          published_at = ${at}
      where exam_id = ${examId} and published_at is null`.execute(this.db);
    return Number(result.numAffectedRows ?? 0);
  }

  /** Winners always get a certificate; the rest follow the configured rule. */
  async certificateCandidates(
    examId: string,
    rule: CertificateRule,
  ): Promise<CertificateCandidate[]> {
    const result = await sql<CertificateCandidate>`
      select student_id, result_id, rank, winner_type, result
      from level3_rankings
      where exam_id = ${examId} and result <> 'ABSENT'
        and (winner_type is not null
             or ${rule === 'ALL_PARTICIPANTS'}
             or (${rule === 'QUALIFIED'} and result = 'QUALIFIED'))`.execute(this.db);
    return result.rows;
  }

  async issueCertificates(
    organizationId: string,
    examId: string,
    rows: readonly {
      studentId: string;
      resultId: string;
      type: CertificateType;
      rank: number | null;
      winnerType: WinnerType | null;
    }[],
    year: number,
  ): Promise<number> {
    let created = 0;
    for (let start = 0; start < rows.length; start += CHUNK) {
      const chunk = rows.slice(start, start + CHUNK);
      const result = await sql`
        insert into level3_certificates
          (organization_id, exam_id, student_id, result_id, certificate_number, certificate_type,
           rank, winner_type, verification_token)
        select ${organizationId}, ${examId}, t.student_id, t.result_id,
               'L3-CERT-' || ${String(year)} || '-'
                 || lpad(nextval('level3_certificate_seq')::text, 6, '0'),
               t.certificate_type, t.rank, nullif(t.winner_type, ''),
               t.token
        from unnest(
          ${sql.val(chunk.map((row) => row.studentId))}::uuid[],
          ${sql.val(chunk.map((row) => row.resultId))}::uuid[],
          ${sql.val(chunk.map((row) => row.type))}::text[],
          ${sql.val(chunk.map((row) => row.rank))}::int[],
          ${sql.val(chunk.map((row) => row.winnerType ?? ''))}::text[],
          ${sql.val(chunk.map(() => randomBytes(24).toString('base64url')))}::text[]
        ) as t(student_id, result_id, certificate_type, rank, winner_type, token)
        on conflict (exam_id, student_id) do nothing`.execute(this.db);
      created += Number(result.numAffectedRows ?? 0);
    }
    return created;
  }

  async recipients(examId: string): Promise<Recipient[]> {
    const result = await sql<Recipient>`
      select k.student_id, k.school_id, k.rank, k.winner_type, k.result,
             (c.id is not null) as has_certificate
      from level3_rankings k
      left join level3_certificates c on c.exam_id = k.exam_id and c.student_id = k.student_id
      where k.exam_id = ${examId}`.execute(this.db);
    return result.rows;
  }

  async listCertificates(examId: string, filter: Scope & { limit: number; offset: number }) {
    const conditions = [sql`c.exam_id = ${examId}`];
    if (filter.schoolId) conditions.push(sql`sp.school_id = ${filter.schoolId}`);
    const from = sql`
      from level3_certificates c
      join student_profiles sp on sp.user_id = c.student_id
      left join lateral (
        select roll_number from level3_allocations
        where exam_id = c.exam_id and student_id = c.student_id
        order by (allocation_status = 'ACTIVE') desc, allocated_at desc limit 1
      ) a on true
      where ${sql.join(conditions, sql` and `)}`;
    const total = await sql<{ count: string }>`select count(*) as count ${from}`.execute(this.db);
    const rows = await sql<CertificateListRow>`
      select c.id, c.certificate_number, sp.full_name as student_name, a.roll_number,
             c.certificate_type, c.status, c.rank, to_char(c.issue_date, ${DAY}) as issue_date
      ${from} order by c.rank asc nulls last, c.certificate_number
      limit ${filter.limit} offset ${filter.offset}`.execute(this.db);
    return { rows: rows.rows, total: Number(total.rows[0]?.count ?? 0) };
  }

  private certificateSelect(where: RawBuilder<unknown>) {
    return sql<CertificateDocument>`
      select c.id, c.certificate_number, c.certificate_type, c.status, c.rank, c.winner_type,
             c.verification_token, to_char(c.issue_date, ${DAY}) as issue_date,
             sp.full_name as student_name, o.name as organization_name, e.title as exam_title,
             l.name as level_name, c.student_id
      from level3_certificates c
      join student_profiles sp on sp.user_id = c.student_id
      join organizations o on o.id = c.organization_id
      join exams e on e.id = c.exam_id
      join exam_levels l on l.id = e.exam_level_id
      where ${where}`;
  }

  async certificateByNumber(number: string): Promise<CertificateDocument | undefined> {
    const result = await this.certificateSelect(sql`c.certificate_number = ${number}`).execute(
      this.db,
    );
    return result.rows[0];
  }

  async certificateOfStudent(studentId: string): Promise<CertificateDocument | undefined> {
    const result = await this.certificateSelect(
      sql`c.student_id = ${studentId} and c.status = 'ISSUED'
          and exists (select 1 from level3_results r
                      where r.id = c.result_id and r.published_at is not null)`,
    ).execute(this.db);
    return result.rows[0];
  }

  // ==========================================================================================
  // Student and leaderboard
  // ==========================================================================================

  async studentResult(studentId: string): Promise<StudentResultRow | undefined> {
    const result = await sql<StudentResultRow>`
      select r.exam_id, e.title as exam_title,
             coalesce((select roll_number from level3_allocations
                       where exam_id = r.exam_id and student_id = r.student_id
                       order by (allocation_status = 'ACTIVE') desc, allocated_at desc limit 1),
                      '') as roll_number,
             r.score::float8 as score, r.maximum_marks::float8 as maximum_marks,
             r.percentage::float8 as percentage, k.rank, k.category_rank, k.result, k.winner_type,
             exists (select 1 from level3_certificates c
                     where c.exam_id = r.exam_id and c.student_id = r.student_id
                       and c.status = 'ISSUED') as certificate_available
      from level3_results r
      join exams e on e.id = r.exam_id
      left join level3_rankings k on k.exam_id = r.exam_id and k.student_id = r.student_id
      where r.student_id = ${studentId} and r.published_at is not null
      order by r.published_at desc limit 1`.execute(this.db);
    return result.rows[0];
  }

  async leaderboardExam(
    examId: string,
  ): Promise<
    { organization_id: string; visibility: LeaderboardVisibility; published: boolean } | undefined
  > {
    const result = await sql<{
      organization_id: string;
      visibility: LeaderboardVisibility;
      published: boolean;
    }>`
      select e.organization_id, coalesce(c.leaderboard_visibility, 'STUDENTS') as visibility,
             (c.results_published_at is not null) as published
      from exams e left join level3_result_config c on c.exam_id = e.id
      where e.id = ${examId}`.execute(this.db);
    return result.rows[0];
  }

  async leaderboard(examId: string, limit: number, offset: number) {
    const from = sql`
      from level3_rankings k
      join level3_results r on r.id = k.result_id and r.published_at is not null
      join student_profiles sp on sp.user_id = k.student_id
      left join schools sch on sch.id = k.school_id
      left join student_categories c on c.id = k.category_id
      where k.exam_id = ${examId} and k.rank is not null`;
    const total = await sql<{ count: string }>`select count(*) as count ${from}`.execute(this.db);
    const rows = await sql<LeaderboardRow>`
      select k.rank, sp.full_name as student_name, sch.name as school_name,
             r.score::float8 as score, c.name as category, k.winner_type
      ${from} order by k.rank, sp.full_name limit ${limit} offset ${offset}`.execute(this.db);
    return { rows: rows.rows, total: Number(total.rows[0]?.count ?? 0) };
  }

  async studentOrganization(studentId: string): Promise<string | undefined> {
    const result = await sql<{ organization_id: string }>`
      select organization_id from student_profiles where user_id = ${studentId}`.execute(this.db);
    return result.rows[0]?.organization_id;
  }
}

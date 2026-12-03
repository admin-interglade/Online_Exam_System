import {
  bool,
  count,
  isRecord,
  list,
  nullableText,
  oneOf,
  pageMeta,
  parseEnvelope,
  record,
  ShapeError,
  text,
} from '@/services/api/response-narrowing';
import { type AuditEntry } from '@/types/school-admins';
import {
  type CategoryView,
  type ChangeRequest,
  type DecisionResult,
  type ExamRef,
  type MergePreview,
  type MergeResult,
  type Page,
  type ProfileField,
  type Section,
  type StudentAction,
  type StudentAttempt,
  type StudentDetail,
  type StudentHistory,
  type StudentOptions,
  type StudentPayment,
  type StudentProctoring,
  type StudentResult,
  type StudentStatus,
  type StudentStatusResult,
  type StudentSummary,
  type UpdateStudentResult,
} from '@/types/students';

const STATUSES: readonly StudentStatus[] = ['ACTIVE', 'PENDING_PAYMENT', 'DEACTIVATED', 'MERGED'];
const ACTIONS: readonly StudentAction[] = ['EDIT', 'DEACTIVATE', 'REACTIVATE', 'MERGE'];
const FIELDS: readonly ProfileField[] = ['dateOfBirth', 'grade', 'schoolId'];

const ref = (value: unknown) => {
  const raw = record(value);
  return { id: text(raw.id), name: text(raw.name) };
};
const optionalRef = (value: unknown) => (value === null || value === undefined ? null : ref(value));

function scalar(value: unknown): string | number | null {
  if (value === null || value === undefined) return null;
  if (typeof value === 'string' || typeof value === 'number') return value;
  throw new ShapeError();
}

function summary(value: unknown): StudentSummary {
  const raw = record(value);
  const school = raw.school === null || raw.school === undefined ? null : record(raw.school);
  return {
    id: text(raw.id),
    name: text(raw.name),
    email: text(raw.email),
    mobile: text(raw.mobile),
    school: school ? { ...ref(school), code: text(school.code) } : null,
    schoolNameOther: nullableText(raw.schoolNameOther),
    category: optionalRef(raw.category),
    categoryStatus: oneOf(raw.categoryStatus, ['ASSIGNED', 'PENDING_REVIEW'] as const),
    grade: count(raw.grade),
    status: oneOf(raw.status, STATUSES),
    registeredAt: text(raw.registeredAt),
  };
}

function detail(value: unknown): StudentDetail {
  const raw = record(value);
  const deactivation = raw.deactivation === null ? null : record(raw.deactivation);
  const merged = raw.mergedInto === null ? null : record(raw.mergedInto);
  return {
    ...summary(raw),
    dateOfBirth: text(raw.dateOfBirth),
    ageAtRegistration: count(raw.ageAtRegistration),
    gender: text(raw.gender),
    parentGuardianName: text(raw.parentGuardianName),
    address: text(raw.address),
    emailVerified: bool(raw.emailVerified),
    mobileVerified: bool(raw.mobileVerified),
    categoryReviewReason: nullableText(raw.categoryReviewReason),
    deactivation: deactivation
      ? {
          at: text(deactivation.at),
          reason: nullableText(deactivation.reason),
          by: nullableText(deactivation.by),
        }
      : null,
    mergedInto: merged ? { ...ref(merged), mergedAt: text(merged.mergedAt) } : null,
    pendingChangeRequestId: nullableText(raw.pendingChangeRequestId),
    updatedAt: text(raw.updatedAt),
    allowedActions: list(raw.allowedActions).filter((action): action is StudentAction =>
      ACTIONS.includes(action as StudentAction),
    ),
  };
}

const exam = (value: unknown): ExamRef => {
  const raw = record(value);
  return { id: text(raw.id), code: text(raw.code), title: text(raw.title) };
};

function section<T>(value: unknown, item: (raw: Record<string, unknown>) => T): Section<T> {
  const raw = record(value);
  return {
    items: list(raw.items).map((entry) => item(record(entry))),
    truncated: bool(raw.truncated),
  };
}

function category(value: unknown): CategoryView {
  const raw = record(value);
  return {
    status: oneOf(raw.status, ['ASSIGNED', 'PENDING_REVIEW'] as const),
    id: nullableText(raw.id),
    name: nullableText(raw.name),
  };
}

function auditEntry(value: unknown): AuditEntry {
  const raw = record(value);
  const actor = record(raw.actor);
  return {
    id: text(raw.id),
    occurredAt: text(raw.occurredAt),
    action: text(raw.action),
    outcome: text(raw.outcome),
    actor: { type: text(actor.type), id: nullableText(actor.id), name: nullableText(actor.name) },
    details: isRecord(raw.details) ? raw.details : {},
  };
}

function changeRequest(value: unknown): ChangeRequest {
  const raw = record(value);
  const student = record(raw.student);
  return {
    id: text(raw.id),
    student: {
      id: text(student.id),
      name: text(student.name),
      email: text(student.email),
      schoolName: nullableText(student.schoolName),
    },
    changes: list(raw.changes).map((entry) => {
      const change = record(entry);
      const requested = scalar(change.requested);
      if (requested === null) throw new ShapeError();
      return {
        field: oneOf(change.field, FIELDS),
        current: scalar(change.current),
        requested,
        currentLabel: nullableText(change.currentLabel),
        requestedLabel: nullableText(change.requestedLabel),
      };
    }),
    studentNote: nullableText(raw.studentNote),
    status: oneOf(raw.status, ['PENDING', 'APPROVED', 'REJECTED', 'CANCELLED'] as const),
    createdAt: text(raw.createdAt),
    decidedAt: nullableText(raw.decidedAt),
    decidedBy: nullableText(raw.decidedBy),
    decisionReason: nullableText(raw.decisionReason),
  };
}

function updateFields(raw: Record<string, unknown>): Omit<UpdateStudentResult, 'student'> {
  return {
    updatedFields: list(raw.updatedFields).map((field) => oneOf(field, FIELDS)),
    categoryRecalculated: bool(raw.categoryRecalculated),
    categoryBefore: category(raw.categoryBefore),
    categoryAfter: category(raw.categoryAfter),
  };
}

const counts = (value: unknown) =>
  Object.fromEntries(Object.entries(record(value)).map(([key, entry]) => [key, count(entry)]));

export const studentParsers = {
  page: (payload: unknown): Page<StudentSummary> =>
    parseEnvelope(payload, 'student list', (data) => {
      const raw = record(data);
      return { items: list(raw.items).map(summary), page: pageMeta(raw.page) };
    }),
  detail: (payload: unknown): StudentDetail => parseEnvelope(payload, 'student', detail),
  options: (payload: unknown): StudentOptions =>
    parseEnvelope(payload, 'student options', (data) => {
      const raw = record(data);
      return {
        categories: list(raw.categories).map((entry) => {
          const item = record(entry);
          return { ...ref(item), isActive: bool(item.isActive) };
        }),
        grades: list(raw.grades).map(count),
        statuses: list(raw.statuses).map((status) => oneOf(status, STATUSES)),
      };
    }),
  payments: (payload: unknown): Section<StudentPayment> =>
    parseEnvelope(payload, 'payments', (data) =>
      section(data, (raw) => ({
        id: text(raw.id),
        purpose: text(raw.purpose),
        exam: raw.exam === null ? null : exam(raw.exam),
        amount: text(raw.amount),
        amountRefunded: text(raw.amountRefunded),
        currency: text(raw.currency),
        status: text(raw.status),
        provider: text(raw.provider),
        paidAt: nullableText(raw.paidAt),
        createdAt: text(raw.createdAt),
      })),
    ),
  attempts: (payload: unknown): Section<StudentAttempt> =>
    parseEnvelope(payload, 'attempts', (data) =>
      section(data, (raw) => ({
        id: text(raw.id),
        exam: exam(raw.exam),
        attemptNumber: count(raw.attemptNumber),
        status: text(raw.status),
        startedAt: text(raw.startedAt),
        submittedAt: nullableText(raw.submittedAt),
        disqualifiedReason: nullableText(raw.disqualifiedReason),
      })),
    ),
  results: (payload: unknown): Section<StudentResult> =>
    parseEnvelope(payload, 'results', (data) =>
      section(data, (raw) => ({
        id: text(raw.id),
        exam: exam(raw.exam),
        attemptId: text(raw.attemptId),
        marksObtained: text(raw.marksObtained),
        totalMarks: text(raw.totalMarks),
        percentage: text(raw.percentage),
        rank: raw.rank === null ? null : count(raw.rank),
        percentile: nullableText(raw.percentile),
        grade: nullableText(raw.grade),
        outcome: text(raw.outcome),
        status: text(raw.status),
        publishedAt: nullableText(raw.publishedAt),
      })),
    ),
  proctoring: (payload: unknown): StudentProctoring =>
    parseEnvelope(payload, 'proctoring', (data) => {
      const raw = record(data);
      return {
        flaggedSnapshots: list(raw.flaggedSnapshots).map((entry) => {
          const item = record(entry);
          return {
            id: text(item.id),
            attemptId: text(item.attemptId),
            exam: exam(item.exam),
            capturedAt: text(item.capturedAt),
            flags: list(item.flags).map(text),
            reviewStatus: text(item.reviewStatus),
            reviewNote: nullableText(item.reviewNote),
          };
        }),
        events: list(raw.events).map((entry) => {
          const item = record(entry);
          return {
            id: text(item.id),
            attemptId: text(item.attemptId),
            exam: exam(item.exam),
            eventType: text(item.eventType),
            severity: text(item.severity),
            occurredAt: text(item.occurredAt),
          };
        }),
        truncated: bool(raw.truncated),
      };
    }),
  history: (payload: unknown): StudentHistory =>
    parseEnvelope(payload, 'history', (data) => {
      const raw = record(data);
      const audit = record(raw.audit);
      return {
        profileChanges: list(raw.profileChanges).map((entry) => {
          const item = record(entry);
          const by = record(item.changedBy);
          return {
            id: text(item.id),
            source: oneOf(item.source, ['ADMIN_EDIT', 'CHANGE_REQUEST'] as const),
            changeRequestId: nullableText(item.changeRequestId),
            changes: list(item.changes).map((change) => {
              const c = record(change);
              return { field: oneOf(c.field, FIELDS), from: scalar(c.from), to: scalar(c.to) };
            }),
            categoryBefore: item.categoryBefore === null ? null : category(item.categoryBefore),
            categoryAfter: item.categoryAfter === null ? null : category(item.categoryAfter),
            reason: text(item.reason),
            changedBy: { id: nullableText(by.id), name: nullableText(by.name) },
            createdAt: text(item.createdAt),
          };
        }),
        audit: { available: bool(audit.available), entries: list(audit.entries).map(auditEntry) },
      };
    }),
  update: (payload: unknown): UpdateStudentResult =>
    parseEnvelope(payload, 'student update', (data) => {
      const raw = record(data);
      return { student: detail(raw.student), ...updateFields(raw) };
    }),
  status: (payload: unknown): StudentStatusResult =>
    parseEnvelope(payload, 'status change', (data) => {
      const raw = record(data);
      return {
        student: detail(raw.student),
        changed: bool(raw.changed),
        sessionsRevoked: count(raw.sessionsRevoked),
      };
    }),
  mergePreview: (payload: unknown): MergePreview =>
    parseEnvelope(payload, 'merge preview', (data) => {
      const raw = record(data);
      return {
        source: summary(raw.source),
        target: summary(raw.target),
        toMove: counts(raw.toMove),
        conflicts: list(raw.conflicts).map((entry) => {
          const item = record(entry);
          return { code: text(item.code), message: text(item.message) };
        }),
        canMerge: bool(raw.canMerge),
      };
    }),
  merge: (payload: unknown): MergeResult =>
    parseEnvelope(payload, 'merge', (data) => {
      const raw = record(data);
      return {
        mergeId: text(raw.mergeId),
        source: detail(raw.source),
        target: detail(raw.target),
        moved: counts(raw.moved),
      };
    }),
  changeRequests: (payload: unknown): Page<ChangeRequest> =>
    parseEnvelope(payload, 'change requests', (data) => {
      const raw = record(data);
      return { items: list(raw.items).map(changeRequest), page: pageMeta(raw.page) };
    }),
  decision: (payload: unknown): DecisionResult =>
    parseEnvelope(payload, 'decision', (data) => {
      const raw = record(data);
      return {
        request: changeRequest(raw.request),
        update: raw.update === null ? null : updateFields(record(raw.update)),
      };
    }),
};

import {
  bool,
  count,
  list,
  nullableText,
  oneOf,
  pageMeta,
  parseEnvelope,
  record,
  ShapeError,
  text,
} from '@/services/api/response-narrowing';
import { readAgeAsOf } from '@/services/registration/registration-parsers';
import { type Gender } from '@/types/registration';
import {
  ACTIVATION_STATUSES,
  type ActivationDetails,
  CATEGORY_REVIEW_REASONS,
  type CategoryPreview,
  CONSENT_STATUSES,
  DELIVERY_STATUSES,
  GUARDIAN_RELATIONSHIPS,
  type OwnConsent,
  type RegistrationOutcome,
  SCHOOL_STUDENT_ACTIONS,
  SCHOOL_STUDENT_STATUSES,
  type SchoolStudentDetail,
  type SchoolStudentOptions,
  type SchoolStudentPage,
  type SchoolStudentSummary,
  type StudentCategory,
  type UpdateOutcome,
} from '@/types/school-students';

/*
 * Narrowing parsers for school student management (`{ data }` envelope). A malformed status,
 * count or id is an error, never a silent default: the page shows its error state instead.
 */

const GENDERS: readonly Gender[] = ['MALE', 'FEMALE', 'OTHER', 'PREFER_NOT_TO_SAY'];

const nullableOneOf = <T extends string>(value: unknown, allowed: readonly T[]) =>
  value === null || value === undefined ? null : oneOf(value, allowed);

function integer(value: unknown): number {
  if (typeof value !== 'number' || !Number.isInteger(value)) throw new ShapeError();
  return value;
}

const nullableInteger = (value: unknown) => (value === null ? null : integer(value));

function category(value: unknown): StudentCategory {
  const raw = record(value);
  return {
    status: oneOf(raw.status, ['ASSIGNED', 'PENDING_REVIEW'] as const),
    id: nullableText(raw.id),
    name: nullableText(raw.name),
    reviewReason: nullableOneOf(raw.reviewReason, CATEGORY_REVIEW_REASONS),
  };
}

function summary(value: unknown): SchoolStudentSummary {
  const raw = record(value);
  return {
    id: text(raw.id),
    name: text(raw.name),
    email: text(raw.email),
    mobile: text(raw.mobile),
    grade: count(raw.grade),
    category: category(raw.category),
    status: oneOf(raw.status, SCHOOL_STUDENT_STATUSES),
    activation: oneOf(raw.activation, ACTIVATION_STATUSES),
    consent: nullableOneOf(raw.consent, CONSENT_STATUSES),
    registeredBySchool: bool(raw.registeredBySchool),
    registeredAt: text(raw.registeredAt),
  };
}

function activation(value: unknown): ActivationDetails {
  const raw = record(value);
  return {
    status: oneOf(raw.status, ACTIVATION_STATUSES),
    expiresAt: nullableText(raw.expiresAt),
    lastSentAt: nullableText(raw.lastSentAt),
    sendCount: count(raw.sendCount),
    email: nullableOneOf(raw.email, DELIVERY_STATUSES),
    sms: nullableOneOf(raw.sms, DELIVERY_STATUSES),
    canResend: bool(raw.canResend),
    resendAvailableAt: nullableText(raw.resendAvailableAt),
  };
}

function detail(value: unknown): SchoolStudentDetail {
  const raw = record(value);
  const school = record(raw.school);
  const consent = record(raw.consentDetails);
  const deactivation = raw.deactivation === null ? null : record(raw.deactivation);
  return {
    ...summary(raw),
    dateOfBirth: text(raw.dateOfBirth),
    ageAtRegistration: count(raw.ageAtRegistration),
    gender: oneOf(raw.gender, GENDERS),
    parentGuardianName: text(raw.parentGuardianName),
    guardianEmail: nullableText(raw.guardianEmail),
    guardianMobile: nullableText(raw.guardianMobile),
    address: text(raw.address),
    emailVerified: bool(raw.emailVerified),
    mobileVerified: bool(raw.mobileVerified),
    school: { id: text(school.id), name: text(school.name), code: nullableText(school.code) },
    activationDetails: activation(raw.activationDetails),
    consentDetails: {
      status: nullableOneOf(consent.status, CONSENT_STATUSES),
      givenAt: nullableText(consent.givenAt),
      guardianName: nullableText(consent.guardianName),
      guardianRelationship: nullableOneOf(consent.guardianRelationship, GUARDIAN_RELATIONSHIPS),
    },
    deactivation: deactivation
      ? {
          at: text(deactivation.at),
          reason: nullableText(deactivation.reason),
          by: nullableText(deactivation.by),
        }
      : null,
    contactEditable: bool(raw.contactEditable),
    updatedAt: text(raw.updatedAt),
    allowedActions: list(raw.allowedActions).map((action) => oneOf(action, SCHOOL_STUDENT_ACTIONS)),
  };
}

export function parseSchoolStudentOptions(payload: unknown): SchoolStudentOptions {
  return parseEnvelope(payload, 'school student options', (data) => {
    const raw = record(data);
    const school = record(raw.school);
    const ageRange = record(raw.ageRange);
    const consent = record(raw.consent);
    const activationRules = record(raw.activation);
    return {
      school: {
        id: text(school.id),
        name: text(school.name),
        code: nullableText(school.code),
        city: nullableText(school.city),
      },
      grades: list(raw.grades).map((item) => {
        const grade = record(item);
        return { value: count(grade.value), label: text(grade.label) };
      }),
      genders: list(raw.genders).map((item) => {
        const gender = record(item);
        return { value: oneOf(gender.value, GENDERS), label: text(gender.label) };
      }),
      ageRange: { min: count(ageRange.min), max: count(ageRange.max) },
      ageAsOf: readAgeAsOf(raw.ageAsOf),
      categories: list(raw.categories).map((item) => {
        const entry = record(item);
        return { id: text(entry.id), name: text(entry.name) };
      }),
      statuses: list(raw.statuses).map((status) => oneOf(status, SCHOOL_STUDENT_STATUSES)),
      consent: {
        requiredBelowAge: count(consent.requiredBelowAge),
        capturedAt: oneOf(consent.capturedAt, ['FIRST_LOGIN'] as const),
      },
      activation: {
        channels: list(activationRules.channels).map((channel) =>
          oneOf(channel, ['EMAIL', 'SMS'] as const),
        ),
        linkValidHours: count(activationRules.linkValidHours),
      },
    };
  });
}

export function parseCategoryPreview(payload: unknown): CategoryPreview {
  return parseEnvelope(payload, 'category preview', (data) => {
    const raw = record(data);
    return {
      age: nullableInteger(raw.age),
      ageIssue: nullableText(raw.ageIssue),
      category: raw.category === null ? null : category(raw.category),
      consentRequired: raw.consentRequired === null ? null : bool(raw.consentRequired),
    };
  });
}

export function parseSchoolStudentPage(payload: unknown): SchoolStudentPage {
  return parseEnvelope(payload, 'school student list', (data) => {
    const raw = record(data);
    return { items: list(raw.items).map(summary), page: pageMeta(raw.page) };
  });
}

export function parseSchoolStudent(payload: unknown): SchoolStudentDetail {
  return parseEnvelope(payload, 'school student', detail);
}

export function parseRegistrationOutcome(payload: unknown): RegistrationOutcome {
  return parseEnvelope(payload, 'school student registration', (data) => {
    const raw = record(data);
    return { student: detail(raw.student), replayed: bool(raw.replayed) };
  });
}

export function parseUpdateOutcome(payload: unknown): UpdateOutcome {
  return parseEnvelope(payload, 'school student update', (data) => {
    const raw = record(data);
    return {
      student: detail(raw.student),
      updatedFields: list(raw.updatedFields).map(text),
      categoryChanged: bool(raw.categoryChanged),
      activationResent: bool(raw.activationResent),
    };
  });
}

/** Deactivate, reactivate and resend all answer with the student (plus a flag we ignore). */
export function parseStudentOfResult(payload: unknown): SchoolStudentDetail {
  return parseEnvelope(payload, 'school student change', (data) => detail(record(data).student));
}

export function parseOwnConsent(payload: unknown): OwnConsent {
  return parseEnvelope(payload, 'guardian consent', (data) => {
    const raw = record(data);
    return {
      status: oneOf(raw.status, [...CONSENT_STATUSES, 'NOT_APPLICABLE'] as const),
      statement: text(raw.statement),
      version: text(raw.version),
      relationships: list(raw.relationships).map((item) => oneOf(item, GUARDIAN_RELATIONSHIPS)),
      givenAt: nullableText(raw.givenAt),
      guardianName: nullableText(raw.guardianName),
      guardianRelationship: nullableOneOf(raw.guardianRelationship, GUARDIAN_RELATIONSHIPS),
    };
  });
}

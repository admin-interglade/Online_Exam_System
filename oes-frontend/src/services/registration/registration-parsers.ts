import { ApiError } from '@/services/api/api-error';
import {
  type AccountStatus,
  type Gender,
  type RegistrationOptions,
  type RegistrationResult,
  type RegistrationSchool,
} from '@/types/registration';
import { parseIsoDate, todayIso } from '@/utils/date';

/*
 * Narrowing parsers for the registration payloads. Responses use the backend's success
 * envelope `{ "data": … }`. Only whitelisted fields are copied; an unexpected shape becomes an
 * ApiError instead of reaching the UI half-formed.
 */

type UnknownRecord = Record<string, unknown>;

const GENDERS: readonly Gender[] = ['MALE', 'FEMALE', 'OTHER', 'PREFER_NOT_TO_SAY'];
const ACCOUNT_STATUSES: readonly AccountStatus[] = ['PENDING_PAYMENT', 'ACTIVE', 'SUSPENDED'];

function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readText(value: unknown): string | null {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : null;
}

function readInt(value: unknown): number | null {
  return typeof value === 'number' && Number.isInteger(value) ? value : null;
}

function invalid(what: string): ApiError {
  return new ApiError('unknown', { cause: `Unexpected ${what} response shape` });
}

function unwrap(payload: unknown, what: string): UnknownRecord {
  if (!isRecord(payload) || !isRecord(payload.data)) throw invalid(what);
  return payload.data;
}

function readSchool(value: unknown): RegistrationSchool | null {
  if (!isRecord(value)) return null;
  const id = readText(value.id);
  const name = readText(value.name);
  return id && name ? { id, name, city: readText(value.city) } : null;
}

function readOptions<T>(value: unknown, readValue: (raw: unknown) => T | null) {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item): Array<{ value: T; label: string }> => {
    if (!isRecord(item)) return [];
    const optionValue = readValue(item.value);
    const label = readText(item.label);
    return optionValue !== null && label ? [{ value: optionValue, label }] : [];
  });
}

const isGender = (value: unknown): value is Gender => GENDERS.includes(value as Gender);

/** The published age date; today when it is missing (an older backend counts ages on today). */
export function readAgeAsOf(value: unknown): string {
  return typeof value === 'string' && parseIsoDate(value) ? value : todayIso();
}

export function parseRegistrationOptions(payload: unknown): RegistrationOptions {
  const data = unwrap(payload, 'registration options');
  const { ageRange, passwordPolicy } = data;
  if (!isRecord(ageRange) || !isRecord(passwordPolicy)) throw invalid('registration options');
  const minAge = readInt(ageRange.min);
  const maxAge = readInt(ageRange.max);
  const minLength = readInt(passwordPolicy.minLength);
  const maxLength = readInt(passwordPolicy.maxLength);
  if (minAge === null || maxAge === null || minLength === null || maxLength === null) {
    throw invalid('registration options');
  }
  const grades = readOptions(data.grades, readInt);
  const genders = readOptions(data.genders, (raw) => (isGender(raw) ? raw : null));
  if (grades.length === 0 || genders.length === 0) throw invalid('registration options');

  return {
    schools: Array.isArray(data.schools)
      ? data.schools.flatMap((school) => readSchool(school) ?? [])
      : [],
    grades,
    genders,
    ageRange: { min: minAge, max: maxAge },
    ageAsOf: readAgeAsOf(data.ageAsOf),
    passwordPolicy: { minLength, maxLength },
  };
}

export function parseRegistrationResult(payload: unknown): RegistrationResult {
  const data = unwrap(payload, 'registration');
  const accountId = readText(data.accountId);
  const status = ACCOUNT_STATUSES.find((value) => value === data.status);
  const { category } = data;
  if (!accountId || !status || !isRecord(category)) throw invalid('registration');

  if (category.status === 'ASSIGNED') {
    const id = readText(category.id);
    const name = readText(category.name);
    if (!id || !name) throw invalid('registration');
    return { accountId, status, category: { status: 'ASSIGNED', id, name } };
  }
  if (category.status === 'PENDING_REVIEW') {
    return { accountId, status, category: { status: 'PENDING_REVIEW', id: null, name: null } };
  }
  throw invalid('registration');
}

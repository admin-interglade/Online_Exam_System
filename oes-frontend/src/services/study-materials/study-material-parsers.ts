import {
  DEFAULT_MATERIAL_LIMITS,
  DIFFICULTIES,
  MATERIAL_TYPES,
  STATUSES,
  VISIBILITY_TYPES,
} from '@/constants/study-materials';
import { ApiError } from '@/services/api/api-error';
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
import {
  type CodedOption,
  type MaterialAction,
  type MaterialDifficulty,
  type MaterialDownload,
  type MaterialOptions,
  type MaterialPreview,
  type MaterialStatus,
  type MaterialType,
  type MaterialVisibility,
  type Named,
  type Page,
  type SectionOption,
  type StudentFilterOptions,
  type StudentMaterial,
  type StudentMaterialPage,
  type StudentMaterialSummary,
  type StudyMaterial,
  type StudyMaterialSummary,
  type VisibilityType,
} from '@/types/study-materials';

/*
 * Parsers of the study material APIs (oes-backend docs/study-materials-api.md). A missing or
 * malformed required value throws, so a screen shows its error state instead of a guessed status.
 * The doc does not fix the shape of the coded option lists in `/options` and `meta.filters`, so
 * those accept plain strings or `{ code | value, label? }` objects.
 */

const ACTIONS: readonly MaterialAction[] = [
  'EDIT',
  'PUBLISH',
  'UNPUBLISH',
  'ARCHIVE',
  'RESTORE',
  'REPLACE_FILE',
  'SET_VISIBILITY',
  'PREVIEW',
];

function failShape<T>(what: string, read: () => T): T {
  try {
    return read();
  } catch (error) {
    if (error instanceof ShapeError) {
      throw new ApiError('unknown', { cause: `Unexpected ${what} response shape` });
    }
    throw error;
  }
}

function nullableCount(value: unknown): number | null {
  return value === null || value === undefined ? null : count(value);
}

function nullableOneOf<T extends string>(value: unknown, allowed: readonly T[]): T | null {
  return value === null || value === undefined ? null : oneOf(value, allowed);
}

function named(value: unknown): Named {
  const raw = record(value);
  return { id: text(raw.id), name: text(raw.name) };
}

function nullableNamed(value: unknown): Named | null {
  return value === null || value === undefined ? null : named(value);
}

function sections(value: unknown): SectionOption[] {
  return list(value).map((item) => {
    const raw = record(item);
    return {
      id: text(raw.id),
      name: text(raw.name),
      topics: raw.topics === undefined ? [] : list(raw.topics).map(named),
    };
  });
}

function codedOptions<T extends string>(value: unknown, allowed: readonly T[]): CodedOption<T>[] {
  if (value === undefined || value === null) return [];
  return list(value).map((item) => {
    if (typeof item === 'string') return { code: oneOf(item, allowed), label: null };
    const raw = record(item);
    return { code: oneOf(raw.code ?? raw.value, allowed), label: nullableText(raw.label) };
  });
}

function stringList(value: unknown): string[] {
  if (value === undefined || value === null) return [];
  return list(value).map((item) => {
    if (typeof item === 'string') return text(item);
    const raw = record(item);
    return text(raw.host ?? raw.code ?? raw.name ?? raw.value);
  });
}

/** `createdBy` is a name or an `{ name }` object; the doc does not say which. */
function person(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value === 'string') return value;
  if (!isRecord(value)) throw new ShapeError();
  const name = value.name ?? value.displayName;
  return typeof name === 'string' ? name : null;
}

function visibility(value: unknown): MaterialVisibility {
  const raw = record(value);
  const categories = raw.categories === undefined ? [] : list(raw.categories).map(named);
  const ids =
    raw.categoryIds === undefined ? categories.map((item) => item.id) : list(raw.categoryIds);
  return {
    type: oneOf<VisibilityType>(raw.type, VISIBILITY_TYPES),
    categoryIds: ids.map(text),
    categories,
  };
}

function summaryFields(raw: Record<string, unknown>) {
  return {
    id: text(raw.id),
    title: text(raw.title),
    description: nullableText(raw.description),
    type: oneOf<MaterialType>(raw.type, MATERIAL_TYPES),
    level: nullableNamed(raw.level),
    category: nullableNamed(raw.category),
    section: nullableNamed(raw.section),
    topic: nullableNamed(raw.topic),
    difficulty: nullableOneOf<MaterialDifficulty>(raw.difficulty, DIFFICULTIES),
    downloadAllowed: bool(raw.downloadAllowed),
    publishedAt: nullableText(raw.publishedAt),
  };
}

function readSummary(value: unknown): StudyMaterialSummary {
  const raw = record(value);
  const base = summaryFields(raw);
  return {
    ...base,
    visibility: visibility(raw.visibility),
    status: oneOf<MaterialStatus>(raw.status, STATUSES),
    hasSource: bool(raw.hasSource),
    fileName: nullableText(raw.fileName),
    fileSize: nullableCount(raw.fileSize),
    contentType: nullableText(raw.contentType),
    externalUrl: nullableText(raw.externalUrl),
    videoProvider: nullableText(raw.videoProvider),
    updatedAt: text(raw.updatedAt),
    createdAt: text(raw.createdAt),
    createdBy: person(raw.createdBy),
    allowedActions: list(raw.allowedActions).map((item) => oneOf<MaterialAction>(item, ACTIONS)),
  };
}

function readMaterial(value: unknown): StudyMaterial {
  return { ...readSummary(value), content: nullableText(record(value).content) };
}

function parsePage<TItem>(
  payload: unknown,
  what: string,
  read: (value: unknown) => TItem,
): Page<TItem> {
  return failShape(what, () => {
    const raw = record(payload);
    return { items: list(raw.data).map(read), page: pageMeta(record(raw.meta).pagination) };
  });
}

export function parseMaterialPage(payload: unknown): Page<StudyMaterialSummary> {
  return parsePage(payload, 'study material list', readSummary);
}

export function parseMaterial(payload: unknown): StudyMaterial {
  return parseEnvelope(payload, 'study material', readMaterial);
}

function limit(raw: Record<string, unknown>, key: string, fallback: number): number {
  return raw[key] === undefined || raw[key] === null ? fallback : count(raw[key]);
}

export function parseMaterialOptions(payload: unknown): MaterialOptions {
  return parseEnvelope(payload, 'study material options', (data) => {
    const raw = record(data);
    const limits = isRecord(raw.limits) ? raw.limits : {};
    return {
      levels: list(raw.levels).map(named),
      categories: list(raw.categories).map(named),
      sections: sections(raw.sections),
      types: codedOptions(raw.types, MATERIAL_TYPES),
      difficulties: codedOptions(raw.difficulties, DIFFICULTIES),
      visibilityTypes: codedOptions(raw.visibilityTypes, VISIBILITY_TYPES),
      statuses: codedOptions(raw.statuses, STATUSES),
      videoProviders: stringList(raw.videoProviders),
      limits: {
        maxFileBytes: limit(limits, 'maxFileBytes', DEFAULT_MATERIAL_LIMITS.maxFileBytes),
        maxVideoBytes: limit(limits, 'maxVideoBytes', DEFAULT_MATERIAL_LIMITS.maxVideoBytes),
        maxContentLength: limit(
          limits,
          'maxContentLength',
          DEFAULT_MATERIAL_LIMITS.maxContentLength,
        ),
      },
    };
  });
}

export function parseMaterialPreview(payload: unknown): MaterialPreview {
  return parseEnvelope(payload, 'study material preview', (data) => {
    const raw = record(data);
    return {
      accessUrl: nullableText(raw.accessUrl),
      content: nullableText(raw.content),
      externalUrl: nullableText(raw.externalUrl),
      expiresAt: nullableText(raw.expiresAt),
    };
  });
}

/** Result of creating a section or a topic. */
export function parseNamed(payload: unknown): Named {
  return parseEnvelope(payload, 'study material classification', named);
}

// Student side

function readStudentSummary(value: unknown): StudentMaterialSummary {
  return summaryFields(record(value));
}

function readFilters(value: unknown): StudentFilterOptions {
  const raw = isRecord(value) ? value : {};
  return {
    levels: raw.levels === undefined ? [] : list(raw.levels).map(named),
    categories: raw.categories === undefined ? [] : list(raw.categories).map(named),
    sections: raw.sections === undefined ? [] : sections(raw.sections),
    types: codedOptions(raw.types, MATERIAL_TYPES),
    difficulties: codedOptions(raw.difficulties, DIFFICULTIES),
  };
}

export function parseStudentMaterialPage(payload: unknown): StudentMaterialPage {
  const page = parsePage(payload, 'study material list', readStudentSummary);
  return failShape('study material list', () => ({
    ...page,
    filters: readFilters(record(record(payload).meta).filters),
  }));
}

export function parseStudentMaterial(payload: unknown): StudentMaterial {
  return parseEnvelope(payload, 'study material', (data) => {
    const raw = record(data);
    return {
      ...readStudentSummary(raw),
      content: nullableText(raw.content),
      accessUrl: nullableText(raw.accessUrl),
      expiresAt: nullableText(raw.expiresAt),
      externalUrl: nullableText(raw.externalUrl),
      fileName: nullableText(raw.fileName),
      contentType: nullableText(raw.contentType),
    };
  });
}

export function parseDownload(payload: unknown): MaterialDownload {
  return parseEnvelope(payload, 'study material download', (data) => {
    const raw = record(data);
    return {
      downloadUrl: text(raw.downloadUrl),
      fileName: nullableText(raw.fileName),
      expiresAt: nullableText(raw.expiresAt),
    };
  });
}

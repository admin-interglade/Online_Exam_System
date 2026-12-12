import {
  DEFAULT_MATERIAL_LIMITS,
  DEFAULT_VIDEO_PROVIDERS,
  FILE_EXTENSIONS,
} from '@/constants/study-materials';
import { type useForm } from '@/hooks/use-form';
import { normalizeApiError } from '@/services/api/api-error';
import {
  type MaterialDifficulty,
  type MaterialLimits,
  type MaterialMetadata,
  type MaterialType,
  type MaterialUpdate,
  type StudyMaterial,
  type VisibilityInput,
  type VisibilityType,
} from '@/types/study-materials';
import { formatBytes } from '@/utils/format-bytes';

export const TITLE_MAX = 200;
export const DESCRIPTION_MAX = 2000;

export interface MaterialFormValues extends Record<string, unknown> {
  title: string;
  description: string;
  type: MaterialType | null;
  levelId: string | null;
  categoryId: string | null;
  sectionId: string | null;
  topicId: string | null;
  difficulty: MaterialDifficulty | null;
  visibilityType: VisibilityType;
  categoryIds: string[];
  downloadAllowed: boolean;
  content: string;
  videoUrl: string;
  file: File | null;
}

export type MaterialFormErrors = Partial<Record<keyof MaterialFormValues, string>>;

export const EMPTY_VALUES: MaterialFormValues = {
  title: '',
  description: '',
  type: null,
  levelId: null,
  categoryId: null,
  sectionId: null,
  topicId: null,
  difficulty: null,
  visibilityType: 'ALL_STUDENTS',
  categoryIds: [],
  downloadAllowed: true,
  content: '',
  videoUrl: '',
  file: null,
};

export function valuesFromMaterial(material: StudyMaterial): MaterialFormValues {
  return {
    title: material.title,
    description: material.description ?? '',
    type: material.type,
    levelId: material.level?.id ?? null,
    categoryId: material.category?.id ?? null,
    sectionId: material.section?.id ?? null,
    topicId: material.topic?.id ?? null,
    difficulty: material.difficulty,
    visibilityType: material.visibility.type,
    categoryIds: material.visibility.categoryIds,
    downloadAllowed: material.downloadAllowed,
    content: material.content ?? '',
    videoUrl: material.type === 'VIDEO_LINK' ? (material.externalUrl ?? '') : '',
    file: null,
  };
}

export interface FormContext {
  limits: MaterialLimits;
  providers: readonly string[];
  /** The material being edited, when there is one. */
  material: StudyMaterial | null;
}

export function fileExtension(name: string): string {
  const dot = name.lastIndexOf('.');
  return dot < 0 ? '' : name.slice(dot).toLowerCase();
}

/** The extensions the type accepts, for the hint and the input's `accept`. */
export function allowedExtensions(type: MaterialType | null): readonly string[] {
  return (type !== null && FILE_EXTENSIONS[type]) || [];
}

/**
 * Client-side precheck of a chosen file. The backend checks the content itself; this only saves
 * a failed upload of an obviously wrong or oversized file.
 */
export function checkFile(
  file: File,
  type: MaterialType | null,
  limits: MaterialLimits = DEFAULT_MATERIAL_LIMITS,
): string | null {
  const extensions = allowedExtensions(type);
  if (extensions.length === 0) return 'Choose the material type before choosing a file.';
  if (!extensions.includes(fileExtension(file.name))) {
    return `“${file.name}” is not an accepted file type. Use ${extensions.join(', ')}.`;
  }
  if (file.size === 0) return `“${file.name}” is empty.`;
  const max = type === 'VIDEO' ? limits.maxVideoBytes : limits.maxFileBytes;
  if (file.size > max) {
    return `“${file.name}” is ${formatBytes(file.size)}; the limit is ${formatBytes(max)}.`;
  }
  return null;
}

/** True when the link is https, has no credentials and its host is (a subdomain of) a provider. */
export function isAllowedVideoUrl(
  value: string,
  providers: readonly string[] = DEFAULT_VIDEO_PROVIDERS,
): boolean {
  try {
    const url = new URL(value.trim());
    if (url.protocol !== 'https:' || url.username !== '' || url.password !== '') return false;
    const host = url.hostname.toLowerCase();
    return providers.some((provider) => {
      const suffix = provider.toLowerCase();
      return host === suffix || host.endsWith(`.${suffix}`);
    });
  } catch {
    return false;
  }
}

export function validateMaterialForm(
  values: MaterialFormValues,
  { limits, providers, material }: FormContext,
): MaterialFormErrors {
  const errors: MaterialFormErrors = {};
  const title = values.title.trim();
  if (title === '') errors.title = 'Enter a title.';
  else if (title.length > TITLE_MAX) errors.title = `Use at most ${String(TITLE_MAX)} characters.`;
  if (values.description.length > DESCRIPTION_MAX) {
    errors.description = `Use at most ${String(DESCRIPTION_MAX)} characters.`;
  }
  if (values.type === null) errors.type = 'Choose the material type.';
  if (values.topicId !== null && values.sectionId === null) {
    errors.topicId = 'Choose the section of this topic first.';
  }
  if (values.visibilityType === 'SPECIFIC_CATEGORIES') {
    if (values.categoryIds.length === 0) errors.categoryIds = 'Select at least one category.';
    else if (values.categoryIds.length > DEFAULT_MATERIAL_LIMITS.maxCategories) {
      errors.categoryIds = `Select at most ${String(DEFAULT_MATERIAL_LIMITS.maxCategories)} categories.`;
    }
  }
  if (values.visibilityType === 'NON_QUALIFIED_STUDENTS' && values.levelId === null) {
    errors.levelId = 'Choose the level: this rule is about qualifying for that level.';
  }
  if (values.type === 'ARTICLE' && values.content.length > limits.maxContentLength) {
    errors.content = `Use at most ${limits.maxContentLength.toLocaleString('en')} characters.`;
  }
  if (values.type === 'VIDEO_LINK' && values.videoUrl.trim() !== '') {
    if (!isAllowedVideoUrl(values.videoUrl, providers)) {
      errors.videoUrl = `Use an https link from ${providers.join(', ')}.`;
    }
  }
  if (values.file) {
    const problem = checkFile(values.file, values.type, limits);
    if (problem) errors.file = problem;
  }
  if (material?.hasSource && values.type !== material.type) {
    errors.type = 'The type cannot change once the material has content.';
  }
  return errors;
}

export function toMetadata(values: MaterialFormValues): MaterialMetadata {
  if (values.type === null) throw new Error('A material needs a type.');
  return {
    title: values.title.trim(),
    description: values.description.trim() === '' ? null : values.description.trim(),
    type: values.type,
    levelId: values.levelId,
    categoryId: values.categoryId,
    sectionId: values.sectionId,
    topicId: values.sectionId === null ? null : values.topicId,
    difficulty: values.difficulty,
    downloadAllowed: values.downloadAllowed,
    ...(values.type === 'ARTICLE' ? { content: values.content } : {}),
  };
}

export function toUpdate(values: MaterialFormValues, expectedUpdatedAt: string): MaterialUpdate {
  return { ...toMetadata(values), expectedUpdatedAt };
}

export function toVisibility(values: MaterialFormValues): VisibilityInput {
  return {
    type: values.visibilityType,
    categoryIds: values.visibilityType === 'SPECIFIC_CATEGORIES' ? values.categoryIds : [],
  };
}

/** A new material starts as ALL_STUDENTS, so only another rule needs the extra call. */
export function visibilityChanged(values: MaterialFormValues, material: StudyMaterial | null) {
  const current = material?.visibility ?? { type: 'ALL_STUDENTS', categoryIds: [] };
  if (values.visibilityType !== current.type) return true;
  if (values.visibilityType !== 'SPECIFIC_CATEGORIES') return false;
  const a = [...values.categoryIds].sort();
  const b = [...current.categoryIds].sort();
  return a.length !== b.length || a.some((item, index) => item !== b[index]);
}

export function videoChanged(values: MaterialFormValues, material: StudyMaterial | null): boolean {
  const url = values.videoUrl.trim();
  return values.type === 'VIDEO_LINK' && url !== '' && url !== (material?.externalUrl ?? '');
}

/** Backend field names (and the aliases the doc allows) mapped to form fields. */
const FIELD_ALIASES: Readonly<Record<string, keyof MaterialFormValues>> = {
  title: 'title',
  description: 'description',
  type: 'type',
  levelId: 'levelId',
  level: 'levelId',
  examLevelId: 'levelId',
  categoryId: 'categoryId',
  category: 'categoryId',
  sectionId: 'sectionId',
  section: 'sectionId',
  topicId: 'topicId',
  topic: 'topicId',
  difficulty: 'difficulty',
  downloadAllowed: 'downloadAllowed',
  content: 'content',
  videoUrl: 'videoUrl',
  externalUrl: 'videoUrl',
  file: 'file',
  visibility: 'visibilityType',
  'visibility.type': 'visibilityType',
  visibilityType: 'visibilityType',
  categoryIds: 'categoryIds',
  'visibility.categoryIds': 'categoryIds',
};

export interface ServerProblems {
  fields: MaterialFormErrors;
  /** Details that name no form field; shown together above the form. */
  other: string[];
}

/** Field problems from a rejected request (422 `details[]`), kept against their fields. */
export function serverProblems(error: unknown): ServerProblems {
  const apiError = normalizeApiError(error);
  const problems: ServerProblems = { fields: {}, other: [] };
  for (const { field, issue } of apiError.fieldErrors) {
    const target = FIELD_ALIASES[field];
    if (target && !problems.fields[target]) problems.fields[target] = issue;
    else if (issue !== '') problems.other.push(field ? `${field}: ${issue}` : issue);
  }
  return problems;
}

const CODE_MESSAGE: Readonly<Record<string, string>> = {
  STUDY_MATERIAL_TYPE_LOCKED:
    'The type cannot change once the material has content. Create a new material instead.',
  STUDY_MATERIAL_ARCHIVED: 'This material is archived. Restore it before changing it.',
  STUDY_MATERIAL_CLASSIFICATION_INVALID:
    'The level, category, section or topic is not valid together. Check the highlighted fields.',
  STUDY_MATERIAL_FILE_REJECTED: 'The file was rejected. Choose another file.',
  STUDY_MATERIAL_VIDEO_URL_INVALID: 'The video link is not from an allowed provider.',
  STUDY_MATERIAL_NOT_PUBLISHABLE:
    'The material is published and these changes would make it incomplete. Check the highlighted fields.',
};

export function saveFailure(error: unknown): string {
  const apiError = normalizeApiError(error);
  const byCode = apiError.code ? CODE_MESSAGE[apiError.code] : undefined;
  if (byCode) return byCode;
  switch (apiError.kind) {
    case 'validation':
      return 'Check the highlighted fields and try again.';
    case 'forbidden':
      return 'You do not have permission to change study materials.';
    case 'notFound':
      return 'This material no longer exists.';
    case 'network':
      return 'The server could not be reached. Check your connection and try again.';
    default:
      return 'The material could not be saved. Try again.';
  }
}

/** A save that lost the race with another editor (409 STUDY_MATERIAL_CONFLICT). */
export function isStaleUpdate(error: unknown): boolean {
  const apiError = normalizeApiError(error);
  return (
    apiError.code === 'STUDY_MATERIAL_CONFLICT' || (apiError.kind === 'conflict' && !apiError.code)
  );
}

/** Wraps the selected text in the article editor; returns the new text and the new selection. */
export function wrapSelection(
  value: string,
  start: number,
  end: number,
  before: string,
  after: string,
  placeholder: string,
): { value: string; start: number; end: number } {
  const selected = value.slice(start, end) || placeholder;
  const next = `${value.slice(0, start)}${before}${selected}${after}${value.slice(end)}`;
  return {
    value: next,
    start: start + before.length,
    end: start + before.length + selected.length,
  };
}

/** Names shown against a backend detail that has no form field of its own. */
export const FIELD_LABEL: Readonly<Record<string, string>> = {
  title: 'Title',
  description: 'Description',
  type: 'Type',
  levelId: 'Level',
  level: 'Level',
  categoryId: 'Category',
  category: 'Category',
  sectionId: 'Section',
  section: 'Section',
  topicId: 'Topic',
  topic: 'Topic',
  difficulty: 'Difficulty',
  content: 'Article content',
  file: 'File',
  source: 'Content',
  videoUrl: 'Video link',
  externalUrl: 'Video link',
  visibility: 'Visibility',
  'visibility.type': 'Visibility',
  'visibility.categoryIds': 'Categories',
  categoryIds: 'Categories',
};

export type MaterialForm = ReturnType<typeof useForm<MaterialFormValues>>;

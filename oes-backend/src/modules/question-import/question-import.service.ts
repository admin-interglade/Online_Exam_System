import { createHash, randomUUID } from 'node:crypto';

import type { Kysely } from 'kysely';
import { z } from 'zod';

import { AppError } from '../../common/errors/app-error.js';
import { hasAllPermissions, type Principal } from '../../common/security/principal.js';
import { requireTenant } from '../../common/security/tenant.js';
import {
  detectFileType,
  generateStorageKey,
  MIME_BY_TYPE,
} from '../../common/security/upload-policy.js';
import type { TenantSettingsProvider } from '../../config/settings.js';
import type { Database } from '../../database/schema.js';
import { withTransaction } from '../../database/transaction.js';
import type { ObjectStorageProvider } from '../../integrations/storage/object-storage.js';
import type { Auditor } from '../../observability/audit/audit-service.js';

import {
  type ImageZip,
  ImportFileProblem,
  parseQuestionFile,
  readImageZip,
  readMultipart,
  reportFile,
  templateCsv,
  templateXlsx,
  type UploadedPart,
} from './question-import.files.js';
import { QuestionImportRepository } from './question-import.repository.js';
import {
  ANSWER_TYPES,
  type AnswerType,
  AUTO_APPROVE_SETTING_KEY,
  AUTO_APPROVED_REVIEW_STATUS,
  checkImageUrl,
  classifyDuplicate,
  COMPLEXITIES,
  type Complexity,
  type DuplicateCandidate,
  imageKey,
  IMPORT_LIMITS,
  IMPORTED_REVIEW_STATUS,
  type ImportedReviewStatus,
  type ImportField,
  isUnsafePath,
  parseAnswer,
  parseMarks,
  REVIEW_PERMISSION,
  toCandidate,
} from './question-import.rules.js';
import type { ImportResultDto, ImportRowDto } from './question-import.schemas.js';

export interface QuestionImportDeps {
  readonly db: Kysely<Database>;
  readonly audit: Auditor;
  readonly storage: ObjectStorageProvider;
  /** Reads `questions.import-auto-approve`; without it auto-approval is never allowed. */
  readonly settings?: TenantSettingsProvider;
}

export interface DownloadFile {
  readonly body: Buffer;
  readonly contentType: string;
  readonly fileName: string;
}

/** A repeated upload of identical files within this time returns the earlier import. */
const REPLAY_WINDOW_MS = 24 * 60 * 60 * 1000;
const TEXT_PREVIEW = 300;
const XLSX_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const sha256 = (...parts: Uint8Array[]) => {
  const hash = createHash('sha256');
  for (const part of parts) hash.update(part);
  return hash.digest('hex');
};

/** A row that passed validation, ready to be saved unless it is a duplicate. */
interface Draft {
  readonly categoryId: string;
  readonly complexity: Complexity;
  readonly stem: string;
  readonly explanation: string | null;
  readonly marks: number;
  readonly answerType: AnswerType;
  readonly answerText: string;
  readonly answer: { value: number; numerator?: number; denominator?: number };
  readonly imageUrl: string | null;
  readonly image: { bytes: Uint8Array; type: 'png' | 'jpeg' | 'gif' | 'webp' } | null;
  readonly topic: string | null;
  /** Null: usable at every level. */
  readonly examLevelId: string | null;
}

interface RowOutcome {
  readonly rowNumber: number;
  readonly questionText: string | null;
  readonly category: string | null;
  readonly complexity: string | null;
  readonly answerType: string | null;
  readonly issues: { field: string | null; message: string }[];
  readonly draft: Draft | null;
  duplicate: 'NONE' | 'EXACT' | 'SIMILAR';
  duplicateReason: string | null;
}

interface CategoryRef {
  readonly id: string;
  readonly code: string;
  readonly name: string;
  readonly active: boolean;
}

/** Exam levels by id, upper-case code and lower-case name. */
export interface LevelLookup {
  readonly byId: ReadonlyMap<string, CategoryRef>;
  readonly byCode: ReadonlyMap<string, CategoryRef>;
  readonly byName: ReadonlyMap<string, CategoryRef>;
}

const NO_LEVELS: LevelLookup = { byId: new Map(), byCode: new Map(), byName: new Map() };

const clip = (text: string | undefined, max = TEXT_PREVIEW) =>
  text === undefined || text === '' ? null : text.slice(0, max);

/** Checks one file row. No database access: categories and the image ZIP are passed in. */
export function validateRow(
  rowNumber: number,
  values: Partial<Record<ImportField, string>>,
  categories: { byId: ReadonlyMap<string, CategoryRef>; byCode: ReadonlyMap<string, CategoryRef> },
  zip: ImageZip | null,
  levels: LevelLookup = NO_LEVELS,
): RowOutcome {
  const issues: { field: string | null; message: string }[] = [];
  const problem = (field: ImportField, message: string) => issues.push({ field, message });
  const required = (field: ImportField) => {
    const value = values[field];
    if (value === undefined) problem(field, `${field} is required.`);
    return value;
  };

  const categoryText = required('category');
  let category: CategoryRef | undefined;
  if (categoryText !== undefined) {
    category = UUID.test(categoryText)
      ? categories.byId.get(categoryText.toLowerCase())
      : categories.byCode.get(categoryText.toUpperCase());
    if (!category) {
      problem('category', `The category "${categoryText.slice(0, 50)}" does not exist.`);
    } else if (!category.active) {
      problem(
        'category',
        `The category "${category.name}" is inactive and cannot receive questions.`,
      );
    }
  }

  const complexityText = required('complexity');
  const complexity = complexityText?.toUpperCase();
  const validComplexity = COMPLEXITIES.find((value) => value === complexity);
  if (complexityText !== undefined && !validComplexity) {
    problem('complexity', `Complexity must be ${COMPLEXITIES.join(', ')}.`);
  }

  const stem = required('question_text');
  if (stem !== undefined && stem.length > IMPORT_LIMITS.maxQuestionTextLength) {
    problem(
      'question_text',
      `The question is longer than ${String(IMPORT_LIMITS.maxQuestionTextLength)} characters.`,
    );
  }

  const typeText = required('answer_type');
  const validType = ANSWER_TYPES.find((value) => value === typeText?.toUpperCase());
  if (typeText !== undefined && !validType) {
    problem('answer_type', `Answer type must be ${ANSWER_TYPES.join(', ')}.`);
  }

  const answerText = required('answer_text');
  let answer: Draft['answer'] | undefined;
  if (answerText !== undefined && validType) {
    const parsed = parseAnswer(validType, answerText);
    if (parsed.ok) answer = parsed.answer;
    else problem('answer_text', parsed.issue);
  }

  const marksText = required('marks');
  let marks: number | undefined;
  if (marksText !== undefined) {
    const parsed = parseMarks(marksText);
    if (parsed.ok) marks = parsed.marks;
    else problem('marks', parsed.issue);
  }

  const explanation = values.explanation;
  if (explanation !== undefined && explanation.length > IMPORT_LIMITS.maxExplanationLength) {
    problem(
      'explanation',
      `The explanation is longer than ${String(IMPORT_LIMITS.maxExplanationLength)} characters.`,
    );
  }

  let imageUrl: string | null = null;
  let image: Draft['image'] = null;
  const reference = values.image_reference;
  if (reference !== undefined) {
    if (/^https?:\/\//i.test(reference)) {
      const checked = checkImageUrl(reference);
      if (checked.ok) imageUrl = checked.url;
      else problem('image_reference', checked.issue);
    } else if (
      reference.length > IMPORT_LIMITS.maxImageReferenceLength ||
      isUnsafePath(reference)
    ) {
      problem(
        'image_reference',
        'The image reference must be an https:// URL or a plain file name from the ZIP.',
      );
    } else if (!zip) {
      problem(
        'image_reference',
        `"${reference}" refers to an image in the ZIP, but no image ZIP was uploaded.`,
      );
    } else {
      const key = imageKey(reference);
      const bytes = zip.byPath.get(key) ?? (key.includes('/') ? undefined : zip.byName.get(key));
      const type = bytes ? detectFileType(bytes.subarray(0, 16)) : null;
      if (!bytes) {
        problem(
          'image_reference',
          `The image "${reference}" was not found in the ZIP (or its name is not unique).`,
        );
      } else if (type !== 'png' && type !== 'jpeg' && type !== 'gif' && type !== 'webp') {
        problem('image_reference', `"${reference}" is not a PNG, JPEG, GIF or WebP image.`);
      } else {
        image = { bytes, type };
      }
    }
  }

  const topic = values.topic ?? null;
  if (topic !== null && topic.length > IMPORT_LIMITS.maxTopicLength) {
    problem(
      'topic',
      `The topic is longer than ${String(IMPORT_LIMITS.maxTopicLength)} characters.`,
    );
  }

  let examLevelId: string | null = null;
  const levelText = values.exam_level;
  if (levelText !== undefined) {
    const level = UUID.test(levelText)
      ? levels.byId.get(levelText.toLowerCase())
      : (levels.byCode.get(levelText.toUpperCase()) ?? levels.byName.get(levelText.toLowerCase()));
    if (!level) {
      problem('exam_level', `The exam level "${levelText.slice(0, 50)}" does not exist.`);
    } else if (!level.active) {
      problem('exam_level', `The exam level "${level.name}" is inactive.`);
    } else {
      examLevelId = level.id;
    }
  }

  const draft: Draft | null =
    issues.length === 0 &&
    category &&
    validComplexity &&
    stem !== undefined &&
    validType &&
    answerText !== undefined &&
    answer &&
    marks !== undefined
      ? {
          categoryId: category.id,
          complexity: validComplexity,
          stem,
          explanation: explanation ?? null,
          marks,
          answerType: validType,
          answerText,
          answer,
          imageUrl,
          image,
          topic,
          examLevelId,
        }
      : null;

  return {
    rowNumber,
    questionText: clip(stem),
    category: clip(categoryText, 100),
    complexity: clip(complexityText, 20),
    answerType: clip(typeText, 20),
    issues,
    draft,
    duplicate: 'NONE',
    duplicateReason: null,
  };
}

/**
 * Marks duplicates among valid rows, in file order: against existing questions and against
 * earlier valid rows of the same file. EXACT rows are skipped; SIMILAR rows are still
 * imported (the reviewer sees the flag in the report and the question metadata).
 */
export function markDuplicates(
  outcomes: readonly RowOutcome[],
  existing: readonly DuplicateCandidate[],
): void {
  const seen: DuplicateCandidate[] = [...existing];
  for (const row of outcomes) {
    const { draft } = row;
    if (!draft) continue;
    const candidate = toCandidate(
      draft.stem,
      draft.categoryId,
      draft.complexity,
      `row ${String(row.rowNumber)}`,
    );
    const verdict = classifyDuplicate(candidate, seen);
    if (verdict.kind !== 'NONE') {
      row.duplicate = verdict.kind;
      row.duplicateReason = verdict.reason;
    }
    if (verdict.kind !== 'EXACT') seen.push(candidate);
  }
}

type Action = 'IMPORTED' | 'SKIPPED' | 'REJECTED';

const actionOf = (row: RowOutcome): Action =>
  !row.draft ? 'REJECTED' : row.duplicate === 'EXACT' ? 'SKIPPED' : 'IMPORTED';

/** Builds the API result from per-row outcomes (`action` null for a preview). */
function toResult(
  outcomes: readonly RowOutcome[],
  importId: string | null,
  saved: boolean,
  replayed = false,
  reviewStatus: ImportedReviewStatus = IMPORTED_REVIEW_STATUS,
): ImportResultDto {
  const rows: ImportRowDto[] = outcomes.map((row) => {
    const action = actionOf(row);
    return {
      rowNumber: row.rowNumber,
      questionText: row.questionText,
      category: row.category,
      complexity: row.complexity,
      answerType: row.answerType,
      validation: row.draft ? 'VALID' : 'INVALID',
      duplicate: row.duplicate,
      duplicateReason: row.duplicateReason,
      action: saved ? action : null,
      reviewStatus: saved && action === 'IMPORTED' ? reviewStatus : null,
      issues: row.issues,
    };
  });
  return summarize(rows, importId, saved, replayed, outcomes.map(actionOf));
}

function summarize(
  rows: ImportRowDto[],
  importId: string | null,
  saved: boolean,
  replayed: boolean,
  actions: readonly (Action | null)[],
): ImportResultDto {
  const importable = actions.filter((action) => action === 'IMPORTED').length;
  const failed = rows.filter((row) => row.validation === 'INVALID').length;
  const exact = rows.filter((row) => row.duplicate === 'EXACT').length;
  const similar = rows.filter((row) => row.duplicate === 'SIMILAR').length;
  const outcome = importable === 0 ? 'FAILED' : failed + exact > 0 ? 'PARTIAL' : 'SUCCESS';
  return {
    importId,
    outcome,
    summary: {
      totalRows: rows.length,
      importedCount: saved ? importable : null,
      failedCount: failed,
      exactDuplicateCount: exact,
      similarDuplicateCount: similar,
      pendingReviewCount: saved
        ? rows.filter((row) => row.reviewStatus === IMPORTED_REVIEW_STATUS).length
        : null,
    },
    errorReportAvailable: saved && rows.some(needsReport),
    replayed,
    rows,
  };
}

const needsReport = (row: ImportRowDto) =>
  row.validation === 'INVALID' || row.duplicate !== 'NONE' || row.action !== 'IMPORTED';

/**
 * Bulk question import for Portal and Organization Admins. A file is checked row by row
 * (preview saves nothing); an import saves the valid, non-duplicate rows as PENDING_REVIEW
 * questions and records every row's result, which is also the source of the error report.
 */
export class QuestionImportService {
  constructor(private readonly deps: QuestionImportDeps) {}

  private organizationOf(principal: Principal): string {
    return requireTenant(principal).organizationId;
  }

  async template(format: 'xlsx' | 'csv'): Promise<DownloadFile> {
    return format === 'xlsx'
      ? {
          body: await templateXlsx(),
          contentType: XLSX_TYPE,
          fileName: 'question-import-template.xlsx',
        }
      : {
          body: templateCsv(),
          contentType: 'text/csv; charset=utf-8',
          fileName: 'question-import-template.csv',
        };
  }

  /** Reads the multipart request; file problems become 413 / 415 / 422 with the field named. */
  private async readRequest(body: Buffer, contentType: string) {
    try {
      const { file, images, autoApprove } = await readMultipart(body, contentType);
      const parsed = await parseQuestionFile(file);
      const zip = images ? readImageZip(images) : null;
      return { file, images, parsed, zip, autoApprove };
    } catch (error) {
      if (!(error instanceof ImportFileProblem)) throw error;
      const details = [{ field: error.field, issue: error.message }];
      if (error.status === 'too-large')
        throw new AppError('PAYLOAD_TOO_LARGE', { message: error.message, details });
      if (error.status === 'unsupported')
        throw new AppError('UNSUPPORTED_MEDIA_TYPE', { message: error.message, details });
      throw new AppError('BULK_UPLOAD_INVALID_FILE', { message: error.message, details });
    }
  }

  private async evaluate(
    repository: QuestionImportRepository,
    organizationId: string,
    parsed: Awaited<ReturnType<typeof parseQuestionFile>>,
    zip: ImageZip | null,
  ) {
    const categories = await repository.listCategories(organizationId);
    const refs = categories.map((row) => ({
      id: row.id,
      code: row.code.toUpperCase(),
      name: row.name,
      active: row.is_active,
    }));
    const lookup = {
      byId: new Map(refs.map((ref) => [ref.id.toLowerCase(), ref])),
      byCode: new Map(refs.map((ref) => [ref.code, ref])),
    };
    const levelRefs = (await repository.listLevels(organizationId)).map((row) => ({
      id: row.id,
      code: row.code.toUpperCase(),
      name: row.name,
      active: row.is_active,
    }));
    const levels: LevelLookup = {
      byId: new Map(levelRefs.map((ref) => [ref.id.toLowerCase(), ref])),
      byCode: new Map(levelRefs.map((ref) => [ref.code, ref])),
      byName: new Map(levelRefs.map((ref) => [ref.name.toLowerCase(), ref])),
    };
    const outcomes = parsed.rows.map((row) =>
      validateRow(row.rowNumber, row.values, lookup, zip, levels),
    );
    const usedCategories = [
      ...new Set(outcomes.flatMap((row) => (row.draft ? [row.draft.categoryId] : []))),
    ];
    const stored = await repository.candidates(
      organizationId,
      usedCategories,
      IMPORT_LIMITS.maxDuplicateCandidates,
    );
    markDuplicates(
      outcomes,
      stored.flatMap((row) =>
        row.category_id
          ? [
              toCandidate(
                row.stem,
                row.category_id,
                row.difficulty,
                'an existing question in the question bank',
              ),
            ]
          : [],
      ),
    );
    return outcomes;
  }

  /** Checks a file and returns row-level results. Nothing is saved. */
  async preview(principal: Principal, body: Buffer, contentType: string): Promise<ImportResultDto> {
    const organizationId = this.organizationOf(principal);
    const { parsed, zip } = await this.readRequest(body, contentType);
    const outcomes = await this.evaluate(
      new QuestionImportRepository(this.deps.db),
      organizationId,
      parsed,
      zip,
    );
    return toResult(outcomes, null, false);
  }

  /**
   * Imports a file. Valid, non-duplicate rows are saved as PENDING_REVIEW questions; every
   * other row is reported and skipped (partial import). Uploading identical files again shortly
   * after a successful import returns that import instead of importing twice.
   */
  async import(principal: Principal, body: Buffer, contentType: string): Promise<ImportResultDto> {
    const organizationId = this.organizationOf(principal);
    const { file, images, parsed, zip, autoApprove } = await this.readRequest(body, contentType);
    const reviewStatus = autoApprove
      ? await this.autoApprovedStatus(principal, organizationId)
      : IMPORTED_REVIEW_STATUS;
    const fileSha = sha256(file.bytes);
    const imagesSha = images ? sha256(images.bytes) : '';
    const replayAfter = () => new Date(Date.now() - REPLAY_WINDOW_MS);

    const earlier = await new QuestionImportRepository(this.deps.db).findRecentByFiles(
      organizationId,
      fileSha,
      imagesSha,
      replayAfter(),
    );
    if (earlier) return { ...(await this.load(organizationId, earlier.id)), replayed: true };

    const uploaded = new Map<Uint8Array, string>();
    const outcomesForUpload = await this.evaluate(
      new QuestionImportRepository(this.deps.db),
      organizationId,
      parsed,
      zip,
    );
    // Images go to storage before the transaction (no external calls inside one); keys that end
    // up unused are deleted afterwards.
    for (const row of outcomesForUpload) {
      const image = row.draft?.image;
      if (!image || uploaded.has(image.bytes)) continue;
      const key = generateStorageKey(organizationId, 'question-images', image.type);
      await this.deps.storage.putObject({
        key,
        body: Buffer.from(image.bytes),
        contentType: MIME_BY_TYPE[image.type],
        checksumSha256: sha256(image.bytes),
      });
      uploaded.set(image.bytes, key);
    }
    const keyOf = (draft: Draft) =>
      draft.image ? (uploaded.get(draft.image.bytes) ?? null) : null;

    let result: ImportResultDto;
    let used = new Set<string>();
    try {
      ({ result, used } = await withTransaction(this.deps.db, async (trx) => {
        const repository = new QuestionImportRepository(trx);
        await repository.lockOrganization(organizationId);
        const raced = await repository.findRecentByFiles(
          organizationId,
          fileSha,
          imagesSha,
          replayAfter(),
        );
        if (raced) {
          return {
            result: {
              ...(await this.loadWith(repository, organizationId, raced.id)),
              replayed: true,
            },
            used: new Set<string>(),
          };
        }
        // Checked again under the lock: another import may have saved the same questions.
        const outcomes = await this.evaluate(repository, organizationId, parsed, zip);
        const importId = randomUUID();
        const imported = outcomes.filter((row) => actionOf(row) === 'IMPORTED');
        const questionIds = new Map(imported.map((row) => [row.rowNumber, randomUUID()]));
        const stored = toResult(outcomes, importId, true, false, reviewStatus);
        await repository.insertImport({
          id: importId,
          organization_id: organizationId,
          created_by: principal.userId,
          file_name: file.name,
          file_format: parsed.format,
          file_sha256: fileSha,
          images_sha256: imagesSha,
          outcome: stored.outcome,
          total_rows: stored.summary.totalRows,
          imported_count: stored.summary.importedCount ?? 0,
          failed_count: stored.summary.failedCount,
          exact_duplicate_count: stored.summary.exactDuplicateCount,
          similar_duplicate_count: stored.summary.similarDuplicateCount ?? 0,
        });
        const keys = new Set<string>();
        await repository.insertQuestions(
          imported.flatMap((row) => {
            const { draft } = row;
            const id = questionIds.get(row.rowNumber);
            if (!draft || !id) return [];
            const imageKey = keyOf(draft);
            if (imageKey) keys.add(imageKey);
            return [
              {
                id,
                organization_id: organizationId,
                category_id: draft.categoryId,
                exam_level_id: draft.examLevelId,
                type: 'NUMERIC' as const,
                stem: draft.stem,
                explanation: draft.explanation,
                difficulty: draft.complexity,
                subject: null,
                topic: draft.topic,
                default_marks: draft.marks,
                answer_key: JSON.stringify({
                  answerType: draft.answerType,
                  text: draft.answerText,
                  ...draft.answer,
                  tolerance: 0,
                }),
                media_storage_key: imageKey,
                metadata: JSON.stringify({
                  source: 'BULK_IMPORT',
                  importId,
                  rowNumber: row.rowNumber,
                  ...(draft.imageUrl ? { imageUrl: draft.imageUrl } : {}),
                  ...(row.duplicate === 'SIMILAR' ? { similarity: row.duplicateReason } : {}),
                }),
                review_status: reviewStatus,
                ...(reviewStatus === AUTO_APPROVED_REVIEW_STATUS
                  ? { reviewed_by: principal.userId, reviewed_at: new Date() }
                  : {}),
                created_by: principal.userId,
                updated_by: principal.userId,
              },
            ];
          }),
        );
        await repository.insertRows(
          outcomes.map((row, index) => {
            const dto = stored.rows[index];
            return {
              import_id: importId,
              row_number: row.rowNumber,
              question_text: row.questionText,
              category: row.category,
              complexity: row.complexity,
              answer_type: row.answerType,
              validation: dto?.validation ?? 'INVALID',
              duplicate: row.duplicate,
              duplicate_reason: row.duplicateReason,
              action: actionOf(row),
              review_status: dto?.reviewStatus ?? null,
              question_id: questionIds.get(row.rowNumber) ?? null,
              issues: JSON.stringify(row.issues),
            };
          }),
        );
        return { result: stored, used: keys };
      }));
    } catch (error) {
      await this.discard(uploaded.values(), new Set());
      throw error;
    }
    await this.discard(uploaded.values(), used);
    if (!result.replayed) {
      await this.deps.audit.record({
        action: 'questions.import.completed',
        outcome: 'success',
        resource: { type: 'question-import', id: result.importId },
        metadata: { ...result.summary, outcome: result.outcome, reviewStatus },
      });
    }
    return result;
  }

  /**
   * `autoApprove` saves questions as APPROVED only when the importer may review questions AND the
   * organization turned `questions.import-auto-approve` on. Otherwise the request is refused
   * (403) rather than silently importing as PENDING_REVIEW, so the importer knows.
   */
  private async autoApprovedStatus(
    principal: Principal,
    organizationId: string,
  ): Promise<ImportedReviewStatus> {
    if (!hasAllPermissions(principal, [REVIEW_PERMISSION])) {
      throw AppError.forbidden(
        'You may not approve questions, so you cannot import them as approved.',
        'question-import-auto-approve-permission',
      );
    }
    const allowed = await this.deps.settings?.get(
      { organizationId, schoolId: null },
      AUTO_APPROVE_SETTING_KEY,
      z.boolean(),
    );
    if (allowed !== true) {
      throw AppError.forbidden(
        'Importing questions as approved is turned off. Turn on "Approve imported questions" in System settings, or review them in the question bank.',
        'question-import-auto-approve-disabled',
      );
    }
    return AUTO_APPROVED_REVIEW_STATUS;
  }

  /** Deletes uploaded images that no saved question uses. Failures are not fatal. */
  private async discard(keys: Iterable<string>, used: ReadonlySet<string>): Promise<void> {
    for (const key of keys) {
      if (used.has(key)) continue;
      try {
        await this.deps.storage.deleteObject(key);
      } catch {
        // An orphaned private object is harmless; the import result stands.
      }
    }
  }

  /** A stored import with its rows (also how a timed-out import is looked up). */
  async get(principal: Principal, id: string): Promise<ImportResultDto> {
    return this.load(this.organizationOf(principal), id);
  }

  private load(organizationId: string, id: string): Promise<ImportResultDto> {
    return this.loadWith(new QuestionImportRepository(this.deps.db), organizationId, id);
  }

  private async loadWith(
    repository: QuestionImportRepository,
    organizationId: string,
    id: string,
  ): Promise<ImportResultDto> {
    const record = await repository.findImport(organizationId, id);
    if (!record) throw AppError.notFound('import');
    const stored = await repository.listRows(id);
    const rows: ImportRowDto[] = stored.map((row) => ({
      rowNumber: row.row_number,
      questionText: row.question_text,
      category: row.category,
      complexity: row.complexity,
      answerType: row.answer_type,
      validation: row.validation,
      duplicate: row.duplicate,
      duplicateReason: row.duplicate_reason,
      action: row.action,
      reviewStatus: row.review_status,
      issues: row.issues,
    }));
    return summarize(
      rows,
      record.id,
      true,
      false,
      stored.map((row) => row.action),
    );
  }

  /** The error report of an import: one line per problem or flagged row. */
  async report(principal: Principal, id: string, format: 'csv' | 'xlsx'): Promise<DownloadFile> {
    const result = await this.get(principal, id);
    const lines: string[][] = [];
    for (const row of result.rows) {
      if (!needsReport(row)) continue;
      const outcome = row.action ?? 'REJECTED';
      const text = row.questionText ?? '';
      for (const issue of row.issues) {
        lines.push([String(row.rowNumber), text, issue.field ?? '', issue.message, outcome]);
      }
      if (row.duplicate !== 'NONE') {
        lines.push([
          String(row.rowNumber),
          text,
          'question_text',
          `${row.duplicate === 'EXACT' ? 'Exact duplicate' : 'Possible duplicate'}: ${row.duplicateReason ?? ''}`,
          outcome,
        ]);
      }
    }
    if (lines.length === 0) throw AppError.notFound('error report');
    const body = await reportFile(lines, format);
    await this.deps.audit.record({
      action: 'questions.import.report.downloaded',
      outcome: 'success',
      resource: { type: 'question-import', id },
      metadata: { format },
    });
    return {
      body,
      contentType: format === 'csv' ? 'text/csv; charset=utf-8' : XLSX_TYPE,
      fileName: `question-import-${id.slice(0, 8)}-errors.${format}`,
    };
  }
}

export type { UploadedPart };

import ExcelJS from 'exceljs';

import { AppError } from '../../common/errors/app-error.js';
import type { Principal } from '../../common/security/principal.js';
import { detectFileType } from '../../common/security/upload-policy.js';
import { withTransaction } from '../../database/transaction.js';
import { centralOf, clock, level3Exam, Level3Repository, record } from '../level3/index.js';

import { type ImportRecord, Level3ResultsRepository } from './level3-results.repository.js';
import {
  headerKey,
  IMPORT_COLUMNS,
  IMPORT_MAX_BYTES,
  IMPORT_MAX_ROWS,
  type ImportStudent,
  type RawImportRow,
  scoreProblem,
  validateImportRows,
} from './level3-results.rules.js';
import { effectiveConfig, entryOpen, type ResultsDeps } from './level3-results.shared.js';
import type { ImportError } from './level3-results.tables.js';

export const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const ERRORS_RETURNED = 200;
const META_SHEET = 'Exam';
const DATA_SHEET = 'Results';

export interface XlsxFile {
  readonly fileName: string;
  readonly contentType: string;
  readonly body: Buffer;
}

const fileProblem = (message: string, status: 'invalid' | 'type' | 'size' = 'invalid') => {
  if (status === 'type') return new AppError('UNSUPPORTED_MEDIA_TYPE', { message });
  if (status === 'size') return new AppError('PAYLOAD_TOO_LARGE', { message });
  return AppError.validation([{ field: 'file', issue: message }], message);
};

/** The text of a cell; formulas are reported, never read. */
function cellText(cell: ExcelJS.Cell): { text: string; formula: boolean } {
  const value = cell.value as unknown;
  if (value === null || value === undefined) return { text: '', formula: false };
  if (typeof value === 'string') return { text: value, formula: false };
  if (typeof value === 'number' || typeof value === 'boolean') {
    return { text: String(value), formula: false };
  }
  if (value instanceof Date) return { text: value.toISOString(), formula: false };
  if (typeof value === 'object') {
    const object = value as Record<string, unknown>;
    if ('formula' in object || 'sharedFormula' in object) return { text: '', formula: true };
    if (Array.isArray(object.richText)) {
      const parts = object.richText as { text?: unknown }[];
      return {
        text: parts.map((part) => (typeof part.text === 'string' ? part.text : '')).join(''),
        formula: false,
      };
    }
    if (typeof object.text === 'string') return { text: object.text, formula: false };
    if (typeof object.error === 'string') return { text: object.error, formula: false };
  }
  return { text: '', formula: false };
}

/**
 * Level 3 bulk result import (docs/level3-results-api.md, decision 9): an exam-specific Excel
 * template, row-level validation before anything is stored, a confirmation step that revalidates
 * and writes DRAFT results in one transaction, and a downloadable error report. Cells are never
 * trusted: formulas are rejected and every value is checked on the server.
 */
export class Level3ImportService {
  constructor(private readonly deps: ResultsDeps) {}

  private get level3() {
    return new Level3Repository(this.deps.db);
  }

  private get repository() {
    return new Level3ResultsRepository(this.deps.db);
  }

  // ==========================================================================================
  // Template
  // ==========================================================================================

  async template(principal: Principal, examId: string): Promise<XlsxFile> {
    const caller = centralOf(principal);
    const exam = await level3Exam(this.level3, caller.organizationId, examId);
    await this.repository.syncAttendance(exam.id);
    const config = await effectiveConfig(this.repository, exam.id);
    const students = await this.repository.importStudents(exam.id);

    const workbook = new ExcelJS.Workbook();
    workbook.creator = 'Online Examination System';
    workbook.created = new Date();
    const sheet = workbook.addWorksheet(DATA_SHEET);
    sheet.columns = [
      { header: IMPORT_COLUMNS.roll, key: 'roll', width: 18 },
      { header: IMPORT_COLUMNS.application, key: 'application', width: 24 },
      { header: IMPORT_COLUMNS.score, key: 'score', width: 12 },
      { header: IMPORT_COLUMNS.remarks, key: 'remarks', width: 40 },
    ];
    sheet.getRow(1).font = { bold: true };
    sheet.views = [{ state: 'frozen', ySplit: 1 }];
    // The template lists the students who can receive a result (present, not finalized).
    for (const student of students
      .filter(
        (row) =>
          row.attendance === 'PRESENT' &&
          (row.result_status === null || row.result_status === 'DRAFT'),
      )
      .sort((a, b) => a.roll_number.localeCompare(b.roll_number))
      .slice(0, IMPORT_MAX_ROWS)) {
      sheet.addRow({
        roll: student.roll_number,
        application: student.application_number,
        score: null,
        remarks: null,
      });
    }

    const meta = workbook.addWorksheet(META_SHEET, { state: 'hidden' });
    meta.addRow(['Exam ID', 'Exam name', 'Maximum marks']);
    meta.addRow([exam.id, exam.title, config.maximumMarks]);

    const help = workbook.addWorksheet('Instructions');
    for (const line of [
      `Level 3 results for: ${exam.title}`,
      `Enter the Score for each student in the "${DATA_SHEET}" sheet (0 to ${String(config.maximumMarks)}, up to 2 decimals).`,
      'Roll Number, Application Number and Score are required; Remarks is optional.',
      'Do not change the Roll Number or Application Number, and do not use formulas.',
      'Each student can appear only once. Only students marked present can receive a result.',
    ]) {
      help.addRow([line]);
    }
    help.getColumn(1).width = 110;
    help.getRow(1).font = { bold: true };

    const body = Buffer.from(await workbook.xlsx.writeBuffer());
    return {
      fileName: `level3-results-template.xlsx`,
      contentType: XLSX_MIME,
      body,
    };
  }

  // ==========================================================================================
  // Upload and validation
  // ==========================================================================================

  async upload(principal: Principal, examId: string, file: { name: string; bytes: Buffer }) {
    const caller = centralOf(principal);
    const exam = await level3Exam(this.level3, caller.organizationId, examId);
    if (file.bytes.byteLength === 0) throw fileProblem('Choose the result file to upload.');
    if (file.bytes.byteLength > IMPORT_MAX_BYTES) {
      throw fileProblem('The file is larger than 5 MB.', 'size');
    }
    if (
      !file.name.toLowerCase().endsWith('.xlsx') ||
      detectFileType(file.bytes.subarray(0, 16)) !== 'zip'
    ) {
      throw fileProblem('Upload an Excel (.xlsx) file.', 'type');
    }

    await this.repository.syncAttendance(exam.id);
    const config = await effectiveConfig(this.repository, exam.id);
    const rows = await this.parse(file.bytes, exam.id);
    const students = await this.repository.importStudents(exam.id);
    const lookup = new Map<string, ImportStudent>(
      students.map((student) => [
        student.roll_number.toUpperCase(),
        {
          studentId: student.student_id,
          allocationId: student.allocation_id,
          applicationNumber: student.application_number,
          attendance: student.attendance,
          resultStatus: student.result_status,
        },
      ]),
    );
    const validation = validateImportRows(rows, {
      maximumMarks: config.maximumMarks,
      students: lookup,
      entryOpen: entryOpen(config, clock(this.deps)),
    });
    const totalRows = rows.length;
    const validRows = totalRows - validation.invalidRows;
    const status = validRows > 0 ? 'VALIDATION_COMPLETED' : 'VALIDATION_FAILED';
    const importId = await this.repository.insertImport({
      organizationId: caller.organizationId,
      examId: exam.id,
      uploadedBy: caller.userId,
      fileName: file.name.slice(0, 200),
      totalRows,
      validRows,
      invalidRows: validation.invalidRows,
      status,
      rows: validation.valid,
      errors: validation.errors,
    });
    await record(this.deps, {
      action: 'level3.result-import.uploaded',
      outcome: 'success',
      resource: { type: 'level3-result-import', id: importId },
      metadata: { examId: exam.id, totalRows, validRows, invalidRows: validation.invalidRows },
    });
    return this.dto({
      id: importId,
      status,
      total_rows: totalRows,
      valid_rows: validRows,
      invalid_rows: validation.invalidRows,
      errors: validation.errors,
    });
  }

  /** Reads the Results sheet: header check, rows, formulas flagged. */
  private async parse(bytes: Buffer, examId: string): Promise<RawImportRow[]> {
    const workbook = new ExcelJS.Workbook();
    try {
      await workbook.xlsx.load(bytes as unknown as ExcelJS.Buffer);
    } catch {
      throw fileProblem('The file could not be read. Upload the downloaded template (.xlsx).');
    }
    const meta = workbook.getWorksheet(META_SHEET);
    if (meta) {
      const id = cellText(meta.getCell('A2')).text.trim();
      if (id !== '' && id !== examId) {
        throw fileProblem(
          'This template belongs to another exam. Download the template of this exam.',
        );
      }
    }
    const sheet = workbook.getWorksheet(DATA_SHEET) ?? workbook.worksheets[0];
    if (!sheet) throw fileProblem('The file has no sheet.');

    const columns = new Map<string, number>();
    sheet.getRow(1).eachCell((cell, index) => {
      const key = headerKey(cellText(cell).text);
      if (key !== '' && !columns.has(key)) columns.set(key, index);
    });
    const need = [IMPORT_COLUMNS.roll, IMPORT_COLUMNS.application, IMPORT_COLUMNS.score];
    const missing = need.filter((name) => !columns.has(headerKey(name)));
    if (missing.length > 0) {
      throw fileProblem(`Missing required columns: ${missing.join(', ')}.`);
    }
    const at = (name: string) => columns.get(headerKey(name));
    const read = (row: ExcelJS.Row, name: string) => {
      const index = at(name);
      return index === undefined ? { text: '', formula: false } : cellText(row.getCell(index));
    };

    const rows: RawImportRow[] = [];
    const last = sheet.actualRowCount > 0 ? sheet.rowCount : 1;
    for (let number = 2; number <= last; number += 1) {
      const row = sheet.getRow(number);
      const cells = [
        { name: IMPORT_COLUMNS.roll, ...read(row, IMPORT_COLUMNS.roll) },
        { name: IMPORT_COLUMNS.application, ...read(row, IMPORT_COLUMNS.application) },
        { name: IMPORT_COLUMNS.score, ...read(row, IMPORT_COLUMNS.score) },
        { name: IMPORT_COLUMNS.remarks, ...read(row, IMPORT_COLUMNS.remarks) },
      ];
      // A row with a roll number or application number but no score is still an error; a row with
      // only the pre-filled identity is an unfilled template line and is skipped as blank.
      const hasInput = cells.some((cell) => cell.formula || cell.text.trim() !== '');
      const identityOnly =
        cells[2]?.text.trim() === '' &&
        cells[3]?.text.trim() === '' &&
        !cells.some((cell) => cell.formula);
      if (!hasInput || identityOnly) continue;
      rows.push({
        row: number,
        roll: cells[0]?.text ?? '',
        application: cells[1]?.text ?? '',
        score: cells[2]?.text ?? '',
        remarks: cells[3]?.text ?? '',
        formulaIn: cells.filter((cell) => cell.formula).map((cell) => cell.name),
      });
      if (rows.length > IMPORT_MAX_ROWS) {
        throw fileProblem(`The file has more than ${String(IMPORT_MAX_ROWS)} rows.`);
      }
    }
    if (rows.length === 0) throw fileProblem('The file has no result rows.');
    return rows;
  }

  // ==========================================================================================
  // Status, error report, confirm
  // ==========================================================================================

  private async owned(principal: Principal, importId: string): Promise<ImportRecord> {
    const caller = centralOf(principal);
    const found = await this.repository.importById(importId);
    if (!found) throw AppError.notFound('import');
    await level3Exam(this.level3, caller.organizationId, found.exam_id);
    return found;
  }

  private dto(row: {
    id: string;
    status: ImportRecord['status'];
    total_rows: number;
    valid_rows: number;
    invalid_rows: number;
    errors: readonly ImportError[];
  }) {
    return {
      importId: row.id,
      status: row.status,
      totalRows: row.total_rows,
      validRows: row.valid_rows,
      invalidRows: row.invalid_rows,
      errors: row.errors.slice(0, ERRORS_RETURNED).map((error) => ({
        row: error.row,
        field: error.field,
        value: error.value,
        message: error.message,
      })),
    };
  }

  async get(principal: Principal, importId: string) {
    return this.dto(await this.owned(principal, importId));
  }

  async errorReport(principal: Principal, importId: string): Promise<XlsxFile> {
    const found = await this.owned(principal, importId);
    const workbook = new ExcelJS.Workbook();
    workbook.creator = 'Online Examination System';
    const sheet = workbook.addWorksheet('Errors');
    sheet.columns = [
      { header: 'Row', key: 'row', width: 8 },
      { header: 'Field', key: 'field', width: 22 },
      { header: 'Value', key: 'value', width: 24 },
      { header: 'Message', key: 'message', width: 70 },
    ];
    sheet.getRow(1).font = { bold: true };
    // Plain string cells, never formulas, so a value such as "=SUM(A1)" stays text.
    for (const error of found.errors) sheet.addRow(error);
    return {
      fileName: 'level3-result-import-errors.xlsx',
      contentType: XLSX_MIME,
      body: Buffer.from(await workbook.xlsx.writeBuffer()),
    };
  }

  async confirm(principal: Principal, importId: string, allowPartial: boolean) {
    const caller = centralOf(principal);
    const found = await this.owned(principal, importId);
    const now = clock(this.deps);

    const outcome = await withTransaction(this.deps.db, async (trx) => {
      const repository = new Level3ResultsRepository(trx);
      const imported = await repository.importById(importId, true);
      if (!imported) throw AppError.notFound('import');
      if (imported.status === 'COMPLETED') {
        return {
          processed: imported.processed_count,
          failed: imported.failed_count,
          status: imported.status,
          written: false,
        };
      }
      if (imported.status === 'PROCESSING') throw new AppError('IMPORT_IN_PROGRESS');
      if (imported.status === 'VALIDATION_FAILED' || imported.valid_rows === 0) {
        throw new AppError('IMPORT_HAS_ERRORS', {
          details: [{ field: 'file', issue: 'The file has no valid rows to import.' }],
        });
      }
      const stored = await repository.lockConfig(caller.organizationId, found.exam_id);
      if (stored.results_finalized_at) {
        throw new AppError('RESULT_FINALIZED', {
          details: [{ field: 'examId', issue: 'The results are finalized.' }],
        });
      }
      const config = await effectiveConfig(repository, found.exam_id, stored);

      // Revalidate against the current state: attendance, results and the window may have changed.
      const students = new Map(
        (await repository.importStudents(found.exam_id)).map((row) => [row.student_id, row]),
      );
      const open = entryOpen(config, now);
      const valid = imported.rows.filter((row) => {
        const student = students.get(row.studentId);
        return (
          open &&
          student !== undefined &&
          student.attendance === 'PRESENT' &&
          (student.result_status === null || student.result_status === 'DRAFT') &&
          scoreProblem(row.score, config.maximumMarks) === null
        );
      });
      const failed = imported.invalid_rows + (imported.rows.length - valid.length);
      if (failed > 0) {
        if (!allowPartial) {
          throw new AppError('IMPORT_HAS_ERRORS', {
            details: [
              {
                field: 'file',
                issue: `${String(failed)} rows are invalid. Fix the file or confirm a partial import.`,
              },
            ],
          });
        }
        if (!config.allowPartialImport) {
          throw new AppError('IMPORT_HAS_ERRORS', {
            details: [
              { field: 'allowPartial', issue: 'Partial import is not enabled for this exam.' },
            ],
          });
        }
      }
      const written = await repository.upsertImportedDrafts({
        organizationId: caller.organizationId,
        examId: found.exam_id,
        importId,
        maximumMarks: config.maximumMarks,
        by: caller.userId,
        rows: valid,
      });
      await repository.completeImport(importId, {
        status: 'COMPLETED',
        processed: written,
        failed,
        at: now,
      });
      return { processed: written, failed, status: 'COMPLETED' as const, written: true };
    });
    if (outcome.written) {
      await record(this.deps, {
        action: 'level3.result-import.confirmed',
        outcome: 'success',
        resource: { type: 'level3-result-import', id: importId },
        metadata: { examId: found.exam_id, processed: outcome.processed, failed: outcome.failed },
      });
    }
    return { processed: outcome.processed, failed: outcome.failed, status: outcome.status };
  }
}

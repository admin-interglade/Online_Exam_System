import ExcelJS from 'exceljs';

import { detectFileType } from '../../common/security/upload-policy.js';
import { GENDERS, GRADES } from '../auth/index.js';
import type { StudentField } from '../school-students/index.js';

import {
  ERROR_DETAILS_HEADER,
  HEADER_BY_FIELD,
  headerRole,
  ORIGINAL_ROW_HEADER,
  REQUIRED_FIELDS,
  TEMPLATE_COLUMNS,
} from './bulk-upload.columns.js';

/**
 * Reading and writing bulk-registration files (ADR 0013): `.xlsx` (Office Open XML) and `.csv`
 * (RFC 4180, UTF-8, comma or semicolon separated). The file type comes from the bytes, never
 * from the name or the Content-Type alone (docs/security.md, upload policy).
 */

export type FileFormat = 'XLSX' | 'CSV';

export const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
export const CSV_MIME = 'text/csv';

/** Content types browsers send for these files (CSV is often reported as Excel on Windows). */
export const ACCEPTED_CONTENT_TYPES = [
  XLSX_MIME,
  CSV_MIME,
  'application/csv',
  'application/vnd.ms-excel',
  'application/octet-stream',
] as const;

export type FileProblemCode =
  | 'UNSUPPORTED_FORMAT'
  | 'EXTENSION_MISMATCH'
  | 'EMPTY_FILE'
  | 'UNREADABLE'
  | 'MISSING_COLUMNS'
  | 'DUPLICATE_COLUMNS'
  | 'NO_ROWS'
  | 'TOO_MANY_ROWS';

/** A problem with the file as a whole: nothing is stored and no row is checked. */
export class FileProblem extends Error {
  constructor(
    readonly code: FileProblemCode,
    message: string,
    readonly columns: readonly string[] = [],
  ) {
    super(message);
    this.name = 'FileProblem';
  }
}

export interface ParsedRow {
  /** Row number in the file, the header being row 1. */
  readonly rowNumber: number;
  /** Cell text per template field; blank cells are absent. */
  readonly values: Partial<Record<StudentField, string>>;
  /** The "Original Row" column of a failed-rows file, when present. */
  readonly originalRow: number | null;
}

export interface ParsedFile {
  readonly format: FileFormat;
  readonly rows: readonly ParsedRow[];
  /** Header cells we did not recognise (reported, never read). */
  readonly ignoredColumns: readonly string[];
}

/** XLSX when the bytes are a ZIP container, CSV when they are UTF-8 text; otherwise `null`. */
export function detectFormat(body: Uint8Array): FileFormat | null {
  if (body.byteLength === 0) return null;
  const detected = detectFileType(body.subarray(0, 16));
  if (detected === 'zip') return 'XLSX';
  if (detected !== null) return null;
  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(body.subarray(0, 65_536));
    // Binary files that happen to decode (rare) still carry NUL bytes.
    return text.includes('\u0000') ? null : 'CSV';
  } catch {
    // A multi-byte character cut at 64 KiB is still text; decode the whole file to be sure.
    try {
      new TextDecoder('utf-8', { fatal: true }).decode(body);
      return 'CSV';
    } catch {
      return null;
    }
  }
}

export function extensionFormat(fileName: string): FileFormat | null {
  const lower = fileName.toLowerCase();
  if (lower.endsWith('.xlsx')) return 'XLSX';
  if (lower.endsWith('.csv')) return 'CSV';
  return null;
}

/** Undoes the formula-injection guard our own reports add (`'=…`, `'+…`). */
function unguard(value: string): string {
  return /^'[=+\-@]/.test(value) ? value.slice(1) : value;
}

/** RFC 4180 records. Quotes may contain separators and newlines; `""` is a quote. */
export function parseCsv(text: string, separator = ','): string[][] {
  const records: string[][] = [];
  let record: string[] = [];
  let field = '';
  let quoted = false;
  let index = 0;
  const input = text.startsWith('\uFEFF') ? text.slice(1) : text;
  while (index < input.length) {
    const character = input[index] ?? '';
    if (quoted) {
      if (character === '"') {
        if (input[index + 1] === '"') {
          field += '"';
          index += 1;
        } else {
          quoted = false;
        }
      } else {
        field += character;
      }
    } else if (character === '"' && field === '') {
      quoted = true;
    } else if (character === separator) {
      record.push(field);
      field = '';
    } else if (character === '\n' || character === '\r') {
      record.push(field);
      records.push(record);
      record = [];
      field = '';
      if (character === '\r' && input[index + 1] === '\n') index += 1;
    } else {
      field += character;
    }
    index += 1;
  }
  if (field !== '' || record.length > 0) {
    record.push(field);
    records.push(record);
  }
  return records;
}

function csvSeparator(firstLine: string): string {
  return !firstLine.includes(',') && firstLine.includes(';') ? ';' : ',';
}

/** Plain text of an Excel cell value (dates as YYYY-MM-DD, formulas by their result). */
export function cellText(value: ExcelJS.CellValue): string {
  if (value === null || value === undefined) return '';
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? '' : value.toISOString().slice(0, 10);
  }
  if (typeof value === 'string') return value;
  if (typeof value === 'number') {
    return Number.isInteger(value) ? value.toFixed(0) : String(value);
  }
  if (typeof value === 'boolean') return value ? 'TRUE' : 'FALSE';
  if ('richText' in value) return value.richText.map((part) => part.text).join('');
  if ('formula' in value || 'sharedFormula' in value) {
    const result = (value as { result?: ExcelJS.CellValue }).result;
    return result === undefined ? '' : cellText(result);
  }
  if ('text' in value && typeof value.text === 'string') return value.text;
  if ('hyperlink' in value && typeof value.hyperlink === 'string') {
    return value.hyperlink.replace(/^mailto:/i, '');
  }
  return '';
}

/** Header analysis shared by both formats. */
function mapHeaders(headers: readonly string[]) {
  const roles = headers.map((header) => headerRole(header));
  const seen = new Map<string, number>();
  const duplicates: string[] = [];
  roles.forEach((role, index) => {
    if (role === null) return;
    if (seen.has(role)) duplicates.push(headers[index] ?? role);
    seen.set(role, index);
  });
  if (duplicates.length > 0) {
    throw new FileProblem(
      'DUPLICATE_COLUMNS',
      `These columns appear more than once: ${duplicates.join(', ')}.`,
      duplicates,
    );
  }
  const missing = REQUIRED_FIELDS.filter((field) => !roles.includes(field));
  if (missing.length > 0) {
    const names = missing.map((field) => HEADER_BY_FIELD[field]);
    throw new FileProblem(
      'MISSING_COLUMNS',
      `Required columns are missing: ${names.join(', ')}. Download the template and keep its header row.`,
      names,
    );
  }
  const ignoredColumns = headers.filter(
    (header, index) => roles[index] === null && header.trim() !== '',
  );
  return { roles, ignoredColumns };
}

function toRow(
  rowNumber: number,
  cells: readonly string[],
  roles: readonly ReturnType<typeof headerRole>[],
): ParsedRow | null {
  const values: Partial<Record<StudentField, string>> = {};
  let originalRow: number | null = null;
  let any = false;
  for (const [index, role] of roles.entries()) {
    const text = unguard((cells[index] ?? '').trim());
    if (role === null || role === 'errorDetails' || text === '') continue;
    if (role === 'originalRow') {
      originalRow = /^\d{1,7}$/.test(text) ? Number(text) : null;
      continue;
    }
    values[role] = text;
    any = true;
  }
  return any ? { rowNumber, values, originalRow } : null;
}

function limitRows(rows: ParsedRow[], maxRows: number): ParsedRow[] {
  if (rows.length === 0) {
    throw new FileProblem('NO_ROWS', 'The file has a header row but no student rows.');
  }
  if (rows.length > maxRows) {
    throw new FileProblem(
      'TOO_MANY_ROWS',
      `The file has ${String(rows.length)} student rows; the limit is ${String(maxRows)} per file. Split it into smaller files.`,
    );
  }
  return rows;
}

export async function parseFile(
  body: Uint8Array,
  format: FileFormat,
  maxRows: number,
): Promise<ParsedFile> {
  return format === 'XLSX' ? parseXlsx(body, maxRows) : parseCsvFile(body, maxRows);
}

function parseCsvFile(body: Uint8Array, maxRows: number): ParsedFile {
  const text = new TextDecoder('utf-8').decode(body);
  const firstLine = text.replace(/^\uFEFF/, '').split(/\r?\n/, 1)[0] ?? '';
  const records = parseCsv(text, csvSeparator(firstLine));
  const [header = [], ...data] = records;
  if (header.every((cell) => cell.trim() === '')) {
    throw new FileProblem('EMPTY_FILE', 'The file is empty.');
  }
  const { roles, ignoredColumns } = mapHeaders(header);
  // Count before building rows, so a huge file fails fast.
  if (data.length > maxRows * 2 + 1_000) {
    throw new FileProblem(
      'TOO_MANY_ROWS',
      `The file has more than ${String(maxRows)} student rows. Split it into smaller files.`,
    );
  }
  const rows: ParsedRow[] = [];
  data.forEach((cells, index) => {
    const row = toRow(index + 2, cells, roles);
    if (row) rows.push(row);
  });
  return { format: 'CSV', rows: limitRows(rows, maxRows), ignoredColumns };
}

async function parseXlsx(body: Uint8Array, maxRows: number): Promise<ParsedFile> {
  const workbook = new ExcelJS.Workbook();
  try {
    await workbook.xlsx.load(Buffer.from(body) as unknown as ArrayBuffer);
  } catch {
    throw new FileProblem('UNREADABLE', 'The file is not a readable Excel (.xlsx) workbook.');
  }
  const sheet = workbook.getWorksheet('Students') ?? workbook.worksheets[0];
  if (!sheet || sheet.actualRowCount === 0) {
    throw new FileProblem('EMPTY_FILE', 'The workbook has no student sheet or it is empty.');
  }
  if (sheet.actualRowCount > maxRows * 2 + 1_000) {
    throw new FileProblem(
      'TOO_MANY_ROWS',
      `The file has more than ${String(maxRows)} student rows. Split it into smaller files.`,
    );
  }
  const width = sheet.actualColumnCount;
  const read = (row: ExcelJS.Row) =>
    Array.from({ length: width }, (_, index) => cellText(row.getCell(index + 1).value));
  const { roles, ignoredColumns } = mapHeaders(read(sheet.getRow(1)));
  const rows: ParsedRow[] = [];
  sheet.eachRow({ includeEmpty: false }, (row, rowNumber) => {
    if (rowNumber === 1) return;
    const parsed = toRow(rowNumber, read(row), roles);
    if (parsed) rows.push(parsed);
  });
  return { format: 'XLSX', rows: limitRows(rows, maxRows), ignoredColumns };
}

// --- writing ------------------------------------------------------------------------------------

/** Cells that a spreadsheet would run as a formula are written as text (CSV injection guard). */
function guard(value: string): string {
  return /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
}

function csvCell(value: string): string {
  const text = guard(value);
  return /[",\r\n;]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/** UTF-8 CSV with a byte-order mark, so Excel opens non-ASCII names correctly. */
export function toCsv(rows: readonly (readonly string[])[]): Buffer {
  const text = rows.map((row) => row.map(csvCell).join(',')).join('\r\n');
  return Buffer.from(`\uFEFF${text}\r\n`, 'utf8');
}

export interface SheetSpec {
  readonly name: string;
  readonly headers: readonly string[];
  readonly rows: readonly (readonly string[])[];
  readonly widths?: readonly number[];
}

async function workbookBuffer(workbook: ExcelJS.Workbook): Promise<Buffer> {
  return Buffer.from(await workbook.xlsx.writeBuffer());
}

function addSheet(workbook: ExcelJS.Workbook, spec: SheetSpec): ExcelJS.Worksheet {
  const sheet = workbook.addWorksheet(spec.name, {
    views: [{ state: 'frozen', ySplit: 1 }],
  });
  sheet.columns = spec.headers.map((header, index) => ({
    header,
    width: spec.widths?.[index] ?? Math.min(Math.max(header.length + 4, 14), 60),
    // Text format keeps leading "+" and zeros, and stops dates turning into numbers.
    style: { numFmt: '@' },
  }));
  sheet.getRow(1).font = { bold: true };
  for (const row of spec.rows) sheet.addRow([...row]);
  return sheet;
}

/** A workbook of plain-text sheets (reports). */
export async function toXlsx(sheets: readonly SheetSpec[]): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'Online Examination System';
  for (const spec of sheets) addSheet(workbook, spec);
  return workbookBuffer(workbook);
}

const templateHeader = (column: (typeof TEMPLATE_COLUMNS)[number]) =>
  column.required ? `${column.header} *` : column.header;

const SAMPLE_ROW = TEMPLATE_COLUMNS.map((column) => column.example);

/** The template's sample row, recognised so it is never registered by mistake. */
export function isSampleRow(values: Partial<Record<StudentField, string>>): boolean {
  return TEMPLATE_COLUMNS.every(
    (column) => (values[column.field] ?? '').toLowerCase() === column.example.toLowerCase(),
  );
}

interface WorksheetWithValidations {
  dataValidations: { add(range: string, validation: ExcelJS.DataValidation): void };
}

function hasValidations(
  sheet: ExcelJS.Worksheet,
): sheet is ExcelJS.Worksheet & WorksheetWithValidations {
  const candidate = (sheet as unknown as Partial<WorksheetWithValidations>).dataValidations;
  return typeof candidate?.add === 'function';
}

const columnLetter = (index: number) => String.fromCharCode('A'.charCodeAt(0) + index);

/**
 * The registration template: a "Students" sheet (headers, the sample row, dropdowns for grade
 * and gender, text-formatted cells) and an "Instructions" sheet describing every column.
 */
export async function templateXlsx(maxRows: number): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'Online Examination System';
  const sheet = addSheet(workbook, {
    name: 'Students',
    headers: TEMPLATE_COLUMNS.map(templateHeader),
    rows: [SAMPLE_ROW],
    widths: [24, 16, 8, 20, 24, 30, 18, 32, 28, 18],
  });
  TEMPLATE_COLUMNS.forEach((column, index) => {
    sheet.getCell(1, index + 1).note = column.description;
  });
  const lastRow = maxRows + 1;
  const range = (field: StudentField) => {
    const letter = columnLetter(TEMPLATE_COLUMNS.findIndex((column) => column.field === field));
    return `${letter}2:${letter}${String(lastRow)}`;
  };
  if (hasValidations(sheet)) {
    sheet.dataValidations.add(range('grade'), {
      type: 'list',
      allowBlank: true,
      formulae: [`"${GRADES.join(',')}"`],
      showErrorMessage: true,
      errorTitle: 'Grade',
      error: 'Choose a grade from 1 to 12.',
    });
    sheet.dataValidations.add(range('gender'), {
      type: 'list',
      allowBlank: true,
      formulae: [`"${GENDERS.join(',')}"`],
      showErrorMessage: true,
      errorTitle: 'Gender',
      error: `Choose ${GENDERS.join(', ')}.`,
    });
  }

  const instructions = addSheet(workbook, {
    name: 'Instructions',
    headers: ['Column', 'Required', 'Description and format', 'Example'],
    rows: TEMPLATE_COLUMNS.map((column) => [
      column.header,
      column.required ? 'Yes' : 'No',
      column.description,
      column.example,
    ]),
    widths: [24, 10, 90, 28],
  });
  const notes = [
    '',
    'How to use this file',
    `• Enter one student per row on the Students sheet, up to ${String(maxRows)} rows. Keep the header row as it is.`,
    '• Delete the sample row (Rahul Sharma) before uploading; it is never registered.',
    '• Grade and Gender have dropdowns. Dates must be typed as YYYY-MM-DD.',
    '• Every student is registered in your school; there is no school column.',
    '• Email addresses and mobile numbers must be unique, within the file and across existing accounts. Rows that match an existing account are skipped, never overwritten.',
    '• The category is assigned automatically from the date of birth and grade.',
    '• After you confirm, each student receives an activation link by email and SMS.',
    '• You can also save this sheet as CSV (UTF-8) and upload that.',
  ];
  for (const line of notes) instructions.addRow([line]);
  return workbookBuffer(workbook);
}

export function templateCsv(): Buffer {
  return toCsv([TEMPLATE_COLUMNS.map(templateHeader), SAMPLE_ROW]);
}

export { ERROR_DETAILS_HEADER, ORIGINAL_ROW_HEADER };

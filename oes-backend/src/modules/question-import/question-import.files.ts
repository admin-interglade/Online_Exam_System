import ExcelJS from 'exceljs';
import { unzipSync } from 'fflate';

import { detectFileType, sanitizeDisplayFileName } from '../../common/security/upload-policy.js';
import {
  cellText,
  detectFormat,
  extensionFormat,
  type FileFormat,
  parseCsv,
  toCsv,
  toXlsx,
} from '../school-bulk-uploads/bulk-upload.files.js';

import {
  ANSWER_TYPES,
  COMPLEXITIES,
  EXAMPLE_MARKER,
  headerField,
  imageKey,
  IMPORT_LIMITS,
  type ImportField,
  isImageName,
  isUnsafePath,
  REQUIRED_FIELDS,
} from './question-import.rules.js';

export type { FileFormat };

/**
 * A problem with an uploaded file as a whole: nothing is checked row by row and nothing is
 * saved. `field` names the part of the request (`file`, `file.columns`, `images`).
 */
export class ImportFileProblem extends Error {
  constructor(
    readonly field: string,
    message: string,
    readonly status: 'invalid' | 'too-large' | 'unsupported' = 'invalid',
  ) {
    super(message);
    this.name = 'ImportFileProblem';
  }
}

export interface UploadedPart {
  readonly name: string;
  readonly bytes: Buffer;
}

// --- multipart ----------------------------------------------------------------------------------

/** Reads `file` and the optional `images` part of a multipart body (size limits applied). */
export async function readMultipart(
  body: Buffer,
  contentType: string,
): Promise<{ file: UploadedPart; images: UploadedPart | null; autoApprove: boolean }> {
  let form: FormData;
  try {
    // The body is already bounded by the route's raw-body limit, so buffering it is safe.
    form = await new Request('http://localhost/', {
      method: 'POST',
      headers: { 'content-type': contentType },
      body: new Uint8Array(body),
      // eslint-disable-next-line @typescript-eslint/no-deprecated
    }).formData();
  } catch {
    throw new ImportFileProblem(
      'file',
      'The upload could not be read. Send multipart/form-data with a "file" part.',
      'unsupported',
    );
  }
  const part = async (name: string, limit: number): Promise<UploadedPart | null> => {
    const values = form.getAll(name);
    if (values.length === 0) return null;
    const [value] = values;
    if (values.length > 1 || !(value instanceof File)) {
      throw new ImportFileProblem(name, `Send exactly one "${name}" file.`);
    }
    if (value.size > limit) {
      throw new ImportFileProblem(
        name,
        `The ${name === 'file' ? 'question file' : 'image ZIP'} is larger than ${String(Math.floor(limit / 1024 / 1024))} MB.`,
        'too-large',
      );
    }
    return {
      name: sanitizeDisplayFileName(value.name),
      bytes: Buffer.from(await value.arrayBuffer()),
    };
  };
  const file = await part('file', IMPORT_LIMITS.maxFileBytes);
  if (!file || file.bytes.byteLength === 0) {
    throw new ImportFileProblem('file', 'Choose the question file (.xlsx or .csv) to upload.');
  }
  const images = await part('images', IMPORT_LIMITS.maxZipBytes);
  // Optional text field: "true" asks to save the questions as APPROVED (still subject to the
  // permission and setting checks in the service).
  const flags = form.getAll('autoApprove');
  const [flag] = flags;
  if (flags.length > 1 || (flag !== undefined && flag !== 'true' && flag !== 'false')) {
    throw new ImportFileProblem('autoApprove', 'autoApprove must be "true" or "false".');
  }
  return {
    file,
    images: images && images.bytes.byteLength > 0 ? images : null,
    autoApprove: flag === 'true',
  };
}

// --- question file ------------------------------------------------------------------------------

export interface FileRow {
  /** Row number in the file, the header being row 1. */
  readonly rowNumber: number;
  readonly values: Partial<Record<ImportField, string>>;
}

export interface ParsedQuestionFile {
  readonly format: FileFormat;
  readonly rows: readonly FileRow[];
}

/** Undoes the formula-injection guard our own reports add (`'=…`). */
const unguard = (value: string) => (/^'[=+\-@]/.test(value) ? value.slice(1) : value);

function mapHeaders(headers: readonly string[]): (ImportField | null)[] {
  const fields = headers.map(headerField);
  const seen = new Set<ImportField>();
  for (const [index, field] of fields.entries()) {
    if (field === null) continue;
    if (seen.has(field)) {
      throw new ImportFileProblem(
        'file.columns',
        `The column "${headers[index] ?? field}" appears more than once (or twice under another name).`,
      );
    }
    seen.add(field);
  }
  const missing = REQUIRED_FIELDS.filter((field) => !seen.has(field));
  if (missing.length > 0) {
    throw new ImportFileProblem(
      'file.columns',
      `Required columns are missing: ${missing.join(', ')}. Download the template and keep its header row.`,
    );
  }
  return fields;
}

function toRow(
  rowNumber: number,
  cells: readonly string[],
  fields: readonly (ImportField | null)[],
): FileRow | null {
  const values: Partial<Record<ImportField, string>> = {};
  let any = false;
  for (const [index, field] of fields.entries()) {
    const text = unguard((cells[index] ?? '').trim());
    if (field === null || text === '') continue;
    values[field] = text;
    any = true;
  }
  if (!any) return null;
  // The template's example rows are never imported.
  if (values.question_text?.startsWith(EXAMPLE_MARKER)) return null;
  return { rowNumber, values };
}

function limitRows(rows: FileRow[]): FileRow[] {
  if (rows.length === 0) {
    throw new ImportFileProblem('file', 'The file has a header row but no question rows.');
  }
  if (rows.length > IMPORT_LIMITS.maxRows) {
    throw new ImportFileProblem(
      'file',
      `The file has ${String(rows.length)} question rows; the limit is ${String(IMPORT_LIMITS.maxRows)} per file. Split it into smaller files.`,
    );
  }
  return rows;
}

const TOO_MANY_RAW_ROWS = IMPORT_LIMITS.maxRows * 2 + 1000;

/** Parses an uploaded question file. The type comes from the bytes, not the name alone. */
export async function parseQuestionFile(file: UploadedPart): Promise<ParsedQuestionFile> {
  const format = detectFormat(file.bytes);
  if (!format) {
    throw new ImportFileProblem(
      'file',
      'The file must be an Excel (.xlsx) or CSV (UTF-8) file.',
      'unsupported',
    );
  }
  const named = extensionFormat(file.name);
  if (named !== format) {
    throw new ImportFileProblem(
      'file',
      named
        ? `The file is named .${named.toLowerCase()} but its contents are ${format === 'XLSX' ? 'an Excel workbook' : 'text (CSV)'}.`
        : 'The file name must end in .xlsx or .csv.',
      'unsupported',
    );
  }
  return format === 'XLSX' ? parseXlsx(file.bytes) : parseCsvFile(file.bytes);
}

function parseCsvFile(body: Uint8Array): ParsedQuestionFile {
  const text = new TextDecoder('utf-8').decode(body);
  const firstLine =
    (text.charCodeAt(0) === 0xfeff ? text.slice(1) : text).split(/\r?\n/, 1)[0] ?? '';
  const separator = !firstLine.includes(',') && firstLine.includes(';') ? ';' : ',';
  const [header = [], ...data] = parseCsv(text, separator);
  if (header.every((cell) => cell.trim() === '')) {
    throw new ImportFileProblem('file', 'The file is empty.');
  }
  const fields = mapHeaders(header);
  if (data.length > TOO_MANY_RAW_ROWS) {
    throw new ImportFileProblem(
      'file',
      `The file has more than ${String(IMPORT_LIMITS.maxRows)} question rows. Split it into smaller files.`,
    );
  }
  const rows: FileRow[] = [];
  data.forEach((cells, index) => {
    const row = toRow(index + 2, cells, fields);
    if (row) rows.push(row);
  });
  return { format: 'CSV', rows: limitRows(rows) };
}

async function parseXlsx(body: Uint8Array): Promise<ParsedQuestionFile> {
  const workbook = new ExcelJS.Workbook();
  try {
    await workbook.xlsx.load(Buffer.from(body) as unknown as ArrayBuffer);
  } catch {
    throw new ImportFileProblem('file', 'The file is not a readable Excel (.xlsx) workbook.');
  }
  const sheet = workbook.getWorksheet('Questions') ?? workbook.worksheets[0];
  if (!sheet || sheet.actualRowCount === 0) {
    throw new ImportFileProblem('file', 'The workbook has no question sheet or it is empty.');
  }
  if (sheet.actualRowCount > TOO_MANY_RAW_ROWS) {
    throw new ImportFileProblem(
      'file',
      `The file has more than ${String(IMPORT_LIMITS.maxRows)} question rows. Split it into smaller files.`,
    );
  }
  const width = sheet.actualColumnCount;
  const read = (row: ExcelJS.Row) =>
    Array.from({ length: width }, (_, index) => cellText(row.getCell(index + 1).value));
  const fields = mapHeaders(read(sheet.getRow(1)));
  const rows: FileRow[] = [];
  sheet.eachRow({ includeEmpty: false }, (row, rowNumber) => {
    if (rowNumber === 1) return;
    const parsed = toRow(rowNumber, read(row), fields);
    if (parsed) rows.push(parsed);
  });
  return { format: 'XLSX', rows: limitRows(rows) };
}

// --- image ZIP ----------------------------------------------------------------------------------

export interface ImageZip {
  /** Image bytes by lower-case path inside the ZIP. */
  readonly byPath: ReadonlyMap<string, Uint8Array>;
  /** Image bytes by lower-case file name, only for names that occur once. */
  readonly byName: ReadonlyMap<string, Uint8Array>;
}

/**
 * Opens the image ZIP safely: only plain relative paths, image extensions, bounded entry count
 * and sizes (checked from the headers before anything is inflated). Nothing is written to disk.
 */
export function readImageZip(zip: UploadedPart): ImageZip {
  if (detectFileType(zip.bytes.subarray(0, 16)) !== 'zip') {
    throw new ImportFileProblem('images', 'The image file must be a ZIP archive.', 'unsupported');
  }
  let entries = 0;
  let total = 0;
  let files: Record<string, Uint8Array>;
  try {
    files = unzipSync(new Uint8Array(zip.bytes), {
      filter: (info) => {
        entries += 1;
        if (entries > IMPORT_LIMITS.maxZipEntries) {
          throw new ImportFileProblem(
            'images',
            `The ZIP has more than ${String(IMPORT_LIMITS.maxZipEntries)} entries.`,
          );
        }
        const name = info.name;
        if (name.endsWith('/')) return false;
        if (isUnsafePath(name)) {
          throw new ImportFileProblem(
            'images',
            'The ZIP contains an unsafe file path. Remove folders such as ".." and absolute paths.',
          );
        }
        if (name.startsWith('__MACOSX/') || name.split('/').pop()?.startsWith('.')) return false;
        if (!isImageName(name)) return false;
        if (info.originalSize > IMPORT_LIMITS.maxImageBytes) {
          throw new ImportFileProblem(
            'images',
            `The image "${name}" is larger than ${String(IMPORT_LIMITS.maxImageBytes / 1024 / 1024)} MB.`,
          );
        }
        total += info.originalSize;
        if (total > IMPORT_LIMITS.maxZipTotalBytes) {
          throw new ImportFileProblem('images', 'The images in the ZIP are too large in total.');
        }
        return true;
      },
    });
  } catch (error) {
    if (error instanceof ImportFileProblem) throw error;
    throw new ImportFileProblem('images', 'The image ZIP could not be read.');
  }
  const byPath = new Map<string, Uint8Array>();
  const names = new Map<string, Uint8Array | null>();
  for (const [path, bytes] of Object.entries(files)) {
    const key = imageKey(path);
    byPath.set(key, bytes);
    const base = key.split('/').pop() ?? key;
    names.set(base, names.has(base) ? null : bytes);
  }
  const byName = new Map<string, Uint8Array>();
  for (const [name, bytes] of names) if (bytes) byName.set(name, bytes);
  return { byPath, byName };
}

// --- template -----------------------------------------------------------------------------------

interface TemplateColumn {
  readonly field: ImportField;
  readonly header: string;
  readonly required: boolean;
  readonly description: string;
  readonly examples: readonly string[];
}

const EXAMPLE = (text: string) => `${EXAMPLE_MARKER} ${text}`;

export const TEMPLATE_COLUMNS: readonly TemplateColumn[] = [
  {
    field: 'category',
    header: 'category_code',
    required: true,
    description:
      'Code of an active student category (for example JUNIOR), or its id. Ask the Portal Admin for the list.',
    examples: ['JUNIOR', 'JUNIOR', 'JUNIOR', 'JUNIOR'],
  },
  {
    field: 'complexity',
    header: 'complexity',
    required: true,
    description: `Difficulty: ${COMPLEXITIES.join(', ')}.`,
    examples: ['EASY', 'MEDIUM', 'HARD', 'MEDIUM'],
  },
  {
    field: 'question_text',
    header: 'question_text',
    required: true,
    description: `The question shown to the student (up to ${String(IMPORT_LIMITS.maxQuestionTextLength)} characters). Delete the example rows, which start with ${EXAMPLE_MARKER}.`,
    examples: [
      EXAMPLE('What is 7 + 5?'),
      EXAMPLE('What is 3 - 10?'),
      EXAMPLE('What is 1 divided by 4, as a decimal?'),
      EXAMPLE('What is half of one, as a fraction?'),
    ],
  },
  {
    field: 'answer_text',
    header: 'answer_text',
    required: true,
    description: 'The correct answer, written to match answer_type: 12, -7, 0.25 or 1/2.',
    examples: ['12', '-7', '0.25', '1/2'],
  },
  {
    field: 'answer_type',
    header: 'answer_type',
    required: true,
    description: `${ANSWER_TYPES.join(', ')}. INTEGER: 12 · NEGATIVE: -7 · DECIMAL: 0.25 · FRACTION: 1/2.`,
    examples: ['INTEGER', 'NEGATIVE', 'DECIMAL', 'FRACTION'],
  },
  {
    field: 'marks',
    header: 'marks',
    required: true,
    description: `Marks for a correct answer: above 0, up to ${String(IMPORT_LIMITS.maxMarks)}, at most 2 decimals.`,
    examples: ['1', '2', '2.5', '1'],
  },
  {
    field: 'explanation',
    header: 'explanation',
    required: false,
    description: 'Optional. Shown to the student when reviewing answers.',
    examples: ['7 plus 5 is 12.', '', '', ''],
  },
  {
    field: 'image_reference',
    header: 'image_reference',
    required: false,
    description:
      'Optional. An https:// image URL, or the file name (or path) of an image inside the image ZIP you upload with this file.',
    examples: ['', '', 'images/quarter.png', 'https://example.com/half.png'],
  },
  {
    field: 'topic',
    header: 'topic',
    required: false,
    description: `Optional (up to ${String(IMPORT_LIMITS.maxTopicLength)} characters). Exam template sections can draw questions by topic; leave it empty for "any topic".`,
    examples: ['Addition', 'Subtraction', 'Decimals', 'Fractions'],
  },
  {
    field: 'exam_level',
    header: 'exam_level_code',
    required: false,
    description:
      'Optional. Code (for example LEVEL_1), name or id of the exam level the question is for. Leave it empty to make it usable at every level.',
    examples: ['LEVEL_1', 'LEVEL_1', '', ''],
  },
];

const headerOf = (column: TemplateColumn) =>
  column.required ? `${column.header} *` : column.header;

const templateRows = () =>
  Array.from({ length: 4 }, (_, index) =>
    TEMPLATE_COLUMNS.map((column) => column.examples[index] ?? ''),
  );

export function templateCsv(): Buffer {
  return toCsv([TEMPLATE_COLUMNS.map(headerOf), ...templateRows()]);
}

interface SheetWithValidations {
  dataValidations: { add(range: string, validation: ExcelJS.DataValidation): void };
}

/** A "Questions" sheet (headers, 4 example rows, dropdowns) and an "Instructions" sheet. */
export async function templateXlsx(): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'Online Examination System';
  const sheet = workbook.addWorksheet('Questions', { views: [{ state: 'frozen', ySplit: 1 }] });
  sheet.columns = TEMPLATE_COLUMNS.map((column) => ({
    header: headerOf(column),
    width: column.field === 'question_text' || column.field === 'explanation' ? 50 : 18,
    // Text format keeps answers such as 1/2 or 0.50 exactly as typed.
    style: { numFmt: '@' },
  }));
  sheet.getRow(1).font = { bold: true };
  TEMPLATE_COLUMNS.forEach((column, index) => {
    sheet.getCell(1, index + 1).note = column.description;
  });
  for (const row of templateRows()) sheet.addRow(row);

  const validations = (sheet as unknown as Partial<SheetWithValidations>).dataValidations;
  if (typeof validations?.add === 'function') {
    const last = IMPORT_LIMITS.maxRows + 1;
    const dropdown = (field: ImportField, values: readonly string[], title: string) => {
      const letter = String.fromCharCode(
        'A'.charCodeAt(0) + TEMPLATE_COLUMNS.findIndex((column) => column.field === field),
      );
      validations.add(`${letter}2:${letter}${String(last)}`, {
        type: 'list',
        allowBlank: true,
        formulae: [`"${values.join(',')}"`],
        showErrorMessage: true,
        errorTitle: title,
        error: `Choose ${values.join(', ')}.`,
      });
    };
    dropdown('complexity', COMPLEXITIES, 'Complexity');
    dropdown('answer_type', ANSWER_TYPES, 'Answer type');
  }

  const instructions = workbook.addWorksheet('Instructions');
  instructions.columns = [
    { header: 'Column', width: 20 },
    { header: 'Required', width: 10 },
    { header: 'Description and format', width: 100 },
  ];
  instructions.getRow(1).font = { bold: true };
  for (const column of TEMPLATE_COLUMNS) {
    instructions.addRow([column.header, column.required ? 'Yes' : 'No', column.description]);
  }
  for (const line of [
    '',
    'How to use this file',
    `• One question per row on the Questions sheet, up to ${String(IMPORT_LIMITS.maxRows)} rows. Keep the header row.`,
    `• Delete the example rows (they start with ${EXAMPLE_MARKER}); they are ignored if left in.`,
    '• Rows with errors are reported and skipped; valid rows are still imported.',
    '• Questions already in the question bank (same text, category and complexity) are skipped. Very similar ones are imported and flagged for the reviewer.',
    '• Imported questions are saved as PENDING_REVIEW and cannot be used in an exam until approved in Question bank → Review.',
    '• Images: use an https:// URL, or upload a ZIP with the file and write the image file name in image_reference.',
    '• You can also save the Questions sheet as CSV (UTF-8) and upload that.',
  ]) {
    instructions.addRow([line]);
  }
  return Buffer.from(await workbook.xlsx.writeBuffer());
}

// --- error report -------------------------------------------------------------------------------

export const REPORT_HEADERS = [
  'Original Row',
  'Question Text',
  'Field',
  'Error',
  'Import Result',
] as const;

export async function reportFile(
  rows: readonly (readonly string[])[],
  format: 'csv' | 'xlsx',
): Promise<Buffer> {
  return format === 'csv'
    ? toCsv([[...REPORT_HEADERS], ...rows])
    : toXlsx([{ name: 'Errors', headers: REPORT_HEADERS, rows, widths: [14, 60, 20, 70, 16] }]);
}

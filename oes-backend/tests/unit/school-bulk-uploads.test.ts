import { describe, expect, it } from 'vitest';

import type { ParsedRow } from '../../src/modules/school-bulk-uploads/bulk-upload.files.js';
import {
  detectFormat,
  extensionFormat,
  FileProblem,
  parseCsv,
  parseFile,
  templateCsv,
  templateXlsx,
  toCsv,
} from '../../src/modules/school-bulk-uploads/bulk-upload.files.js';
import {
  issuesText,
  toFieldInput,
  validateRows,
} from '../../src/modules/school-bulk-uploads/bulk-upload.validation.js';
import type { CategoryResolution } from '../../src/modules/student-categories/index.js';

const HEADER =
  'Student Name,Date of Birth,Grade,Gender,Parent/Guardian Name,Email,Mobile Number,Address';
const TODAY = '2026-12-04';

const bytes = (text: string) => Buffer.from(text, 'utf8');

async function problemOf(promise: Promise<unknown>): Promise<FileProblem> {
  try {
    await promise;
  } catch (error: unknown) {
    if (error instanceof FileProblem) return error;
    throw error;
  }
  throw new Error('expected a FileProblem');
}

describe('bulk upload file reading', () => {
  it('parses RFC 4180 CSV: quotes, embedded separators and newlines, a BOM', () => {
    expect(parseCsv('﻿a,"b, c","d ""e"""\r\n1,"two\nlines",3\n')).toEqual([
      ['a', 'b, c', 'd "e"'],
      ['1', 'two\nlines', '3'],
    ]);
  });

  it('detects the format from the bytes and the name from the extension', () => {
    expect(detectFormat(bytes(HEADER))).toBe('CSV');
    expect(detectFormat(Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x00]))).toBe('XLSX');
    expect(detectFormat(Buffer.from([0xff, 0xfe, 0x00, 0x41]))).toBeNull();
    expect(extensionFormat('Class 10.XLSX')).toBe('XLSX');
    expect(extensionFormat('list.csv')).toBe('CSV');
    expect(extensionFormat('list.xls')).toBeNull();
  });

  it('maps headers by name or alias, ignores unknown columns and blank lines', async () => {
    const file = await parseFile(
      bytes(
        'Email Address,Name,DOB,Class,Sex,Parent Name,Phone,Postal Address,Roll No\r\n' +
          "a@example.com,Asha,2012-01-01,6,female,Mother,'+911234567890,Pune,17\r\n" +
          ',,,,,,,,\r\n',
      ),
      'CSV',
      10,
    );
    expect(file.ignoredColumns).toEqual(['Roll No']);
    expect(file.rows).toHaveLength(1);
    expect(file.rows[0]).toMatchObject({
      rowNumber: 2,
      values: { email: 'a@example.com', name: 'Asha', grade: '6', mobile: '+911234567890' },
    });
  });

  it('reads semicolon-separated CSV (European Excel)', async () => {
    const file = await parseFile(
      bytes(
        `${HEADER.replaceAll(',', ';')}\nAsha;2012-01-01;6;FEMALE;Mother;a@x.com;+911234567890;Pune\n`,
      ),
      'CSV',
      10,
    );
    expect(file.rows[0]?.values.address).toBe('Pune');
  });

  it('rejects missing or repeated columns, empty files and too many rows', async () => {
    const missing = await problemOf(parseFile(bytes('Student Name,Email\nA,a@x.com'), 'CSV', 10));
    expect(missing.code).toBe('MISSING_COLUMNS');
    expect(missing.columns).toContain('Date of Birth');
    expect((await problemOf(parseFile(bytes(`${HEADER},Email\n`), 'CSV', 10))).code).toBe(
      'DUPLICATE_COLUMNS',
    );
    expect((await problemOf(parseFile(bytes(HEADER), 'CSV', 10))).code).toBe('NO_ROWS');
    const line = 'A,2012-01-01,6,FEMALE,M,a@x.com,+911234567890,Pune';
    expect(
      (await problemOf(parseFile(bytes([HEADER, line, line, line].join('\n')), 'CSV', 2))).code,
    ).toBe('TOO_MANY_ROWS');
    expect((await problemOf(parseFile(bytes('not a zip'), 'XLSX', 10))).code).toBe('UNREADABLE');
  });

  it('round-trips the templates and the failed-rows columns', async () => {
    const fromXlsx = await parseFile(await templateXlsx(100), 'XLSX', 100);
    expect(fromXlsx.rows).toHaveLength(1); // the sample row
    expect(fromXlsx.rows[0]?.values.name).toBe('Rahul Sharma');
    const fromCsv = await parseFile(templateCsv(), 'CSV', 100);
    expect(fromCsv.rows[0]?.values.email).toBe('rahul.sharma@example.com');

    const retry = await parseFile(
      bytes(
        `${HEADER},Original Row,Error Details\nA,2012-01-01,6,FEMALE,M,a@x.com,+911234567890,Pune,14,Date of Birth: bad\n`,
      ),
      'CSV',
      10,
    );
    expect(retry.rows[0]?.originalRow).toBe(14);
    expect(retry.ignoredColumns).toEqual([]);
  });

  it('writes CSV with a BOM, quoting, and formulas neutralised', () => {
    const text = toCsv([
      ['Name', 'Note'],
      ['=HYPERLINK("x")', 'a, b'],
    ]).toString('utf8');
    expect(text.startsWith('﻿')).toBe(true);
    expect(text).toContain(`"'=HYPERLINK(""x"")"`);
    expect(text).toContain('"a, b"');
  });
});

describe('bulk upload row validation', () => {
  const assigned: CategoryResolution = {
    status: 'ASSIGNED',
    category: { id: 'c1', name: 'Senior', appliesTo: '' },
  };
  const row = (rowNumber: number, overrides: Partial<ParsedRow['values']> = {}): ParsedRow => ({
    rowNumber,
    originalRow: null,
    values: {
      name: `Student ${String(rowNumber)}`,
      dateOfBirth: '2011-03-01',
      grade: '10',
      gender: 'female',
      parentGuardianName: 'Parent',
      email: `s${String(rowNumber)}@example.com`,
      mobile: `+9198765432${String(rowNumber).padStart(2, '0')}`,
      address: 'Pune',
      ...overrides,
    },
  });
  const context = (resolve: (age: number) => CategoryResolution = () => assigned) => ({
    today: TODAY,
    asOf: TODAY,
    takenEmails: new Set(['taken@example.com']),
    takenMobiles: new Set<string>(),
    resolveCategory: resolve,
  });

  it('normalises cells like the single registration form', () => {
    expect(toFieldInput({ grade: '10.0', gender: 'prefer not to say' })).toEqual({
      grade: 10,
      gender: 'PREFER_NOT_TO_SAY',
    });
    expect(toFieldInput({ name: 'A', ...({ originalRow: '4' } as object) })).toEqual({ name: 'A' });
  });

  it('classifies rows as valid, invalid, duplicate or needing review', () => {
    const result = validateRows(
      [
        row(2),
        row(3, { dateOfBirth: '01/03/2011', grade: '15' }),
        row(4, { email: 'TAKEN@example.com' }),
        row(5, { email: 's2@example.com' }), // same address as row 2
        row(6, { mobile: '+91 98765 43202' }), // row 2's mobile, written differently
        row(7, { name: 'Review Me' }),
      ],
      context((age) =>
        age === 15
          ? assigned
          : { status: 'PENDING_REVIEW', reason: 'MULTIPLE_MATCHING_CATEGORIES' },
      ),
    );
    const byRow = new Map(result.rows.map((item) => [item.rowNumber, item]));
    expect(byRow.get(2)).toMatchObject({ status: 'VALID', categoryName: 'Senior' });
    expect(byRow.get(3)?.status).toBe('INVALID');
    expect(
      byRow
        .get(3)
        ?.issues.map((issue) => issue.field)
        .sort(),
    ).toEqual(['dateOfBirth', 'grade']);
    expect(byRow.get(4)?.issues.map((issue) => issue.code)).toEqual(['DUPLICATE_EMAIL']);
    expect(byRow.get(5)?.issues.map((issue) => issue.code)).toEqual(['DUPLICATE_EMAIL_IN_FILE']);
    expect(byRow.get(6)?.issues.map((issue) => issue.code)).toEqual(['DUPLICATE_MOBILE_IN_FILE']);
    expect(result.summary).toMatchObject({
      totalRows: 6,
      validRows: 2,
      invalidRows: 1,
      duplicateRows: 3,
    });
  });

  it('lets the first valid row claim an address, not an invalid one', () => {
    const result = validateRows(
      [row(2, { grade: 'ten', email: 'same@example.com' }), row(3, { email: 'same@example.com' })],
      context(),
    );
    expect(result.rows.map((item) => item.status)).toEqual(['INVALID', 'VALID']);
  });

  it('flags the template sample row and rows outside every category', () => {
    const sample = row(2, {
      name: 'Rahul Sharma',
      dateOfBirth: '2010-05-15',
      grade: '10',
      gender: 'MALE',
      parentGuardianName: 'Sunil Sharma',
      email: 'rahul.sharma@example.com',
      mobile: '+919876543210',
      address: 'Pune, Maharashtra',
      guardianEmail: 'parent@example.com',
      guardianMobile: '+919876543211',
    });
    const result = validateRows(
      [sample, row(3)],
      context(() => ({ status: 'PENDING_REVIEW', reason: 'NO_MATCHING_CATEGORY' })),
    );
    expect(result.rows[0]?.issues.map((issue) => issue.code)).toEqual(['SAMPLE_ROW']);
    expect(result.rows[1]?.issues.map((issue) => issue.code)).toEqual(['CATEGORY_NOT_FOUND']);
    expect(issuesText(result.rows[1]?.issues ?? [])).toContain('category');
  });
});

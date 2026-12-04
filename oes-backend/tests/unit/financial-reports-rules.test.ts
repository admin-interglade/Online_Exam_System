import ExcelJS from 'exceljs';
import { describe, expect, it } from 'vitest';

import {
  guardText,
  renderCsv,
  renderPdf,
  renderXlsx,
  type ReportDocument,
} from '../../src/modules/financial-reports/financial-report-renderer.js';
import {
  columnAvailability,
  effectiveExportStatus,
  EXPORT_MAX_ROWS,
  exportFileName,
  formatDateTime,
} from '../../src/modules/financial-reports/financial-reports.rules.js';
import { parseSort } from '../../src/modules/financial-reports/financial-reports.service.js';

const document: ReportDocument = {
  title: 'Test report',
  subtitle: 'This is not an invoice report',
  meta: [
    ['Organization', 'Org, Ltd'],
    ['Period', '2026-11-01 to 2026-11-30'],
  ],
  notes: ['Tax amount: not recorded.'],
  columns: [
    { key: 'name', header: 'Name', kind: 'text', width: 20 },
    { key: 'amount', header: 'Amount', kind: 'money', width: 12 },
    { key: 'count', header: 'Count', kind: 'count', width: 8 },
  ],
  rows: [
    ['=SUM(A1:A9)', '1000.00', 1],
    ['Plain "quoted"', '-250.50', 2],
    ['@cmd', null, null],
  ],
  totals: ['Total', '749.50', 3],
  emptyMessage: 'No rows',
  pageSize: 'A4',
};

describe('guardText', () => {
  it.each(['=1+1', '+1', '-1', '@x', '\tx', '\rx'])('prefixes %j', (value) => {
    expect(guardText(value)).toBe(`'${value}`);
  });
  it('leaves ordinary text alone', () => {
    expect(guardText('Alpha School')).toBe('Alpha School');
    expect(guardText('')).toBe('');
  });
});

describe('renderCsv', () => {
  const text = renderCsv(document).toString('utf8');
  const lines = text.split('\r\n');

  it('starts with a BOM and the report information', () => {
    expect(text.startsWith('﻿Test report\r\n')).toBe(true);
    expect(lines).toContain('Organization,"Org, Ltd"');
    expect(lines).toContain('Note,Tax amount: not recorded.');
  });

  it('guards text cells but never money or counts', () => {
    expect(lines).toContain("'=SUM(A1:A9),1000.00,1");
    expect(lines).toContain('"Plain ""quoted""",-250.50,2');
    expect(lines).toContain("'@cmd,,");
    expect(lines).toContain('Total,749.50,3');
  });

  it('writes the empty message when there are no rows', () => {
    const empty = renderCsv({ ...document, rows: [], totals: null }).toString('utf8');
    expect(empty).toContain('Name,Amount,Count\r\nNo rows\r\n');
  });
});

describe('renderXlsx', () => {
  it('writes text as strings and money as numbers', async () => {
    const workbook = new ExcelJS.Workbook();
    const buffer = await renderXlsx(document);
    await workbook.xlsx.load(buffer as unknown as Parameters<typeof workbook.xlsx.load>[0]);
    const sheet = workbook.getWorksheet('Report');
    let formula: ExcelJS.Cell | undefined;
    let total: ExcelJS.Row | undefined;
    sheet?.eachRow((row) => {
      if (row.getCell(1).value === '=SUM(A1:A9)') formula = row.getCell(1);
      if (row.getCell(1).value === 'Total') total = row;
    });
    expect(formula?.type).toBe(ExcelJS.ValueType.String);
    expect(total?.getCell(2).value).toBe(749.5);
    expect(total?.getCell(3).value).toBe(3);
  });
});

describe('renderPdf', () => {
  it('produces a PDF, over several pages when long', async () => {
    const rows = Array.from({ length: 200 }, (_, index) => [`Row ${String(index)}`, '1.00', 1]);
    const pdf = await renderPdf({ ...document, rows });
    expect(pdf.subarray(0, 5).toString('latin1')).toBe('%PDF-');
    const pages = pdf.toString('latin1').match(/\/Type \/Page\b/g) ?? [];
    expect(pages.length).toBeGreaterThan(1);
  });
});

describe('rules', () => {
  it('names files by type, period and job reference', () => {
    expect(
      exportFileName(
        'SCHOOL_PAYMENT_SUMMARY',
        'XLSX',
        { from: '2026-11-01', to: '2026-11-30' },
        'FR-1001',
      ),
    ).toBe('financial-school-payment-summary-2026-11-01_2026-11-30-FR-1001.xlsx');
    expect(
      exportFileName('TRANSACTIONS', 'CSV', { from: '2026-11-01', to: '2026-11-30' }, 'FR-7'),
    ).toBe('financial-transactions-2026-11-01_2026-11-30-FR-7.csv');
  });

  it('treats a completed export past its expiry as expired', () => {
    const now = new Date('2026-12-04T10:00:00Z');
    expect(effectiveExportStatus('COMPLETED', new Date('2026-12-05T00:00:00Z'), now)).toBe(
      'COMPLETED',
    );
    expect(effectiveExportStatus('COMPLETED', now, now)).toBe('EXPIRED');
    expect(effectiveExportStatus('FAILED', new Date(0), now)).toBe('FAILED');
  });

  it('formats times in the organization time zone', () => {
    expect(formatDateTime(new Date('2026-11-05T04:30:00Z'), 'Asia/Kolkata')).toBe(
      '2026-11-05 10:00',
    );
    expect(formatDateTime(new Date('2026-11-05T18:45:00Z'), 'Asia/Kolkata')).toBe(
      '2026-11-06 00:15',
    );
    expect(formatDateTime(null, 'Asia/Kolkata')).toBeNull();
  });

  it('parses sort text and drops unknown fields', () => {
    expect(parseSort('-amount, status,password', ['amount', 'status'] as const)).toEqual([
      { field: 'amount', direction: 'desc' },
      { field: 'status', direction: 'asc' },
    ]);
  });

  it('marks unrecorded columns unavailable with a reason', () => {
    const summary = columnAvailability('SCHOOL_PAYMENT_SUMMARY');
    expect(summary.filter((column) => !column.available).map((column) => column.key)).toEqual([
      'invoiceNumber',
      'invoiceAmount',
      'tax',
      'outstandingAmount',
      'invoiceStatus',
    ]);
    expect(EXPORT_MAX_ROWS.PDF).toBeLessThan(EXPORT_MAX_ROWS.XLSX);
  });
});

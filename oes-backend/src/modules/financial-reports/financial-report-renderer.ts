import ExcelJS from 'exceljs';
import PDFDocument from 'pdfkit';

import type { ColumnSpec, ExportFormat } from './financial-reports.rules.js';

/**
 * Renders one report document as CSV, XLSX or PDF (ADR 0018). The document is built once by the
 * export job; every format writes the same rows and the same totals row, so the files agree.
 *
 * Values: money is a 2-place decimal string, counts are integers, dates are already formatted
 * text in the organization's time zone. Spreadsheet safety (formula injection):
 * - CSV: a text cell starting with `=`, `+`, `-`, `@`, tab or carriage return gets a leading `'`,
 *   so a spreadsheet opening the file never runs it as a formula;
 * - XLSX: text is written as string cells, never formulas (a leading `=` stays plain text).
 */
export type Cell = string | number | null;

export interface ReportDocument {
  readonly title: string;
  /** A line under the title, e.g. "This is not an invoice report". */
  readonly subtitle?: string;
  /** Report information: organization, period, filters, generation time, row count. */
  readonly meta: readonly (readonly [string, string])[];
  /** Explanations, e.g. which columns are not recorded and why. */
  readonly notes: readonly string[];
  readonly columns: readonly ColumnSpec[];
  /** One value per column, in column order. */
  readonly rows: readonly (readonly Cell[])[];
  /** Totals of the whole report (first cell is the label); `null` for none. */
  readonly totals: readonly Cell[] | null;
  readonly emptyMessage: string;
  /** PDF page size: wide reports use A3. */
  readonly pageSize: 'A4' | 'A3';
}

const FORMULA_START = /^[=+\-@\t\r]/;

/** CSV: neutralises a text cell that a spreadsheet would run as a formula. */
export function guardText(value: string): string {
  return FORMULA_START.test(value) ? `'${value}` : value;
}

function csvCell(value: Cell, kind: ColumnSpec['kind'] | 'text'): string {
  if (value === null) return '';
  const text = typeof value === 'number' ? String(value) : value;
  // Money and counts are generated numbers (a refund-heavy net may be negative): never guarded.
  const safe = kind === 'money' || kind === 'count' ? text : guardText(text);
  return /[",\r\n;]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

/**
 * UTF-8 CSV with a byte-order mark (Excel opens non-ASCII names correctly): report information
 * as `label,value` lines, a blank line, then the header, the rows and the totals row.
 */
export function renderCsv(document: ReportDocument): Buffer {
  const lines: string[] = [];
  lines.push(csvCell(document.title, 'text'));
  if (document.subtitle) lines.push(csvCell(document.subtitle, 'text'));
  for (const [label, value] of document.meta) {
    lines.push(`${csvCell(label, 'text')},${csvCell(value, 'text')}`);
  }
  for (const note of document.notes) lines.push(`Note,${csvCell(note, 'text')}`);
  lines.push('');
  lines.push(document.columns.map((column) => csvCell(column.header, 'text')).join(','));
  const line = (values: readonly Cell[]) =>
    document.columns.map((column, index) => csvCell(values[index] ?? null, column.kind)).join(',');
  if (document.rows.length === 0) lines.push(csvCell(document.emptyMessage, 'text'));
  for (const row of document.rows) lines.push(line(row));
  if (document.totals) lines.push(line(document.totals));
  return Buffer.from(`\uFEFF${lines.join('\r\n')}\r\n`, 'utf8');
}

function xlsxValue(value: Cell, kind: ColumnSpec['kind']): string | number {
  if (value === null) return '';
  if (kind === 'money' && typeof value === 'string') return Number(value);
  return value;
}

export async function renderXlsx(document: ReportDocument): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'Online Examination System';
  workbook.created = new Date();
  const sheet = workbook.addWorksheet('Report');

  sheet.addRow([document.title]).font = { bold: true, size: 14 };
  if (document.subtitle) sheet.addRow([document.subtitle]).font = { italic: true };
  for (const [label, value] of document.meta) {
    sheet.addRow([label, value]).getCell(1).font = { bold: true };
  }
  for (const note of document.notes) {
    const row = sheet.addRow(['Note', note]);
    row.getCell(1).font = { bold: true };
  }
  sheet.addRow([]);

  const header = sheet.addRow(document.columns.map((column) => column.header));
  header.font = { bold: true };
  header.eachCell((cell) => {
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE8EEF7' } };
    cell.border = { bottom: { style: 'thin' } };
  });
  const headerRow = header.number;

  const add = (values: readonly Cell[]) =>
    sheet.addRow(
      document.columns.map((column, index) => xlsxValue(values[index] ?? null, column.kind)),
    );
  if (document.rows.length === 0) sheet.addRow([document.emptyMessage]);
  for (const values of document.rows) add(values);
  if (document.totals) {
    const totals = add(document.totals);
    totals.font = { bold: true };
    totals.eachCell((cell) => {
      cell.border = { top: { style: 'thin' } };
    });
  }

  document.columns.forEach((column, index) => {
    const sheetColumn = sheet.getColumn(index + 1);
    sheetColumn.width = Math.max(column.width, index === 0 ? 16 : 0);
    if (column.kind === 'money') {
      sheetColumn.numFmt = '#,##0.00';
      sheetColumn.alignment = { horizontal: 'right' };
    }
    if (column.kind === 'count') sheetColumn.alignment = { horizontal: 'right' };
  });
  sheet.views = [{ state: 'frozen', ySplit: headerRow }];
  if (document.rows.length > 0) {
    sheet.autoFilter = {
      from: { row: headerRow, column: 1 },
      to: { row: headerRow, column: document.columns.length },
    };
  }
  return Buffer.from(await workbook.xlsx.writeBuffer());
}

const MONEY_TEXT = new Intl.NumberFormat('en-IN', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

function pdfText(value: Cell, kind: ColumnSpec['kind']): string {
  if (value === null) return '';
  if (kind === 'money' && typeof value === 'string') return MONEY_TEXT.format(Number(value));
  return String(value);
}

const MARGIN = 30;
const ROW_GAP = 4;

/**
 * A landscape PDF: report information, notes, and a table whose header repeats on every page,
 * with "Page n of m" and the report title in every footer. Built-in Helvetica: text outside
 * Latin-1 is not rendered faithfully (the XLSX and CSV keep it exactly).
 */
export function renderPdf(document: ReportDocument): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({
      size: document.pageSize,
      layout: 'landscape',
      margin: MARGIN,
      bufferPages: true,
      info: { Title: document.title, Creator: 'Online Examination System' },
    });
    const chunks: Buffer[] = [];
    doc.on('data', (chunk: Buffer) => chunks.push(chunk));
    doc.on('end', () => {
      resolve(Buffer.concat(chunks));
    });
    doc.on('error', reject);

    const fontSize = document.pageSize === 'A3' ? 7 : 7.5;
    const left = MARGIN;
    const usable = doc.page.width - MARGIN * 2;
    const total = document.columns.reduce((sum, column) => sum + column.width, 0);
    const widths = document.columns.map((column) => (column.width / total) * usable);
    const bottom = doc.page.height - MARGIN - 16;

    doc.font('Helvetica-Bold').fontSize(14).text(document.title, left, MARGIN);
    if (document.subtitle) doc.font('Helvetica-Oblique').fontSize(9).text(document.subtitle);
    doc.moveDown(0.4);
    for (const [label, value] of document.meta) {
      doc.font('Helvetica-Bold').fontSize(8.5).text(`${label}: `, { continued: true });
      doc.font('Helvetica').text(value);
    }
    for (const note of document.notes) {
      doc.font('Helvetica-Oblique').fontSize(8).text(`Note: ${note}`);
    }
    doc.moveDown(0.6);

    const headers = document.columns.map((column) => column.header);
    const drawRow = (texts: readonly string[], bold: boolean) => {
      doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(fontSize);
      const height =
        Math.max(
          ...texts.map((text, index) =>
            doc.heightOfString(text || ' ', { width: (widths[index] ?? 0) - 4 }),
          ),
        ) + ROW_GAP;
      if (doc.y + height > bottom) {
        doc.addPage();
        if (texts !== headers) drawRow(headers, true);
        doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(fontSize);
      }
      const y = doc.y;
      let x = left;
      texts.forEach((text, index) => {
        const width = widths[index] ?? 0;
        const kind = document.columns[index]?.kind;
        doc.text(text, x + 2, y + ROW_GAP / 2, {
          width: width - 4,
          align: kind === 'money' || kind === 'count' ? 'right' : 'left',
        });
        x += width;
      });
      doc.y = y + height;
      doc
        .moveTo(left, doc.y)
        .lineTo(left + usable, doc.y)
        .lineWidth(bold ? 0.8 : 0.3)
        .strokeColor('#999999')
        .stroke();
    };
    const asTexts = (values: readonly Cell[]) =>
      document.columns.map((column, index) => pdfText(values[index] ?? null, column.kind));

    drawRow(headers, true);
    if (document.rows.length === 0) {
      doc.moveDown(0.5).font('Helvetica').fontSize(9).text(document.emptyMessage, left);
    }
    for (const row of document.rows) drawRow(asTexts(row), false);
    if (document.totals) drawRow(asTexts(document.totals), true);

    const range = doc.bufferedPageRange();
    for (let index = 0; index < range.count; index += 1) {
      doc.switchToPage(range.start + index);
      const footerY = doc.page.height - MARGIN - 8;
      const margins = doc.page.margins;
      doc.page.margins = { ...margins, bottom: 0 };
      doc
        .font('Helvetica')
        .fontSize(7.5)
        .fillColor('#555555')
        .text(document.title, left, footerY, { width: usable / 2, lineBreak: false })
        .text(`Page ${String(index + 1)} of ${String(range.count)}`, left + usable / 2, footerY, {
          width: usable / 2,
          align: 'right',
          lineBreak: false,
        });
      doc.page.margins = margins;
    }
    doc.end();
  });
}

export function render(document: ReportDocument, format: ExportFormat): Promise<Buffer> {
  if (format === 'CSV') return Promise.resolve(renderCsv(document));
  return format === 'XLSX' ? renderXlsx(document) : renderPdf(document);
}

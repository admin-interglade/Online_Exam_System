import ExcelJS from 'exceljs';
import PDFDocument from 'pdfkit';

/**
 * Renders a report table as XLSX (exceljs) or PDF (pdfkit). The table is built by the export
 * service from the same rows and rules as the on-screen report, so the file matches the screen.
 *
 * Cell values are written as plain values, never as formulas, so names such as "=SUM(…)" cannot
 * become live formulas in a spreadsheet (CSV/formula injection).
 */
export type Cell = string | number | null;

export interface ReportColumn {
  readonly header: string;
  /** Relative width (XLSX characters; scaled to the page in PDF). */
  readonly width: number;
  readonly align?: 'left' | 'right';
}

export interface ReportTable {
  readonly title: string;
  /** Report information shown above the table: school, filters, generation time. */
  readonly meta: readonly (readonly [string, string])[];
  readonly columns: readonly ReportColumn[];
  readonly rows: readonly (readonly Cell[])[];
  /** Shown instead of an empty table. */
  readonly emptyMessage: string;
}

export async function renderXlsx(table: ReportTable): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'Online Examination System';
  workbook.created = new Date();
  const sheet = workbook.addWorksheet('Report');

  sheet.addRow([table.title]).font = { bold: true, size: 14 };
  for (const [label, value] of table.meta) {
    const row = sheet.addRow([label, value]);
    row.getCell(1).font = { bold: true };
  }
  sheet.addRow([]);

  const header = sheet.addRow(table.columns.map((column) => column.header));
  header.font = { bold: true };
  header.eachCell((cell) => {
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE8EEF7' } };
    cell.border = { bottom: { style: 'thin' } };
  });
  const headerRow = header.number;

  if (table.rows.length === 0) {
    sheet.addRow([table.emptyMessage]);
  } else {
    for (const values of table.rows) sheet.addRow(values.map((value) => value ?? ''));
  }

  table.columns.forEach((column, index) => {
    const sheetColumn = sheet.getColumn(index + 1);
    sheetColumn.width = Math.max(column.width, index === 0 ? 18 : 0);
    if (column.align === 'right') sheetColumn.alignment = { horizontal: 'right' };
  });
  sheet.views = [{ state: 'frozen', ySplit: headerRow }];
  if (table.rows.length > 0) {
    sheet.autoFilter = {
      from: { row: headerRow, column: 1 },
      to: { row: headerRow, column: table.columns.length },
    };
  }

  const buffer = await workbook.xlsx.writeBuffer();
  return Buffer.from(buffer);
}

const PAGE_MARGIN = 36;
const FONT_SIZE = 8;
const ROW_GAP = 4;

/**
 * A landscape A4 PDF with the report information and a table whose header repeats on every page.
 * Uses the built-in Helvetica font: text outside Latin-1 (for example names in Devanagari) is
 * not rendered faithfully; the XLSX export keeps it exactly.
 */
export function renderPdf(table: ReportTable): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({
      size: 'A4',
      layout: 'landscape',
      margin: PAGE_MARGIN,
      info: { Title: table.title, Creator: 'Online Examination System' },
    });
    const chunks: Buffer[] = [];
    doc.on('data', (chunk: Buffer) => chunks.push(chunk));
    doc.on('end', () => {
      resolve(Buffer.concat(chunks));
    });
    doc.on('error', reject);

    const left = PAGE_MARGIN;
    const usable = doc.page.width - PAGE_MARGIN * 2;
    const totalWidth = table.columns.reduce((sum, column) => sum + column.width, 0);
    const widths = table.columns.map((column) => (column.width / totalWidth) * usable);
    const bottom = doc.page.height - PAGE_MARGIN;

    doc.font('Helvetica-Bold').fontSize(14).text(table.title, left, PAGE_MARGIN);
    doc.moveDown(0.4);
    for (const [label, value] of table.meta) {
      doc.font('Helvetica-Bold').fontSize(9).text(`${label}: `, { continued: true });
      doc.font('Helvetica').text(value);
    }
    doc.moveDown(0.8);

    const drawRow = (cells: readonly Cell[], bold: boolean) => {
      doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(FONT_SIZE);
      const texts = cells.map((cell) => (cell === null ? '' : String(cell)));
      const height =
        Math.max(
          ...texts.map((text, index) =>
            doc.heightOfString(text, { width: (widths[index] ?? 0) - 4 }),
          ),
        ) + ROW_GAP;
      if (doc.y + height > bottom) {
        doc.addPage();
        if (!bold)
          drawRow(
            table.columns.map((column) => column.header),
            true,
          );
      }
      const y = doc.y;
      let x = left;
      texts.forEach((text, index) => {
        const width = widths[index] ?? 0;
        doc.text(text, x + 2, y + ROW_GAP / 2, {
          width: width - 4,
          align: table.columns[index]?.align ?? 'left',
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

    drawRow(
      table.columns.map((column) => column.header),
      true,
    );
    if (table.rows.length === 0) {
      doc.moveDown(0.5).font('Helvetica').fontSize(9).text(table.emptyMessage, left);
    } else {
      for (const row of table.rows) drawRow(row, false);
    }
    doc.end();
  });
}

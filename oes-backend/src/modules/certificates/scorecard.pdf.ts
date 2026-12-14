import PDFDocument from 'pdfkit';

import { displayDate } from './certificate.pdf.js';

/**
 * The official scorecard PDF (docs/certificates-api.md): every value comes from the published
 * result view of the exam-evaluation module, plus the student's school and category and the
 * scorecard's reference number. Rendered once per result version and stored privately.
 */
export interface ScorecardData {
  readonly scorecardNumber: string;
  readonly organizationName: string;
  readonly exam: {
    readonly name: string;
    readonly levelName: string;
    readonly examCycle: string | null;
    readonly examDate: string | null;
  };
  readonly student: {
    readonly name: string;
    readonly rollNumber: string | null;
    readonly categoryName: string | null;
    readonly schoolName: string | null;
  };
  readonly result: {
    readonly totalMarks: number;
    readonly marksObtained: number;
    readonly percentage: number;
    readonly percentile: number | null;
    readonly overallRank: number | null;
    readonly categoryRank: number | null;
    readonly schoolRank: number | null;
    readonly totals: {
      readonly overall: number | null;
      readonly category: number | null;
      readonly school: number | null;
    };
    readonly qualification: string;
    readonly publishedAt: string | null;
  };
  readonly sections: readonly {
    readonly name: string;
    readonly maxMarks: number;
    readonly marksObtained: number;
    readonly percentage: number;
  }[];
}

const MARGIN = 50;
const num = (value: number) => String(Number(value.toFixed(2)));
const rank = (value: number | null, total: number | null) =>
  value === null
    ? 'Not ranked'
    : total === null
      ? `#${String(value)}`
      : `#${String(value)} of ${String(total)}`;

/** Label/value lines; exported so tests can check the content. */
export function scorecardLines(data: ScorecardData, timeZone: string) {
  const optional = (label: string, value: string | null): [string, string][] =>
    value ? [[label, value]] : [];
  const details: [string, string][] = [
    ['Student', data.student.name],
    ...optional('Roll number', data.student.rollNumber),
    ...optional('Category', data.student.categoryName),
    ...optional('School', data.student.schoolName),
    ['Exam', data.exam.name],
    ['Level', data.exam.levelName],
    ...optional('Exam cycle', data.exam.examCycle),
    ...optional('Exam date', data.exam.examDate ? displayDate(data.exam.examDate, timeZone) : null),
    ['Result published on', displayDate(data.result.publishedAt, timeZone) || '-'],
  ];
  const { result } = data;
  const summary: [string, string][] = [
    ['Total marks', num(result.totalMarks)],
    ['Marks obtained', num(result.marksObtained)],
    ['Percentage', `${num(result.percentage)}%`],
    ['Percentile', result.percentile === null ? 'Not available' : num(result.percentile)],
    ['Overall rank', rank(result.overallRank, result.totals.overall)],
    ['Category rank', rank(result.categoryRank, result.totals.category)],
    ['School rank', rank(result.schoolRank, result.totals.school)],
    ['Qualification status', result.qualification],
  ];
  const sections = data.sections.map((section) => [
    section.name,
    num(section.maxMarks),
    num(section.marksObtained),
    `${num(section.percentage)}%`,
  ]);
  return { details, summary, sections };
}

export function renderScorecardPdf(data: ScorecardData, timeZone: string): Promise<Buffer> {
  const { details, summary, sections } = scorecardLines(data, timeZone);
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({
      size: 'A4',
      margin: MARGIN,
      info: { Title: `Scorecard ${data.scorecardNumber}`, Creator: 'Online Examination System' },
    });
    const chunks: Buffer[] = [];
    doc.on('data', (chunk: Buffer) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const width = doc.page.width - MARGIN * 2;
    doc.font('Helvetica-Bold').fontSize(16).text(data.organizationName, MARGIN, MARGIN);
    doc.font('Helvetica').fontSize(12).text('Official scorecard');
    doc.font('Helvetica').fontSize(9).text(`Scorecard reference: ${data.scorecardNumber}`);
    doc.moveDown(1.2);

    const pairs = (lines: [string, string][]) => {
      for (const [label, value] of lines) {
        doc.font('Helvetica-Bold').fontSize(10).text(`${label}: `, { continued: true });
        doc.font('Helvetica').text(value);
      }
    };
    pairs(details);
    doc.moveDown(1);
    doc.font('Helvetica-Bold').fontSize(12).text('Result');
    doc.moveDown(0.4);
    pairs(summary);

    if (sections.length > 0) {
      doc.moveDown(1);
      doc.font('Helvetica-Bold').fontSize(12).text('Section-wise scores', MARGIN, doc.y);
      doc.moveDown(0.4);
      const columns = [0.46, 0.18, 0.18, 0.18];
      const row = (cells: string[], bold = false) => {
        const y = doc.y;
        let x = MARGIN;
        let bottom = y;
        doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(9);
        cells.forEach((cell, index) => {
          const cellWidth = width * (columns[index] ?? 0.1);
          doc.text(cell, x, y, { width: cellWidth - 4 });
          bottom = Math.max(bottom, doc.y);
          x += cellWidth;
        });
        doc.y = bottom + 4;
      };
      row(['Section', 'Maximum', 'Obtained', 'Percent'], true);
      doc
        .moveTo(MARGIN, doc.y)
        .lineTo(MARGIN + width, doc.y)
        .stroke();
      doc.y += 4;
      for (const cells of sections) row(cells);
    }

    doc.moveDown(2);
    doc
      .font('Helvetica-Oblique')
      .fontSize(8)
      .text(
        `This is a computer-generated scorecard and needs no signature. Quote the reference ${data.scorecardNumber} when contacting the examination office.`,
        MARGIN,
        doc.y,
        { width },
      );
    doc.end();
  });
}

import PDFDocument from 'pdfkit';

import type { StudentResultView } from './student-result.rules.js';

/**
 * The PDF of a student's published result, rendered on demand from the same view the result page
 * shows (nothing is stored, no storage URL exists), so the document and the page can never
 * disagree. Built-in Helvetica (Latin-1), as the payment receipts use.
 */
export interface ResultFile {
  readonly fileName: string;
  readonly contentType: 'application/pdf';
  readonly body: Buffer;
}

const MARGIN = 50;

const num = (value: number) => String(Number(value.toFixed(2)));
const signed = (value: number) => (value > 0 ? `+${num(value)}` : num(value));
const rankText = (rank: number | null, total: number | null) =>
  rank === null
    ? 'Not ranked'
    : total === null
      ? `#${String(rank)}`
      : `#${String(rank)} of ${String(total)}`;

const QUALIFICATION_LABEL: Readonly<Record<StudentResultView['qualification']['status'], string>> =
  {
    QUALIFIED: 'Qualified',
    NOT_QUALIFIED: 'Not qualified',
    PENDING: 'Pending',
    NOT_ELIGIBLE: 'Not eligible',
  };

/** `result-Online-Examination-Level-1.pdf` (only safe characters). */
export function resultFileName(view: StudentResultView): string {
  const base = `${view.exam.name} ${view.exam.levelName}`
    .replace(/[^A-Za-z0-9._-]+/g, '-')
    .replace(/^[-.]+|[-.]+$/g, '')
    .slice(0, 80);
  return `result-${base || view.attemptId}.pdf`;
}

export function resultDate(at: string | null, timeZone: string): string {
  if (!at) return '-';
  return new Intl.DateTimeFormat('en-IN', {
    timeZone,
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  }).format(new Date(at));
}

/** The label/value lines of the document; exported so tests can check the content. */
export function resultLines(view: StudentResultView, timeZone: string) {
  const { result } = view;
  const details: [string, string][] = [
    ['Student', view.student.name],
    ...(view.student.rollNumber
      ? [['Roll number', view.student.rollNumber] as [string, string]]
      : []),
    ['Exam', view.exam.name],
    ['Level', view.exam.levelName],
    ...(view.exam.examCycle ? [['Exam cycle', view.exam.examCycle] as [string, string]] : []),
    ['Published on', resultDate(result.publishedAt, timeZone)],
  ];
  const summary: [string, string][] = [
    ['Marks obtained', `${num(result.marksObtained)} / ${num(result.totalMarks)}`],
    ['Percentage', `${num(result.percentage)}%`],
    ['Percentile', result.percentile === null ? 'Not available' : num(result.percentile)],
    ['Overall rank', rankText(result.overallRank, result.totals.overall)],
    ['Category rank', rankText(result.categoryRank, result.totals.category)],
    ['School rank', rankText(result.schoolRank, result.totals.school)],
    ['Qualification', QUALIFICATION_LABEL[view.qualification.status]],
  ];
  const sections = view.sections.map((section) => [
    section.name,
    `${num(section.marksObtained)} / ${num(section.maxMarks)}`,
    `${num(section.percentage)}%`,
    section.averageScore === null ? '-' : num(section.averageScore),
    section.topperScore === null ? '-' : num(section.topperScore),
    section.differenceFromAverage === null ? '-' : signed(section.differenceFromAverage),
  ]);
  return { details, summary, sections };
}

export function renderResultPdf(
  view: StudentResultView,
  organizationName: string,
  timeZone: string,
): Promise<ResultFile> {
  const { details, summary, sections } = resultLines(view, timeZone);
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({
      size: 'A4',
      margin: MARGIN,
      info: { Title: `Exam result: ${view.exam.name}`, Creator: 'Online Examination System' },
    });
    const chunks: Buffer[] = [];
    doc.on('data', (chunk: Buffer) => chunks.push(chunk));
    doc.on('end', () => {
      resolve({
        fileName: resultFileName(view),
        contentType: 'application/pdf',
        body: Buffer.concat(chunks),
      });
    });
    doc.on('error', reject);

    const width = doc.page.width - MARGIN * 2;
    doc.font('Helvetica-Bold').fontSize(16).text(organizationName, MARGIN, MARGIN);
    doc.font('Helvetica').fontSize(11).text('Official exam result');
    doc.moveDown(1.2);

    const pairs = (lines: [string, string][]) => {
      for (const [label, value] of lines) {
        doc.font('Helvetica-Bold').fontSize(10).text(`${label}: `, { continued: true });
        doc.font('Helvetica').text(value);
      }
    };
    pairs(details);
    doc.moveDown(1);
    doc.font('Helvetica-Bold').fontSize(12).text('Performance summary');
    doc.moveDown(0.4);
    pairs(summary);

    if (sections.length > 0) {
      doc.moveDown(1);
      doc.font('Helvetica-Bold').fontSize(12).text('Section-wise performance', MARGIN, doc.y);
      doc.moveDown(0.4);
      const columns = [0.32, 0.14, 0.12, 0.13, 0.13, 0.16];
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
      row(['Section', 'Score', 'Percent', 'Average', 'Top score', 'vs average'], true);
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
        'Averages and top scores are anonymous figures of all ranked candidates of this exam. ' +
          'This is a computer-generated result and needs no signature.',
        MARGIN,
        doc.y,
        { width },
      );
    doc.end();
  });
}

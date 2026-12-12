import PDFDocument from 'pdfkit';
import QRCode from 'qrcode';

import type { CardDocument } from './level3.repository.js';

/**
 * The admit card PDF (docs/level3-api.md, decision 10): organization, exam, Level 3, the student's
 * photo (a placeholder box without one), identity, school, venue and address, date and times,
 * instructions, the admit card number and a QR code. The QR code holds only the verification URL
 * with the signed token, never personal data.
 */
const MARGIN = 40;

export const ADMIT_CARD_INSTRUCTIONS = [
  'Bring this admit card (printed or on a screen) and a valid photo ID.',
  'Report to the venue at the reporting time. Late entry is not allowed after the exam starts.',
  'Mobile phones, calculators and smart watches are not allowed in the exam hall.',
  'Follow the instructions of the invigilators at all times.',
] as const;

export interface AdmitCardPdfInput {
  readonly card: CardDocument;
  readonly verifyUrl: string;
  readonly photo: { readonly body: Uint8Array; readonly contentType: string } | null;
  readonly dateLabel: string;
}

export async function renderAdmitCardPdf(input: AdmitCardPdfInput): Promise<Buffer> {
  const { card } = input;
  const qr = await QRCode.toBuffer(input.verifyUrl, { margin: 1, width: 220 });
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({
      size: 'A4',
      margin: MARGIN,
      info: {
        Title: `Admit card ${card.admit_card_number}`,
        Creator: 'Online Examination System',
      },
    });
    const chunks: Buffer[] = [];
    doc.on('data', (chunk: Buffer) => chunks.push(chunk));
    doc.on('end', () => {
      resolve(Buffer.concat(chunks));
    });
    doc.on('error', reject);

    const width = doc.page.width - MARGIN * 2;
    doc.font('Helvetica-Bold').fontSize(18).text(card.organization_display, MARGIN, MARGIN, {
      width,
      align: 'center',
    });
    doc
      .font('Helvetica-Bold')
      .fontSize(14)
      .text('ADMIT CARD - LEVEL 3', { width, align: 'center' });
    doc.font('Helvetica').fontSize(11).text(card.exam_title, { width, align: 'center' });
    doc.moveDown(1);

    const top = doc.y;
    // Photo box (top right).
    const photoX = MARGIN + width - 110;
    doc.rect(photoX, top, 110, 130).stroke();
    if (input.photo) {
      try {
        doc.image(Buffer.from(input.photo.body), photoX + 1, top + 1, {
          fit: [108, 128],
          align: 'center',
          valign: 'center',
        });
      } catch {
        doc
          .font('Helvetica')
          .fontSize(9)
          .text('Photo', photoX, top + 58, {
            width: 110,
            align: 'center',
          });
      }
    } else {
      doc
        .font('Helvetica')
        .fontSize(9)
        .text('Photo', photoX, top + 58, {
          width: 110,
          align: 'center',
        });
    }

    const rows: [string, string][] = [
      ['Student name', card.student_name],
      ['Application number', card.application_number],
      ['Roll number', card.roll_number],
      ['School', card.school_name ?? '-'],
      ['Exam date', input.dateLabel],
      ['Reporting time', card.reporting_time],
      ['Exam time', `${card.start_time} - ${card.end_time}`],
      ['Venue', card.venue_name],
      ['Address', `${card.address}, ${card.city}, ${card.state} ${card.pincode}`],
    ];
    let y = top;
    for (const [label, value] of rows) {
      doc.font('Helvetica-Bold').fontSize(10).text(`${label}:`, MARGIN, y, { width: 110 });
      doc
        .font('Helvetica')
        .fontSize(10)
        .text(value, MARGIN + 115, y, { width: width - 245 });
      y = Math.max(doc.y, y + 14) + 4;
    }

    y = Math.max(y, top + 140) + 10;
    doc.font('Helvetica-Bold').fontSize(11).text('Important instructions', MARGIN, y);
    doc.font('Helvetica').fontSize(10);
    for (const line of ADMIT_CARD_INSTRUCTIONS) doc.text(`- ${line}`, { width: width - 130 });

    const qrY = Math.max(doc.y + 20, y + 20);
    doc.image(qr, MARGIN, qrY, { width: 110 });
    doc.font('Helvetica').fontSize(9);
    doc.text('Scan to verify this admit card', MARGIN + 120, qrY + 10, { width: 250 });
    doc.text(`Admit card no: ${card.admit_card_number}`, MARGIN + 120, qrY + 26, { width: 300 });
    doc.text(`Version: ${String(card.document_version)}`, MARGIN + 120, qrY + 40, { width: 300 });
    doc.end();
  });
}

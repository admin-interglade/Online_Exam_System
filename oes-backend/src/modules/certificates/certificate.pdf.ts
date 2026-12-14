import PDFDocument from 'pdfkit';
import QRCode from 'qrcode';

import {
  fillPlaceholders,
  type PlaceholderValues,
  type TemplateConfiguration,
} from './certificates.rules.js';

/**
 * Certificate PDF (docs/certificates-api.md), rendered from the certificate's stored snapshot and
 * the template VERSION it was issued with, so re-rendering a certificate gives the same document.
 * The QR code holds only the public verification URL (the certificate number), never personal
 * data. Built-in Helvetica (Latin-1), like the receipts and the result PDF.
 */

/** What a certificate shows; captured when the certificate is created (never recomputed). */
export interface CertificateSnapshot {
  readonly organizationName: string;
  readonly studentName: string;
  readonly examName: string;
  readonly levelKey: string;
  readonly levelName: string;
  readonly examCycle: string | null;
  readonly schoolName: string | null;
  readonly overallRank: number | null;
  readonly overallTotal: number | null;
  readonly percentile: number | null;
  readonly publishedAt: string | null;
}

export interface CertificateRenderInput {
  readonly certificateNumber: string;
  readonly issuedAt: Date;
  readonly snapshot: CertificateSnapshot;
  readonly configuration: TemplateConfiguration;
  readonly verificationUrl: string;
  readonly timeZone: string;
}

export function displayDate(at: Date | string | null, timeZone: string): string {
  if (!at) return '';
  return new Intl.DateTimeFormat('en-IN', {
    timeZone,
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  }).format(new Date(at));
}

/** The texts of the certificate; exported so tests can check them without parsing a PDF. */
export function certificateTexts(input: CertificateRenderInput) {
  const { snapshot, configuration } = input;
  const values: PlaceholderValues = {
    studentName: snapshot.studentName,
    examName: snapshot.examName,
    levelName: snapshot.levelName,
    examCycle: snapshot.examCycle ?? '',
    rank: snapshot.overallRank === null ? '' : String(snapshot.overallRank),
    schoolName: snapshot.schoolName ?? '',
    issueDate: displayDate(input.issuedAt, input.timeZone),
  };
  const rank =
    configuration.showRank && snapshot.overallRank !== null
      ? fillPlaceholders(configuration.rankText || 'Overall rank {{rank}}', values)
      : null;
  return {
    title: configuration.title,
    studentName: snapshot.studentName,
    achievement: fillPlaceholders(configuration.achievementText, values),
    school: configuration.showSchool && snapshot.schoolName ? snapshot.schoolName : null,
    rank,
    details: [
      snapshot.examCycle ? `Exam cycle ${snapshot.examCycle}` : null,
      `Issued on ${values.issueDate ?? ''}`,
    ].filter((line): line is string => line !== null),
    footer: configuration.footerText,
  };
}

/** Draws the QR code as vector squares (no image needed). */
function drawQr(doc: PDFKit.PDFDocument, text: string, x: number, y: number, size: number) {
  const matrix = QRCode.create(text, { errorCorrectionLevel: 'M' }).modules;
  const quiet = 2;
  const cell = size / (matrix.size + quiet * 2);
  doc.save();
  doc.rect(x, y, size, size).fill('#FFFFFF');
  doc.fillColor('#000000');
  for (let row = 0; row < matrix.size; row += 1) {
    for (let col = 0; col < matrix.size; col += 1) {
      if (matrix.get(row, col)) {
        doc.rect(x + (col + quiet) * cell, y + (row + quiet) * cell, cell, cell);
      }
    }
  }
  doc.fill();
  doc.restore();
}

export function renderCertificatePdf(input: CertificateRenderInput): Promise<Buffer> {
  const { configuration } = input;
  const texts = certificateTexts(input);
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({
      size: 'A4',
      layout: configuration.orientation === 'LANDSCAPE' ? 'landscape' : 'portrait',
      margin: 0,
      info: {
        Title: `${configuration.title} ${input.certificateNumber}`,
        Creator: 'Online Examination System',
        // A fixed date keeps the document identical when it is rendered again.
        CreationDate: input.issuedAt,
        ModDate: input.issuedAt,
      },
    });
    const chunks: Buffer[] = [];
    doc.on('data', (chunk: Buffer) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const { width, height } = doc.page;
    const accent = configuration.accentColor;
    const margin = 36;
    const inner = width - margin * 2 - 80;
    const left = margin + 40;

    doc
      .lineWidth(6)
      .strokeColor(accent)
      .rect(margin, margin, width - margin * 2, height - margin * 2)
      .stroke();
    doc
      .lineWidth(1)
      .rect(margin + 10, margin + 10, width - margin * 2 - 20, height - margin * 2 - 20)
      .stroke();

    doc.fillColor('#333333').font('Helvetica-Bold').fontSize(14);
    doc.text(input.snapshot.organizationName, left, margin + 40, { width: inner, align: 'center' });
    doc.moveDown(0.8);
    doc.fillColor(accent).font('Helvetica-Bold').fontSize(30);
    doc.text(texts.title, { width: inner, align: 'center' });
    doc.moveDown(0.6);
    doc.fillColor('#333333').font('Helvetica').fontSize(13);
    doc.text('This is to certify that', { width: inner, align: 'center' });
    doc.moveDown(0.4);
    doc.fillColor('#000000').font('Helvetica-Bold').fontSize(26);
    doc.text(texts.studentName, { width: inner, align: 'center' });
    if (texts.school) {
      doc.moveDown(0.2);
      doc.fillColor('#333333').font('Helvetica').fontSize(12);
      doc.text(texts.school, { width: inner, align: 'center' });
    }
    doc.moveDown(0.6);
    doc.fillColor('#333333').font('Helvetica').fontSize(14);
    doc.text(texts.achievement, { width: inner, align: 'center' });
    if (texts.rank) {
      doc.moveDown(0.4);
      doc.fillColor(accent).font('Helvetica-Bold').fontSize(14);
      doc.text(texts.rank, { width: inner, align: 'center' });
    }
    doc.moveDown(0.6);
    doc.fillColor('#555555').font('Helvetica').fontSize(11);
    doc.text(texts.details.join('   |   '), { width: inner, align: 'center' });

    // Signatures, bottom left; QR code and number, bottom right.
    const bottom = height - margin - 40;
    const signatories = configuration.signatories;
    signatories.forEach((signatory, index) => {
      const x = left + index * 170;
      doc
        .strokeColor('#555555')
        .lineWidth(0.8)
        .moveTo(x, bottom - 40)
        .lineTo(x + 150, bottom - 40)
        .stroke();
      doc.fillColor('#000000').font('Helvetica-Bold').fontSize(10);
      doc.text(signatory.name, x, bottom - 34, { width: 150, align: 'center' });
      if (signatory.designation) {
        doc.fillColor('#555555').font('Helvetica').fontSize(9);
        doc.text(signatory.designation, { width: 150, align: 'center' });
      }
    });

    const qrSize = 84;
    const qrX = width - margin - 40 - qrSize;
    const qrY = bottom - qrSize - 14;
    if (configuration.showQrCode) drawQr(doc, input.verificationUrl, qrX, qrY, qrSize);
    doc.fillColor('#333333').font('Helvetica-Bold').fontSize(9);
    doc.text(`Certificate ID: ${input.certificateNumber}`, qrX - 116, bottom - 8, {
      width: qrSize + 116,
      align: 'right',
    });
    if (texts.footer) {
      doc.fillColor('#777777').font('Helvetica-Oblique').fontSize(8);
      doc.text(texts.footer, left, bottom + 8, { width: inner, align: 'center' });
    }
    doc.end();
  });
}

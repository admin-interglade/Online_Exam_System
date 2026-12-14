import PDFDocument from 'pdfkit';
import QRCode from 'qrcode';

import type { CertificateDocument } from './level3-results.repository.js';
import { achievementLabel } from './level3-results.rules.js';

/**
 * The Level 3 certificate PDF (docs/level3-results-api.md, decision 12): organization, student,
 * exam, level, achievement, rank where it applies, certificate number, issue date and a QR code
 * that points at the public verification page. The QR code holds only that URL.
 */
export interface CertificatePdfInput {
  readonly certificate: CertificateDocument;
  readonly verifyUrl: string;
  readonly issueDateLabel: string;
}

export async function renderCertificatePdf(input: CertificatePdfInput): Promise<Buffer> {
  const { certificate } = input;
  const qr = await QRCode.toBuffer(input.verifyUrl, { margin: 1, width: 200 });
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({
      size: 'A4',
      layout: 'landscape',
      margin: 50,
      info: {
        Title: `Certificate ${certificate.certificate_number}`,
        Creator: 'Online Examination System',
      },
    });
    const chunks: Buffer[] = [];
    doc.on('data', (chunk: Buffer) => chunks.push(chunk));
    doc.on('end', () => {
      resolve(Buffer.concat(chunks));
    });
    doc.on('error', reject);

    const width = doc.page.width - 100;
    doc
      .rect(25, 25, doc.page.width - 50, doc.page.height - 50)
      .lineWidth(2)
      .stroke();
    doc
      .font('Helvetica-Bold')
      .fontSize(20)
      .text(certificate.organization_name, 50, 70, { width, align: 'center' });
    doc.moveDown(0.6);
    doc.font('Helvetica-Bold').fontSize(32).text('Certificate', { width, align: 'center' });
    doc.moveDown(0.4);
    doc.font('Helvetica').fontSize(14).text('This is to certify that', { width, align: 'center' });
    doc.moveDown(0.4);
    doc
      .font('Helvetica-Bold')
      .fontSize(28)
      .text(certificate.student_name, { width, align: 'center' });
    doc.moveDown(0.4);
    const achievement = achievementLabel({
      type: certificate.certificate_type,
      winnerType: certificate.winner_type,
    });
    doc
      .font('Helvetica')
      .fontSize(14)
      .text(
        `has achieved ${achievement}${certificate.rank ? ` (Rank ${String(certificate.rank)})` : ''} in`,
        { width, align: 'center' },
      );
    doc.moveDown(0.4);
    doc
      .font('Helvetica-Bold')
      .fontSize(18)
      .text(`${certificate.exam_title} - ${certificate.level_name}`, { width, align: 'center' });

    const bottom = doc.page.height - 150;
    doc.image(qr, 60, bottom, { width: 90 });
    doc.font('Helvetica').fontSize(10);
    doc.text('Scan to verify this certificate', 160, bottom + 20, { width: 220 });
    doc.text(`Certificate no: ${certificate.certificate_number}`, 160, bottom + 38, {
      width: 260,
    });
    doc.text(`Issued on: ${input.issueDateLabel}`, 160, bottom + 54, { width: 260 });
    doc.end();
  });
}

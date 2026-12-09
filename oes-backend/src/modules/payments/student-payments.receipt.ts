import PDFDocument from 'pdfkit';

import { toDecimalString, toMinor } from './money.js';

/**
 * The PDF receipt of a paid registration fee, rendered on demand from the payment row (nothing
 * is stored; the receipt number is fixed when the payment succeeds, so every download shows the
 * same document). Built-in Helvetica (Latin-1), as the financial report exports use.
 */
export interface ReceiptData {
  readonly id: string;
  readonly purpose: 'REGISTRATION_FEE' | 'EXAM_FEE';
  readonly receipt_number: string;
  readonly amount: string;
  readonly base_amount: string | null;
  readonly discount_amount: string;
  readonly tax_amount: string | null;
  readonly currency: string;
  readonly paid_at: Date | null;
  readonly provider_payment_id: string | null;
  readonly exam_cycle_id: string | null;
  readonly full_name: string;
  readonly email: string;
  readonly organization_name: string;
  readonly school_name: string | null;
  readonly coupon_code: string | null;
  readonly method: string | null;
}

export interface ReceiptFile {
  readonly fileName: string;
  readonly contentType: 'application/pdf';
  readonly body: Buffer;
}

const MARGIN = 50;

/** `INR 1,180.00` (Latin-1 safe: no rupee sign). */
export function receiptAmount(amount: string, currency: string): string {
  const [units = '0', fraction = '00'] = toDecimalString(toMinor(amount)).split('.');
  return `${currency} ${new Intl.NumberFormat('en-IN').format(BigInt(units))}.${fraction}`;
}

export function receiptDate(at: Date | null, timeZone: string): string {
  if (!at) return '-';
  return new Intl.DateTimeFormat('en-IN', {
    timeZone,
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    timeZoneName: 'short',
  }).format(at);
}

/** Download name: `receipt-RCPT-2026-001001.pdf` (only safe characters). */
export function receiptFileName(receiptNumber: string): string {
  return `receipt-${receiptNumber.replace(/[^A-Za-z0-9._-]+/g, '-')}.pdf`;
}

export function receiptLines(data: ReceiptData, timeZone: string) {
  const description =
    data.purpose === 'REGISTRATION_FEE'
      ? `Registration fee${data.exam_cycle_id ? ` (exam cycle ${data.exam_cycle_id})` : ''}`
      : 'Exam fee';
  const details: [string, string][] = [
    ['Receipt number', data.receipt_number],
    ['Date of payment', receiptDate(data.paid_at, timeZone)],
    ['Student', data.full_name],
    ['Email', data.email],
    ...(data.school_name ? [['School', data.school_name] as [string, string]] : []),
    ['Payment reference', data.id],
    ['Transaction ID', data.provider_payment_id ?? '-'],
    ...(data.method ? [['Payment method', data.method.toUpperCase()] as [string, string]] : []),
    ['Status', 'Paid'],
  ];
  const amounts: [string, string][] = [
    [description, receiptAmount(data.base_amount ?? data.amount, data.currency)],
  ];
  if (toMinor(data.discount_amount) > 0n) {
    amounts.push([
      `Discount${data.coupon_code ? ` (coupon ${data.coupon_code})` : ''}`,
      `- ${receiptAmount(data.discount_amount, data.currency)}`,
    ]);
  }
  if (data.tax_amount !== null && toMinor(data.tax_amount) > 0n) {
    amounts.push(['Tax', receiptAmount(data.tax_amount, data.currency)]);
  }
  return { details, amounts, total: receiptAmount(data.amount, data.currency) };
}

export function renderReceiptPdf(data: ReceiptData, timeZone: string): Promise<ReceiptFile> {
  const { details, amounts, total } = receiptLines(data, timeZone);
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({
      size: 'A4',
      margin: MARGIN,
      info: {
        Title: `Payment receipt ${data.receipt_number}`,
        Creator: 'Online Examination System',
      },
    });
    const chunks: Buffer[] = [];
    doc.on('data', (chunk: Buffer) => chunks.push(chunk));
    doc.on('end', () => {
      resolve({
        fileName: receiptFileName(data.receipt_number),
        contentType: 'application/pdf',
        body: Buffer.concat(chunks),
      });
    });
    doc.on('error', reject);

    const width = doc.page.width - MARGIN * 2;
    doc.font('Helvetica-Bold').fontSize(16).text(data.organization_name, MARGIN, MARGIN);
    doc.font('Helvetica').fontSize(11).text('Payment receipt');
    doc.moveDown(1.2);

    for (const [label, value] of details) {
      doc.font('Helvetica-Bold').fontSize(10).text(`${label}: `, { continued: true });
      doc.font('Helvetica').text(value);
    }
    doc.moveDown(1.2);

    const amountX = MARGIN + width * 0.65;
    const row = (label: string, value: string, bold = false) => {
      const y = doc.y;
      doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(10);
      doc.text(label, MARGIN, y, { width: width * 0.62 });
      const after = doc.y;
      doc.text(value, amountX, y, { width: width * 0.35, align: 'right' });
      doc.y = Math.max(after, doc.y) + 4;
    };
    row('Description', 'Amount', true);
    doc
      .moveTo(MARGIN, doc.y)
      .lineTo(MARGIN + width, doc.y)
      .stroke();
    doc.y += 6;
    for (const [label, value] of amounts) row(label, value);
    doc
      .moveTo(MARGIN, doc.y)
      .lineTo(MARGIN + width, doc.y)
      .stroke();
    doc.y += 6;
    row('Total paid', total, true);

    doc.moveDown(2);
    doc
      .font('Helvetica-Oblique')
      .fontSize(8)
      .text('This is a computer-generated receipt and needs no signature.', MARGIN, doc.y, {
        width,
      });
    doc.end();
  });
}

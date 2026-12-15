/**
 * Branded HTML for outgoing email. Every message gets the same frame (header with the portal
 * name, white card, footer); senders supply only the body. Table layout and inline styles,
 * because many mail clients (Gmail, Outlook) ignore <style> blocks and modern CSS.
 */

const BRAND_COLOR = '#1d4ed8';
const TEXT_COLOR = '#1f2937';
const MUTED_COLOR = '#6b7280';
const FONT = "Segoe UI, Roboto, Helvetica, Arial, sans-serif";

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** A paragraph of plain text (escaped). */
export function emailParagraph(text: string): string {
  return `<p style="margin:0 0 16px;font-size:15px;line-height:1.6;color:${TEXT_COLOR};">${escapeHtml(text)}</p>`;
}

/** Small grey text, e.g. "If you did not ask for this, ignore this email." */
export function emailNote(text: string): string {
  return `<p style="margin:16px 0 0;font-size:13px;line-height:1.5;color:${MUTED_COLOR};">${escapeHtml(text)}</p>`;
}

/** A one-time code shown large and spaced, easy to read and copy. */
export function emailCode(code: string): string {
  return `<div style="margin:8px 0 24px;text-align:center;">
  <span style="display:inline-block;padding:14px 28px;background:#eff6ff;border:1px solid #bfdbfe;border-radius:10px;font-family:Consolas,Menlo,monospace;font-size:30px;font-weight:700;letter-spacing:8px;color:${BRAND_COLOR};">${escapeHtml(code)}</span>
</div>`;
}

/** A call-to-action button, with the raw link below for clients that block buttons. */
export function emailButton(url: string, label: string): string {
  const href = escapeHtml(url);
  return `<div style="margin:8px 0 24px;text-align:center;">
  <a href="${href}" style="display:inline-block;padding:13px 28px;background:${BRAND_COLOR};border-radius:8px;color:#ffffff;font-size:15px;font-weight:600;text-decoration:none;">${escapeHtml(label)}</a>
</div>
<p style="margin:0 0 16px;font-size:12px;line-height:1.5;color:${MUTED_COLOR};word-break:break-all;">If the button does not work, copy this link into your browser:<br><a href="${href}" style="color:${BRAND_COLOR};">${href}</a></p>`;
}

const URL_ONLY = /^https?:\/\/\S+$/;
const URL_ANYWHERE = /(https?:\/\/[^\s<]+)/g;

/**
 * Fallback for messages sent as plain text only: paragraphs stay paragraphs, a line that is
 * just a link becomes a button, and other links become clickable.
 */
export function textToEmailHtml(text: string): string {
  return text
    .split(/\n{2,}/)
    .map((block) => block.trim())
    .filter((block) => block.length > 0)
    .map((block) => {
      if (URL_ONLY.test(block)) return emailButton(block, 'Open link');
      const html = escapeHtml(block)
        .replace(URL_ANYWHERE, (url) => `<a href="${url}" style="color:${BRAND_COLOR};">${url}</a>`)
        .replace(/\n/g, '<br>');
      return `<p style="margin:0 0 16px;font-size:15px;line-height:1.6;color:${TEXT_COLOR};">${html}</p>`;
    })
    .join('\n');
}

/** True when the HTML is already a whole document (it is then sent as it is). */
export function isFullHtmlDocument(html: string): boolean {
  return /<html[\s>]/i.test(html);
}

export interface EmailLayoutOptions {
  /** Shown in the header and footer, e.g. "Exam Portal". */
  readonly brandName: string;
  readonly subject: string;
  /** The message body (trusted HTML from the helpers above or a sanitized template). */
  readonly bodyHtml: string;
}

export function renderEmailLayout({ brandName, subject, bodyHtml }: EmailLayoutOptions): string {
  const brand = escapeHtml(brandName);
  const year = String(new Date().getFullYear());
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(subject)}</title>
</head>
<body style="margin:0;padding:0;background:#f3f4f6;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f3f4f6;font-family:${FONT};">
  <tr>
    <td align="center" style="padding:32px 16px;">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;">
        <tr>
          <td style="background:${BRAND_COLOR};border-radius:12px 12px 0 0;padding:20px 32px;">
            <span style="font-size:20px;font-weight:700;color:#ffffff;letter-spacing:0.3px;">&#127891; ${brand}</span>
          </td>
        </tr>
        <tr>
          <td style="background:#ffffff;padding:32px;border-radius:0 0 12px 12px;border:1px solid #e5e7eb;border-top:none;">
            <h1 style="margin:0 0 20px;font-size:20px;line-height:1.3;color:${TEXT_COLOR};">${escapeHtml(subject)}</h1>
            ${bodyHtml}
          </td>
        </tr>
        <tr>
          <td align="center" style="padding:20px 16px;font-size:12px;line-height:1.5;color:${MUTED_COLOR};">
            This is an automated message from ${brand}. Please do not reply to this email.<br>
            &copy; ${year} ${brand}
          </td>
        </tr>
      </table>
    </td>
  </tr>
</table>
</body>
</html>`;
}

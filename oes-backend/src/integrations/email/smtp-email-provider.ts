import nodemailer, { type Transporter } from 'nodemailer';
import type SMTPTransport from 'nodemailer/lib/smtp-transport/index.js';
import type { Logger } from 'pino';

import { maskEmail } from '../../common/security/redaction.js';
import { ProviderError, type ProviderErrorKind } from '../errors.js';

import { isFullHtmlDocument, renderEmailLayout, textToEmailHtml } from './email-layout.js';
import type { EmailMessage, EmailProvider, SendReceipt } from './email-provider.js';

export interface SmtpEmailProviderOptions {
  readonly host: string;
  readonly port: number;
  /** `true` = TLS from the first byte (port 465); `false` = STARTTLS upgrade (port 587). */
  readonly secure: boolean;
  readonly user: string;
  readonly password: string;
  /** Sender shown to recipients, e.g. `Exam Portal <no-reply@example.com>`. */
  readonly from: string;
  readonly timeoutMs: number;
  readonly logger: Logger;
}

/** Sends email through any SMTP server (Gmail, SES SMTP, Mailgun, ...) using Nodemailer. */
export class SmtpEmailProvider implements EmailProvider {
  readonly name = 'smtp';
  private readonly transporter: Transporter<SMTPTransport.SentMessageInfo>;
  /** Shown in the email header and footer: the display name of `from`. */
  private readonly brandName: string;

  constructor(private readonly options: SmtpEmailProviderOptions) {
    this.brandName = displayNameOf(options.from) ?? 'Exam Portal';
    this.transporter = nodemailer.createTransport({
      host: options.host,
      port: options.port,
      secure: options.secure,
      auth: { user: options.user, pass: options.password },
      connectionTimeout: options.timeoutMs,
      greetingTimeout: options.timeoutMs,
      socketTimeout: options.timeoutMs,
    });
  }

  async send(message: EmailMessage): Promise<SendReceipt> {
    try {
      const info = await this.transporter.sendMail({
        from: this.options.from,
        to: [...message.to],
        subject: message.subject,
        text: message.text,
        html: this.htmlFor(message),
        headers: { 'X-Idempotency-Key': message.idempotencyKey },
      });
      this.options.logger.info(
        { provider: 'email', to: message.to.map(maskEmail), template: message.template },
        'email sent via smtp',
      );
      return { providerMessageId: info.messageId, acceptedAt: new Date() };
    } catch (error: unknown) {
      throw new ProviderError('smtp', smtpErrorKind(error), { cause: error });
    }
  }

  /** Every email is sent branded: the sender's body inside the portal layout. */
  private htmlFor(message: EmailMessage): string {
    if (message.html && isFullHtmlDocument(message.html)) return message.html;
    return renderEmailLayout({
      brandName: this.brandName,
      subject: message.subject,
      bodyHtml: message.html ?? textToEmailHtml(message.text),
    });
  }
}

/** `Exam Portal <a@b.com>` or `"Exam Portal" <a@b.com>` → `Exam Portal`. */
function displayNameOf(from: string): string | null {
  const match = /^\s*"?([^"<]+?)"?\s*</.exec(from);
  return match?.[1]?.trim() || null;
}

function smtpErrorKind(error: unknown): ProviderErrorKind {
  const { code, responseCode } = (error ?? {}) as { code?: string; responseCode?: number };
  if (code === 'EAUTH' || responseCode === 535) return 'unauthorized';
  if (code === 'ETIMEDOUT') return 'timeout';
  if (code === 'ECONNECTION' || code === 'ESOCKET' || code === 'EDNS') return 'network';
  if (responseCode === 421 || responseCode === 450 || responseCode === 451) return 'rate_limited';
  if (responseCode !== undefined && responseCode >= 500) return 'bad_request';
  return 'upstream';
}

import type { AppDependencies } from '../app.js';
import type { ApiRouter } from '../common/http/api-router.js';
import { MockEmailProvider } from '../integrations/email/email-provider.js';
import { MockSmsProvider } from '../integrations/sms/sms-provider.js';

/**
 * LOCAL DEVELOPMENT ONLY: `GET /__dev/outbox` lists what the mock email and SMS adapters
 * recorded, so a developer can read the verification code that would have been sent. Codes are
 * never logged, so there is no other way to see them locally.
 *
 * Registered only when APP_ENV=local AND the adapters are mocks (see routes/index.ts). It is
 * never available in development, staging or production, and never used by the frontend.
 */
export function devOutboxRoutes(api: ApiRouter, deps: AppDependencies): void {
  const { email, sms } = deps.integrations;
  if (!(email instanceof MockEmailProvider) || !(sms instanceof MockSmsProvider)) return;

  api.get('/__dev/outbox', { schema: { hide: true } }, () => ({
    note: 'Local development only. Mock adapters record messages instead of sending them.',
    email: email.outbox.slice(-10).map((message) => ({
      to: message.to,
      subject: message.subject,
      text: message.text,
    })),
    sms: sms.outbox.slice(-10).map((message) => ({ to: message.to, body: message.body })),
  }));
}

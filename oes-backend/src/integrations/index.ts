import type { Logger } from 'pino';

import type { AppConfig } from '../config/index.js';
import { instrumentPaymentGateway } from '../observability/payment-instrumentation.js';
import { instrumentProvider } from '../observability/provider-instrumentation.js';

import { type CaptchaVerifier, createCaptchaVerifier } from './captcha/captcha-verifier.js';
import { type EmailProvider, MockEmailProvider } from './email/email-provider.js';
import { SmtpEmailProvider } from './email/smtp-email-provider.js';
import { ProviderError } from './errors.js';
import {
  type FaceAnalysisProvider,
  MockFaceAnalysisProvider,
} from './face-match/face-analysis-provider.js';
import { type FaceMatchProvider, MockFaceMatchProvider } from './face-match/face-match-provider.js';
import { type IdentityProvider, MockIdentityProvider } from './identity/identity-provider.js';
import {
  type MobileWidgetVerifier,
  Msg91WidgetVerifier,
} from './msg91/msg91-widget-verifier.js';
import { MockPaymentGateway, type PaymentGateway } from './payments/payment-gateway.js';
import { RazorpayPaymentGateway } from './payments/razorpay-gateway.js';
import { MockSmsProvider, type SmsProvider } from './sms/sms-provider.js';
import { InMemoryObjectStorage, type ObjectStorageProvider } from './storage/object-storage.js';
import { type IdempotencyStore, InMemoryIdempotencyStore } from './webhooks/idempotency.js';
import { MockWhatsAppProvider, type WhatsAppProvider } from './whatsapp/whatsapp-provider.js';

/**
 * All external-service ports. Modules depend on these interfaces, never on vendor SDKs.
 * A live adapter is added beside its mock (e.g. `email/ses-email-provider.ts`). It reads
 * credentials from config, uses `createHttpClient`, and maps vendor errors to
 * `ProviderError`. It is selected here once `INTEGRATIONS_MODE` gains a `live` value
 * after approval.
 */
export interface Integrations {
  readonly email: EmailProvider;
  readonly sms: SmsProvider;
  readonly whatsapp: WhatsAppProvider;
  readonly storage: ObjectStorageProvider;
  readonly payments: PaymentGateway;
  readonly identity: IdentityProvider;
  readonly idempotency: IdempotencyStore;
  readonly captcha: CaptchaVerifier;
  /** Pre-exam identity verification: selfie vs registered profile photo. */
  readonly faceMatch: FaceMatchProvider;
  /** Webcam monitoring: faces in an exam snapshot (count, turned away). */
  readonly faceAnalysis: FaceAnalysisProvider;
  /** MSG91 OTP widget token check (mobile verification); `null` = not configured. */
  readonly mobileWidget: MobileWidgetVerifier | null;
}

export function createIntegrations(config: AppConfig, logger: Logger): Integrations {
  const log = logger.child({ component: 'integrations' });
  // `mock` is the only mode until live providers are approved. Branch on
  // `config.integrations.mode` here when a `live` mode is added to env.schema.ts.
  log.info(
    { mode: config.integrations.mode },
    'using mock integration adapters; no external messages or payments are sent',
  );
  return {
    email: instrumentProvider('email', createEmailProvider(config, log)),
    sms: instrumentProvider('sms', new MockSmsProvider(log)),
    whatsapp: instrumentProvider('whatsapp', new MockWhatsAppProvider(log)),
    storage: instrumentProvider('storage', new InMemoryObjectStorage()),
    payments: instrumentPaymentGateway(createPaymentGateway(config, log)),
    identity: instrumentProvider('identity', new MockIdentityProvider()),
    idempotency: new InMemoryIdempotencyStore(),
    // CAPTCHA has a live adapter (OES-32): staging and production must not accept mock tokens.
    captcha: createCaptchaVerifier({
      provider: config.contact.captcha.provider,
      secretKey: config.contact.captcha.secretKey,
      timeoutMs: config.integrations.http.timeoutMs,
      logger: log,
    }),
    // No face-matching vendor is approved yet: the mock does not inspect images.
    faceMatch: instrumentProvider('face-match', new MockFaceMatchProvider()),
    faceAnalysis: instrumentProvider('face-analysis', new MockFaceAnalysisProvider()),
    mobileWidget: config.integrations.msg91
      ? new Msg91WidgetVerifier({
          authKey: config.integrations.msg91.authKey,
          timeoutMs: config.integrations.http.timeoutMs,
          logger: log,
        })
      : null,
  };
}

/** `mock` records email in memory; `smtp` really sends it (Nodemailer). */
function createEmailProvider(config: AppConfig, logger: Logger): EmailProvider {
  if (config.email.provider === 'mock') return new MockEmailProvider(logger);
  const smtp = config.email.smtp;
  if (!smtp) throw new ProviderError('smtp', 'not_configured');
  logger.info({ provider: 'smtp', host: smtp.host }, 'using the live SMTP email provider');
  return new SmtpEmailProvider({ ...smtp, timeoutMs: config.integrations.http.timeoutMs, logger });
}

/**
 * The payment gateway has a live adapter: staging and production must use it (the config refuses
 * `mock` there). The mock never moves money.
 */
function createPaymentGateway(config: AppConfig, logger: Logger): PaymentGateway {
  if (config.payments.provider === 'mock') return new MockPaymentGateway();
  const razorpay = config.payments.razorpay;
  if (!razorpay) throw new ProviderError('razorpay', 'not_configured');
  logger.info({ provider: 'razorpay' }, 'using the live Razorpay payment gateway');
  return new RazorpayPaymentGateway({
    ...razorpay,
    timeoutMs: config.integrations.http.timeoutMs,
    maxRetries: config.integrations.http.maxRetries,
    logger,
  });
}

export {
  type CaptchaVerifier,
  MOCK_CAPTCHA_PASS_TOKEN,
  MockCaptchaVerifier,
} from './captcha/captcha-verifier.js';
export { isProviderError, ProviderError } from './errors.js';
export {
  type DetectedFace,
  type FaceAnalysisProvider,
  type FaceAnalysisResult,
  MockFaceAnalysisProvider,
} from './face-match/face-analysis-provider.js';
export {
  type FaceImage,
  type FaceMatchProvider,
  type FaceMatchResult,
  MockFaceMatchProvider,
} from './face-match/face-match-provider.js';
export { createHttpClient, type HttpClient } from './http/http-client.js';

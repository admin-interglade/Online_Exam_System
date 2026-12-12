import type { AppDependencies } from '../../app.js';
import { HEADERS } from '../../common/constants/headers.js';
import { ROLES } from '../../common/constants/roles.js';
import { AppError } from '../../common/errors/app-error.js';
import type { ApiRouter } from '../../common/http/api-router.js';
import {
  dataResponseSchema,
  errorResponseSchema,
  ok,
  standardErrorResponses,
} from '../../common/http/response.js';
import { zodIssuesToDetails } from '../../common/validation/schemas.js';
import type { VerifiedWebhookEvent } from '../../integrations/webhooks/webhook.types.js';
import { authenticate, requireAccess } from '../../middleware/auth.js';
import { createRateLimiter } from '../../middleware/security.js';
import { requireVerifiedContacts } from '../auth/index.js';

import {
  couponQuoteSchema,
  createOrderBodySchema,
  historyQuerySchema,
  historySchema,
  idempotencyKeySchema,
  noQuerySchema,
  paymentOrderSchema,
  paymentParamsSchema,
  paymentStatusSchema,
  registrationFeeSchema,
  resendReceiptBodySchema,
  resendReceiptResultSchema,
  validateCouponBodySchema,
  verificationSchema,
  verifyBodySchema,
  webhookParamsSchema,
  webhookResultSchema,
} from './student-payments.schemas.js';
import { StudentPaymentsService } from './student-payments.service.js';

export const StudentPaymentPermissions = {
  READ: 'payments:read',
  CREATE: 'payments:create',
} as const;

const services = new WeakMap<AppDependencies, StudentPaymentsService>();

/** One service per app, so the gateway re-check throttle is shared by every route. */
export function studentPayments(deps: AppDependencies): StudentPaymentsService {
  let service = services.get(deps);
  if (!service) {
    service = new StudentPaymentsService({
      db: deps.db,
      audit: deps.audit,
      logger: deps.logger.child({ module: 'payments' }),
      gateway: deps.integrations.payments,
      idempotency: deps.integrations.idempotency,
      settings: deps.tenantSettings,
      timeZone: deps.config.publicSite.timeZone,
    });
    services.set(deps, service);
  }
  return service;
}

const tags = ['student-payments'];
const security = [{ sessionCookie: [] }];
const student = (permission: string) =>
  requireAccess({ anyRole: [ROLES.STUDENT], allPermissions: [permission] });

/** `/api/v1/student/registration-fee`: the fee, coupons, orders and payment status. */
export function studentRegistrationFeeController(api: ApiRouter, deps: AppDependencies): void {
  const payments = studentPayments(deps);
  const read = student(StudentPaymentPermissions.READ);
  const create = student(StudentPaymentPermissions.CREATE);
  const couponLimit = createRateLimiter({ windowMs: 600_000, max: 30 });
  const orderLimit = createRateLimiter({ windowMs: 600_000, max: 30 });

  api.get(
    '/',
    {
      preHandler: read,
      schema: {
        tags,
        security,
        summary: 'The registration fee the signed-in student owes, and its payment status',
        query: noQuerySchema,
        response: { 200: dataResponseSchema(registrationFeeSchema), ...standardErrorResponses },
      },
    },
    async (request, response) => {
      response.setHeader('Cache-Control', 'private, no-store');
      return ok(await payments.registrationFee(await authenticate(request)));
    },
  );

  api.post(
    '/validate-coupon',
    {
      preHandler: [couponLimit, create],
      schema: {
        tags,
        security,
        summary: 'Check a coupon code and get the discounted total (nothing is reserved)',
        description:
          'Errors: COUPON_NOT_FOUND (404), COUPON_EXPIRED (422), COUPON_NOT_ELIGIBLE (422), COUPON_USAGE_LIMIT_REACHED (409), FEE_NOT_CONFIGURED (404).',
        body: validateCouponBodySchema,
        response: {
          200: dataResponseSchema(couponQuoteSchema),
          409: errorResponseSchema,
          422: errorResponseSchema,
          ...standardErrorResponses,
        },
      },
    },
    async (request) => ok(await payments.validateCoupon(await authenticate(request), request.body)),
  );

  api.post(
    '/create-order',
    {
      preHandler: [orderLimit, create, requireVerifiedContacts],
      schema: {
        tags,
        security,
        summary: 'Create the payment and its gateway order (idempotent per Idempotency-Key)',
        description:
          'Header Idempotency-Key (required): the same key returns the same payment and order. A new key cancels the student’s older unfinished attempt. 409 PAYMENT_ALREADY_COMPLETED when the fee is paid. Coupon errors as in validate-coupon. 502 when the gateway does not answer (retry with the same key).',
        body: createOrderBodySchema,
        response: {
          201: dataResponseSchema(paymentOrderSchema),
          409: errorResponseSchema,
          422: errorResponseSchema,
          502: errorResponseSchema,
          ...standardErrorResponses,
        },
      },
    },
    async (request, response) => {
      const key = idempotencyKeySchema.safeParse(request.headers[HEADERS.IDEMPOTENCY_KEY]);
      if (!key.success) {
        throw AppError.validation(
          zodIssuesToDetails(key.error, `headers.${HEADERS.IDEMPOTENCY_KEY}`),
        );
      }
      const order = await payments.createOrder(await authenticate(request), key.data, request.body);
      response.status(201).setHeader('Cache-Control', 'private, no-store');
      return ok(order);
    },
  );

  api.get(
    '/status/:paymentId',
    {
      preHandler: read,
      schema: {
        tags,
        security,
        summary: 'Status of one of the student’s payments (re-checks the gateway while open)',
        params: paymentParamsSchema,
        response: { 200: dataResponseSchema(paymentStatusSchema), ...standardErrorResponses },
      },
    },
    async (request, response) => {
      response.setHeader('Cache-Control', 'private, no-store');
      return ok(await payments.status(await authenticate(request), request.params.paymentId));
    },
  );
}

/** `/api/v1/payments/verify`: the checkout callback, verified with the gateway. */
export function paymentVerifyController(api: ApiRouter, deps: AppDependencies): void {
  const payments = studentPayments(deps);
  const verifyLimit = createRateLimiter({ windowMs: 600_000, max: 60 });
  api.post(
    '/verify',
    {
      preHandler: [verifyLimit, student(StudentPaymentPermissions.CREATE)],
      schema: {
        tags,
        security,
        summary: 'Verify a checkout callback; the payment state comes from the gateway',
        description:
          '400 PAYMENT_SIGNATURE_INVALID when the signature or order does not match (the payment is unchanged). A gateway outage answers paymentStatus PENDING; poll the status endpoint.',
        body: verifyBodySchema,
        response: { 200: dataResponseSchema(verificationSchema), ...standardErrorResponses },
      },
    },
    async (request) => ok(await payments.verify(await authenticate(request), request.body)),
  );
}

/** `/api/v1/student/payments`: history and receipts. */
export function studentPaymentsController(api: ApiRouter, deps: AppDependencies): void {
  const payments = studentPayments(deps);
  const read = student(StudentPaymentPermissions.READ);
  const resendLimit = createRateLimiter({ windowMs: 600_000, max: 10 });

  api.get(
    '/',
    {
      preHandler: read,
      schema: {
        tags,
        security,
        summary: 'The student’s own payments, latest first',
        query: historyQuerySchema,
        response: { 200: dataResponseSchema(historySchema), ...standardErrorResponses },
      },
    },
    async (request, response) => {
      response.setHeader('Cache-Control', 'private, no-store');
      return ok(await payments.history(await authenticate(request), request.query));
    },
  );

  api.get(
    '/:paymentId/receipt',
    {
      preHandler: read,
      schema: {
        tags,
        security,
        summary: 'Download the PDF receipt of a successful payment (application/pdf)',
        description: '409 RECEIPT_NOT_READY when the payment has not succeeded.',
        params: paymentParamsSchema,
        response: { 409: errorResponseSchema, ...standardErrorResponses },
      },
    },
    async (request, response) => {
      const file = await payments.receipt(await authenticate(request), request.params.paymentId);
      response
        .status(200)
        .type(file.contentType)
        .set('Content-Disposition', `attachment; filename="${file.fileName}"`)
        .set('Cache-Control', 'private, no-store')
        .set('X-Content-Type-Options', 'nosniff')
        .send(file.body);
      return undefined;
    },
  );

  api.post(
    '/:paymentId/resend-receipt',
    {
      preHandler: [resendLimit, read],
      schema: {
        tags,
        security,
        summary: 'Email the receipt again (to any address the student gives)',
        description:
          '202 when queued. 429 with Retry-After within a minute of the previous email. 409 RECEIPT_NOT_READY.',
        params: paymentParamsSchema,
        body: resendReceiptBodySchema,
        response: {
          202: dataResponseSchema(resendReceiptResultSchema),
          409: errorResponseSchema,
          503: errorResponseSchema,
          ...standardErrorResponses,
        },
      },
    },
    async (request, response) => {
      await payments.resendReceipt(
        await authenticate(request),
        request.params.paymentId,
        request.body.email,
      );
      response.status(202);
      return ok({ paymentId: request.params.paymentId, status: 'QUEUED' as const });
    },
  );
}

/** `/api/v1/webhooks/payments/:gateway`: signed payment events from the gateway. */
export function paymentWebhookController(api: ApiRouter, deps: AppDependencies): void {
  const payments = studentPayments(deps);
  // PUBLIC: called by the payment gateway, which has no session. Authenticated by the gateway's
  // signature over the raw body (`PaymentGateway.parseWebhook`); events are applied once per
  // gateway event id and every transition is idempotent.
  api.post(
    '/:gateway',
    {
      schema: {
        tags: ['payment-webhooks'],
        summary: 'Payment events from the gateway (signed): captured, failed, order paid',
        description:
          'Razorpay: X-Razorpay-Signature (hex HMAC-SHA256 of the raw body with RAZORPAY_WEBHOOK_SECRET) and X-Razorpay-Event-Id. 401 when the signature is missing or wrong; 404 for another gateway.',
        params: webhookParamsSchema,
        response: { 200: dataResponseSchema(webhookResultSchema), ...standardErrorResponses },
      },
    },
    async (request) => {
      const gateway = deps.integrations.payments;
      if (request.params.gateway !== gateway.provider) throw AppError.notFound('webhook');
      if (!request.rawBody) throw AppError.unauthenticated();
      const headers: Record<string, string | undefined> = {};
      for (const [name, value] of Object.entries(request.headers)) {
        headers[name] = typeof value === 'string' ? value : undefined;
      }
      let event: VerifiedWebhookEvent;
      try {
        event = await gateway.parseWebhook(request.rawBody, headers);
      } catch (error) {
        request.log.warn({ err: error }, 'payment webhook rejected');
        throw AppError.unauthenticated();
      }
      return ok(await payments.handleWebhook(event));
    },
  );
}

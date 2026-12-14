import type { Request } from 'express';

import type { AppDependencies } from '../../app.js';
import { cacheTtlPolicy } from '../../common/cache/index.js';
import { ROLES } from '../../common/constants/roles.js';
import { AppError } from '../../common/errors/app-error.js';
import type { ApiRouter } from '../../common/http/api-router.js';
import {
  dataResponseSchema,
  errorResponseSchema,
  ok,
  standardErrorResponses,
} from '../../common/http/response.js';
import { authenticate, requireAccess } from '../../middleware/auth.js';
import { instrumentExamRunner } from '../../observability/exam-instrumentation.js';
import { deviceFingerprintOf } from '../exams/index.js';

import {
  answerBodySchema,
  answerResultSchema,
  attemptParamsSchema,
  attemptQuestionParamsSchema,
  attemptQuestionsSchema,
  attemptStatusSchema,
  forceSubmitBodySchema,
  forceSubmitResultSchema,
  idempotencyKeySchema,
  navigateBodySchema,
  navigateResultSchema,
  proctorEventBatchBodySchema,
  proctorEventBatchResultSchema,
  proctorEventBodySchema,
  proctorEventResultSchema,
  resumeBodySchema,
  resumeResultSchema,
  reviewBodySchema,
  reviewResultSchema,
  sessionIdSchema,
  submissionReceiptSchema,
  submissionSummarySchema,
  submitBodySchema,
  submitResultSchema,
  syncBodySchema,
  syncResultSchema,
} from './exam-runner.schemas.js';
import { ExamRunnerService } from './exam-runner.service.js';

/** Header carrying the browser's exam session (docs/exam-recovery-api.md). */
const SESSION_HEADER = 'x-exam-session-id';

export function sessionOf(request: Request): string | null {
  const raw = request.headers[SESSION_HEADER];
  if (raw === undefined) return null;
  const parsed = sessionIdSchema.safeParse(Array.isArray(raw) ? raw[0] : raw);
  if (!parsed.success) {
    throw AppError.validation([
      {
        field: 'headers.x-exam-session-id',
        issue: 'Use 8 to 64 letters, digits, hyphens or underscores.',
      },
    ]);
  }
  return parsed.data;
}

/**
 * Taking the exam: `/api/v1/student/exam-attempts/:attemptId/...` (docs/exam-runner-api.md).
 * HTTP only; the signed-in student is always the one acting and every rule is in the service.
 */
/** The runner service every controller and job of this module shares the construction of. */
export function examRunnerService(deps: AppDependencies): ExamRunnerService {
  return instrumentExamRunner(
    new ExamRunnerService({
      db: deps.db,
      audit: deps.audit,
      settings: deps.tenantSettings,
      timeZone: deps.config.publicSite.timeZone,
      cache: deps.cache,
      cacheTtl: cacheTtlPolicy(deps.config),
    }),
  );
}

function idempotencyKeyOf(request: Request): string | null {
  const raw = request.headers['idempotency-key'];
  if (raw === undefined) return null;
  const parsed = idempotencyKeySchema.safeParse(Array.isArray(raw) ? raw[0] : raw);
  if (!parsed.success) {
    throw AppError.validation([
      { field: 'headers.idempotency-key', issue: 'Use 8 to 100 letters, digits, and - _ : .' },
    ]);
  }
  return parsed.data;
}

export function examRunnerController(api: ApiRouter, deps: AppDependencies): void {
  const service = examRunnerService(deps);
  const tags = ['exam-runner'];
  const security = [{ sessionCookie: [] }];
  const canTake = requireAccess({ allPermissions: ['attempts:take'], anyRole: [ROLES.STUDENT] });
  const errors = { 409: errorResponseSchema, ...standardErrorResponses };

  api.get(
    '/:attemptId/questions',
    {
      preHandler: canTake,
      schema: {
        tags,
        security,
        summary: 'Load the exam: sections, questions (no answers keys) and the saved state',
        description:
          'Also the recovery call after a reload. An attempt that is no longer running answers 200 with its final status and no questions.',
        params: attemptParamsSchema,
        response: { 200: dataResponseSchema(attemptQuestionsSchema), ...errors },
      },
    },
    async (request, response) => {
      response.setHeader('Cache-Control', 'private, no-store');
      return ok(
        await service.questions(
          await authenticate(request),
          request.params.attemptId,
          sessionOf(request),
        ),
      );
    },
  );

  api.get(
    '/:attemptId/status',
    {
      preHandler: canTake,
      schema: {
        tags,
        security,
        summary: 'Server time, remaining time and status (timer synchronization)',
        params: attemptParamsSchema,
        response: { 200: dataResponseSchema(attemptStatusSchema), ...errors },
      },
    },
    async (request, response) => {
      response.setHeader('Cache-Control', 'private, no-store');
      return ok(
        await service.status(
          await authenticate(request),
          request.params.attemptId,
          sessionOf(request),
        ),
      );
    },
  );

  api.post(
    '/:attemptId/navigate',
    {
      preHandler: canTake,
      schema: {
        tags,
        security,
        summary: 'Open a question: records the visit and enforces the navigation mode',
        params: attemptParamsSchema,
        body: navigateBodySchema,
        response: { 200: dataResponseSchema(navigateResultSchema), ...errors },
      },
    },
    async (request, response) => {
      response.setHeader('Cache-Control', 'private, no-store');
      return ok(
        await service.navigate(
          await authenticate(request),
          request.params.attemptId,
          request.body.questionId,
          sessionOf(request),
        ),
      );
    },
  );

  api.put(
    '/:attemptId/answers/:questionId',
    {
      preHandler: canTake,
      schema: {
        tags,
        security,
        summary: 'Save, change or clear (answer: null) the answer of a question',
        params: attemptQuestionParamsSchema,
        body: answerBodySchema,
        response: { 200: dataResponseSchema(answerResultSchema), ...errors },
      },
    },
    async (request, response) => {
      response.setHeader('Cache-Control', 'private, no-store');
      return ok(
        await service.saveAnswer(
          await authenticate(request),
          request.params.attemptId,
          request.params.questionId,
          request.body,
          sessionOf(request),
        ),
      );
    },
  );

  api.patch(
    '/:attemptId/questions/:questionId/review',
    {
      preHandler: canTake,
      schema: {
        tags,
        security,
        summary: 'Mark or unmark a question for review (the answer is kept)',
        params: attemptQuestionParamsSchema,
        body: reviewBodySchema,
        response: { 200: dataResponseSchema(reviewResultSchema), ...errors },
      },
    },
    async (request, response) => {
      response.setHeader('Cache-Control', 'private, no-store');
      return ok(
        await service.setReview(
          await authenticate(request),
          request.params.attemptId,
          request.params.questionId,
          request.body.markedForReview,
          sessionOf(request),
        ),
      );
    },
  );

  api.post(
    '/:attemptId/answers/sync',
    {
      preHandler: canTake,
      schema: {
        tags,
        security,
        summary: 'Synchronize the answers queued while offline (each judged on its own)',
        description:
          'Idempotent: a repeat is DUPLICATE. A stale client version is reported in failed[], never applied.',
        params: attemptParamsSchema,
        body: syncBodySchema,
        response: { 200: dataResponseSchema(syncResultSchema), ...errors },
      },
    },
    async (request, response) => {
      response.setHeader('Cache-Control', 'private, no-store');
      return ok(
        await service.syncAnswers(
          await authenticate(request),
          request.params.attemptId,
          request.body,
          sessionOf(request),
        ),
      );
    },
  );

  api.post(
    '/:attemptId/resume',
    {
      preHandler: canTake,
      schema: {
        tags,
        security,
        summary: 'Open or take over the attempt from a browser session (counts resumes)',
        description:
          'The first session is not a resume; the same session again is a heartbeat; a different session is a resume, limited by the policy captured at start.',
        params: attemptParamsSchema,
        body: resumeBodySchema,
        response: { 200: dataResponseSchema(resumeResultSchema), ...errors },
      },
    },
    async (request, response) => {
      response.setHeader('Cache-Control', 'private, no-store');
      return ok(
        await service.resume(await authenticate(request), request.params.attemptId, request.body, {
          ip: request.ip ?? null,
          userAgent: request.headers['user-agent'] ?? null,
          fingerprint: deviceFingerprintOf(request.headers),
        }),
      );
    },
  );

  api.post(
    '/:attemptId/proctor-events',
    {
      preHandler: canTake,
      schema: {
        tags,
        security,
        summary: 'Record a browser activity event (ends the exam only under a FORCE_SUBMIT policy)',
        params: attemptParamsSchema,
        body: proctorEventBodySchema,
        response: {
          200: dataResponseSchema(proctorEventResultSchema),
          201: dataResponseSchema(proctorEventResultSchema),
          202: dataResponseSchema(proctorEventResultSchema),
          ...errors,
        },
      },
    },
    async (request, response) => {
      response.setHeader('Cache-Control', 'private, no-store');
      const outcome = await service.recordProctorEvent(
        await authenticate(request),
        request.params.attemptId,
        request.body,
        sessionOf(request),
      );
      // 200 when this very event ended the exam (the policy forces a submission) or was a retry
      // of a stored one, 201 when stored, 202 when dropped.
      response.status(
        outcome.attemptStatus || outcome.duplicate ? 200 : outcome.recorded ? 201 : 202,
      );
      return ok(outcome);
    },
  );

  api.post(
    '/:attemptId/proctor-events/batch',
    {
      preHandler: canTake,
      schema: {
        tags,
        security,
        summary:
          'Record up to 50 proctoring events at once (retries and offline replays are stored once)',
        params: attemptParamsSchema,
        body: proctorEventBatchBodySchema,
        response: { 200: dataResponseSchema(proctorEventBatchResultSchema), ...errors },
      },
    },
    async (request, response) => {
      response.setHeader('Cache-Control', 'private, no-store');
      return ok(
        await service.recordProctorEvents(
          await authenticate(request),
          request.params.attemptId,
          request.body,
          sessionOf(request),
        ),
      );
    },
  );

  api.get(
    '/:attemptId/submission-summary',
    {
      preHandler: canTake,
      schema: {
        tags,
        security,
        summary: 'The counts the submit confirmation shows, from the saved answers',
        description:
          'Never trusts client counts. canSubmit is false once the attempt is finished or expired (an expired attempt is finalized first).',
        params: attemptParamsSchema,
        response: { 200: dataResponseSchema(submissionSummarySchema), ...errors },
      },
    },
    async (request, response) => {
      response.setHeader('Cache-Control', 'private, no-store');
      return ok(
        await service.submissionSummary(
          await authenticate(request),
          request.params.attemptId,
          sessionOf(request),
        ),
      );
    },
  );

  api.get(
    '/:attemptId/submission-receipt',
    {
      preHandler: canTake,
      schema: {
        tags,
        security,
        summary: 'The receipt of the student\x27s own submitted attempt (no marks)',
        params: attemptParamsSchema,
        response: { 200: dataResponseSchema(submissionReceiptSchema), ...errors },
      },
    },
    async (request, response) => {
      response.setHeader('Cache-Control', 'private, no-store');
      return ok(await service.receipt(await authenticate(request), request.params.attemptId));
    },
  );

  api.post(
    '/:attemptId/submit',
    {
      preHandler: canTake,
      schema: {
        tags,
        security,
        summary: 'Submit the exam (exactly once, idempotent); evaluates it and issues the receipt',
        description:
          'Body idempotencyKey or the Idempotency-Key header: a retry returns the stored response (header Idempotent-Replay: true). After the deadline the submission is a TIMEOUT whatever was sent.',
        params: attemptParamsSchema,
        body: submitBodySchema,
        response: { 200: dataResponseSchema(submitResultSchema), ...errors },
      },
    },
    async (request, response) => {
      response.setHeader('Cache-Control', 'private, no-store');
      const { result, replayed } = await service.submit(
        await authenticate(request),
        request.params.attemptId,
        request.body,
        sessionOf(request),
        idempotencyKeyOf(request),
      );
      if (replayed) response.setHeader('Idempotent-Replay', 'true');
      return ok(result);
    },
  );
}

/**
 * Forced submission by an administrator/proctor: `/api/v1/proctor/exam-attempts`
 * (docs/exam-submission-api.md). There is no proctor role: the permission `attempts:force-submit`
 * belongs to the Organization and Portal Admin, scoped to their organization.
 */
export function examProctorController(api: ApiRouter, deps: AppDependencies): void {
  const service = examRunnerService(deps);
  const canForce = requireAccess({
    allPermissions: ['attempts:force-submit'],
    anyRole: [ROLES.ORGANIZATION_ADMIN, ROLES.PORTAL_ADMIN],
  });

  api.post(
    '/:attemptId/force-submit',
    {
      preHandler: canForce,
      schema: {
        tags: ['exam-runner'],
        security: [{ sessionCookie: [] }],
        summary: 'Force-submit a running attempt (proctoring action), exactly once',
        description:
          'For PROCTORING_VIOLATION_THRESHOLD the server recounts the violations and refuses (409 THRESHOLD_NOT_REACHED) below the attempt\x27s policy threshold. An attempt that is already finished answers 200 with the existing submission and alreadySubmitted: true.',
        params: attemptParamsSchema,
        body: forceSubmitBodySchema,
        response: {
          200: dataResponseSchema(forceSubmitResultSchema),
          409: errorResponseSchema,
          ...standardErrorResponses,
        },
      },
    },
    async (request, response) => {
      response.setHeader('Cache-Control', 'private, no-store');
      const { result, replayed } = await service.forceSubmit(
        await authenticate(request),
        request.params.attemptId,
        request.body,
      );
      if (replayed) response.setHeader('Idempotent-Replay', 'true');
      return ok(result);
    },
  );
}

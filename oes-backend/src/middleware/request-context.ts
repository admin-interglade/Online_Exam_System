import { randomUUID } from 'node:crypto';
import type { IncomingMessage } from 'node:http';

import type { RequestHandler } from 'express';

import type { AppDependencies } from '../app.js';
import { HEADERS } from '../common/constants/headers.js';
import { runWithRequestContext } from '../observability/request-context.js';

/** Accept a caller-supplied ID only if it is short and log-safe; otherwise mint a UUID. */
const SAFE_REQUEST_ID = /^[A-Za-z0-9._:-]{8,128}$/;

export function generateRequestId(req: IncomingMessage): string {
  const incoming = req.headers[HEADERS.REQUEST_ID];
  return typeof incoming === 'string' && SAFE_REQUEST_ID.test(incoming) ? incoming : randomUUID();
}

/**
 * First middleware: assigns the correlation ID, echoes it on the response, attaches the
 * request logger and dependencies, and logs one summary line when the response finishes.
 */
export function requestIdentity(deps: AppDependencies): RequestHandler {
  return (request, response, next) => {
    const startedAt = process.hrtime.bigint();
    request.id = generateRequestId(request);
    request.log = deps.logger.child({ correlationId: request.id });
    request.deps = deps;
    request.principal = null;
    response.setHeader(HEADERS.REQUEST_ID, request.id);

    response.once('close', () => {
      const responseTime = Number(process.hrtime.bigint() - startedAt) / 1e6;
      const req = {
        method: request.method,
        url: request.originalUrl,
        ip: request.ip,
        headers: request.headers,
      };
      if (response.writableFinished) {
        request.log.info({ req, res: response, responseTime }, 'request completed');
      } else {
        request.log.warn({ req, responseTime }, 'request aborted by client');
      }
    });
    next();
  };
}

/**
 * Opens the async context for the rest of the pipeline, so guards, handlers, services, audit
 * and integration clients all see the correlation ID and principal. It runs after body
 * parsing because stream callbacks do not reliably carry async context.
 */
export const requestContext: RequestHandler = (request, _response, next) => {
  runWithRequestContext(
    {
      correlationId: request.id,
      ip: request.ip ?? request.socket.remoteAddress ?? 'unknown',
      userAgent: request.headers['user-agent'],
      principal: request.principal,
    },
    next,
  );
};

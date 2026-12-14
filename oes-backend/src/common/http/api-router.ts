import express, { type Request, type RequestHandler, type Response, type Router } from 'express';
import type { ParamsDictionary } from 'express-serve-static-core';
import type { ParsedQs } from 'qs';
import type { z, ZodType } from 'zod';

import { setLogFields } from '../../observability/request-context.js';
import { AppError, type ErrorDetail } from '../errors/app-error.js';
import { zodIssuesToDetails } from '../validation/schemas.js';

/**
 * Schema-first routing on top of Express. Every route declares zod schemas for params, query
 * and body; the router rejects anything that doesn't match before guards or the handler run,
 * validates (and strips) the response against the declared response schema, and records the
 * route so the OpenAPI document is generated from the same schemas.
 *
 *   api.get('/:id', { preHandler: requireAuth, schema: { params, response: { 200: dto } } },
 *     async (request) => ok(await service.get(request.params.id)));
 *
 * Handlers return the response body. To use another status, call `response.status(201)` first.
 */

export type HttpMethod = 'get' | 'post' | 'put' | 'patch' | 'delete';

type Out<T, Fallback> = T extends ZodType ? z.output<T> : Fallback;

export interface RouteSchema<P, Q, B> {
  readonly params?: P;
  readonly query?: Q;
  readonly body?: B;
  /** Response schemas by status code. A response with a declared status is validated and stripped. */
  readonly response?: Readonly<Record<number, ZodType>>;
  readonly tags?: readonly string[];
  readonly summary?: string;
  readonly description?: string;
  readonly security?: readonly Readonly<Record<string, readonly string[]>>[];
  /** Leave the route out of the OpenAPI document. */
  readonly hide?: boolean;
}

export interface RouteOptions<P, Q, B> {
  /** Guards and other middleware. They run after validation, before the handler. */
  readonly preHandler?: RequestHandler | readonly RequestHandler[];
  readonly schema?: RouteSchema<P, Q, B>;
}

/** The Express request with `params`, `query` and `body` replaced by their validated values. */
export type TypedRequest<P = undefined, Q = undefined, B = undefined> = Request<
  Out<P, ParamsDictionary>,
  unknown,
  Out<B, unknown>,
  Out<Q, ParsedQs>
>;

export type RouteHandler<P, Q, B> = (request: TypedRequest<P, Q, B>, response: Response) => unknown;

/** What the OpenAPI generator needs to know about a route. */
export interface RouteRecord {
  readonly method: HttpMethod;
  /** OpenAPI-style path, e.g. `/api/v1/schools/{id}`. */
  readonly path: string;
  readonly schema: RouteSchema<unknown, unknown, unknown>;
}

/** A response did not match its declared schema. Becomes a generic 500; details go to logs. */
export class ResponseValidationError extends Error {
  constructor(
    readonly responseStatus: number,
    readonly issues: readonly ErrorDetail[],
  ) {
    super(`Response for status ${responseStatus} does not match its schema`);
    this.name = 'ResponseValidationError';
  }
}

function joinPath(base: string, path: string): string {
  const joined = `${base}/${path}`.replace(/\/{2,}/g, '/');
  return joined.length > 1 ? joined.replace(/\/$/, '') : joined;
}

function toOpenApiPath(path: string): string {
  return path.replace(/:([A-Za-z0-9_]+)/g, '{$1}');
}

/** Business ids in the path become part of every log line of the request. */
function setLogFieldsFromParams(params: Record<string, string | string[] | undefined>): void {
  const attemptId = params.attemptId;
  const examId = params.examId;
  const questionId = params.questionId;
  setLogFields({
    ...(typeof attemptId === 'string' ? { attemptId } : {}),
    ...(typeof examId === 'string' ? { examId } : {}),
    ...(typeof questionId === 'string' ? { questionId } : {}),
  });
}

function validateRequest(request: Request, schema: RouteSchema<unknown, unknown, unknown>): void {
  if (schema.body !== undefined && request.is('application/json') === false) {
    throw new AppError('UNSUPPORTED_MEDIA_TYPE');
  }

  const details: ErrorDetail[] = [];
  const parse = (part: 'params' | 'query' | 'body', target: unknown, value: unknown) => {
    if (target === undefined) return undefined;
    const result = (target as ZodType).safeParse(value);
    if (result.success) return { value: result.data };
    details.push(...zodIssuesToDetails(result.error, part));
    return undefined;
  };

  const params = parse('params', schema.params, request.params);
  const query = parse('query', schema.query, request.query);
  const body = parse('body', schema.body, request.body);
  if (details.length > 0) throw AppError.validation(details);

  if (params) request.params = params.value as ParamsDictionary;
  // Express 5 exposes `query` as a getter; an own property shadows it with the parsed value.
  if (query) {
    Object.defineProperty(request, 'query', {
      value: query.value,
      writable: true,
      enumerable: true,
      configurable: true,
    });
  }
  if (body) request.body = body.value;
}

function serialize(
  response: Response,
  schema: RouteSchema<unknown, unknown, unknown>,
  data: unknown,
) {
  const responseSchema = schema.response?.[response.statusCode];
  if (!responseSchema) return data;
  const result = responseSchema.safeParse(data);
  if (!result.success) {
    throw new ResponseValidationError(response.statusCode, zodIssuesToDetails(result.error));
  }
  return result.data;
}

export class ApiRouter {
  readonly router: Router = express.Router();

  constructor(
    private readonly registry: RouteRecord[],
    private readonly basePath = '',
  ) {}

  /** Mounts a child router under `prefix`, e.g. a feature module under `/api/v1/schools`. */
  mount(prefix: `/${string}`, register: (api: ApiRouter) => void): ApiRouter {
    const child = new ApiRouter(this.registry, joinPath(this.basePath, prefix));
    register(child);
    this.router.use(prefix, child.router);
    return child;
  }

  get<P = undefined, Q = undefined, B = undefined>(
    path: string,
    optionsOrHandler: RouteOptions<P, Q, B> | RouteHandler<P, Q, B>,
    handler?: RouteHandler<P, Q, B>,
  ): void {
    this.route('get', path, optionsOrHandler, handler);
  }

  post<P = undefined, Q = undefined, B = undefined>(
    path: string,
    optionsOrHandler: RouteOptions<P, Q, B> | RouteHandler<P, Q, B>,
    handler?: RouteHandler<P, Q, B>,
  ): void {
    this.route('post', path, optionsOrHandler, handler);
  }

  put<P = undefined, Q = undefined, B = undefined>(
    path: string,
    optionsOrHandler: RouteOptions<P, Q, B> | RouteHandler<P, Q, B>,
    handler?: RouteHandler<P, Q, B>,
  ): void {
    this.route('put', path, optionsOrHandler, handler);
  }

  patch<P = undefined, Q = undefined, B = undefined>(
    path: string,
    optionsOrHandler: RouteOptions<P, Q, B> | RouteHandler<P, Q, B>,
    handler?: RouteHandler<P, Q, B>,
  ): void {
    this.route('patch', path, optionsOrHandler, handler);
  }

  delete<P = undefined, Q = undefined, B = undefined>(
    path: string,
    optionsOrHandler: RouteOptions<P, Q, B> | RouteHandler<P, Q, B>,
    handler?: RouteHandler<P, Q, B>,
  ): void {
    this.route('delete', path, optionsOrHandler, handler);
  }

  private route<P, Q, B>(
    method: HttpMethod,
    path: string,
    optionsOrHandler: RouteOptions<P, Q, B> | RouteHandler<P, Q, B>,
    maybeHandler?: RouteHandler<P, Q, B>,
  ): void {
    const options = typeof optionsOrHandler === 'function' ? {} : optionsOrHandler;
    const handler = typeof optionsOrHandler === 'function' ? optionsOrHandler : maybeHandler;
    if (!handler) throw new Error(`Route ${method.toUpperCase()} ${path} has no handler`);

    const schema = (options.schema ?? {}) as RouteSchema<unknown, unknown, unknown>;
    const preHandlers: readonly RequestHandler[] =
      options.preHandler === undefined
        ? []
        : Array.isArray(options.preHandler)
          ? (options.preHandler as readonly RequestHandler[])
          : [options.preHandler as RequestHandler];

    this.registry.push({
      method,
      path: toOpenApiPath(joinPath(this.basePath, path)),
      schema,
    });

    // The Express-style template (`/api/v1/x/:id`): logs carry it instead of the raw URL.
    const template = joinPath(this.basePath, path);
    const validate: RequestHandler = (request, _response, next) => {
      request.routeTemplate = template;
      validateRequest(request, schema);
      setLogFieldsFromParams(request.params);
      next();
    };

    const execute: RequestHandler = async (request, response) => {
      const data = await handler(request as unknown as TypedRequest<P, Q, B>, response);
      if (response.headersSent) return;
      if (data === undefined) {
        response.end();
        return;
      }
      response.json(serialize(response, schema, data));
    };

    this.router[method](path, validate, ...preHandlers, execute);
  }
}

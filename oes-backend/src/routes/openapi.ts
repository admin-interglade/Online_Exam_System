import express, { type Express } from 'express';
import swaggerUi from 'swagger-ui-express';
import { z, type ZodType } from 'zod';

import type { RouteRecord } from '../common/http/api-router.js';
import { REGISTRATION_FLOW_COOKIE } from '../common/security/cookies.js';
import type { AppConfig } from '../config/index.js';
import { DOCS_PREFIX } from '../middleware/security.js';

/**
 * OpenAPI 3.1 is generated from the zod route schemas, so the documentation cannot drift
 * from validation. The interactive UI and `/docs/json` are disabled in production by default
 * (OPENAPI_ENABLED). The spec can still be exported in CI with `npm run openapi:export`.
 */

type JsonSchema = Record<string, unknown>;
export type OpenApiDocument = Record<string, unknown>;

class SchemaConverter {
  readonly components: Record<string, JsonSchema> = {};

  /** Converts to JSON Schema 2020-12 and lifts named schemas (`.meta({ id })`) into components. */
  convert(schema: ZodType, io: 'input' | 'output'): JsonSchema {
    const json = z.toJSONSchema(schema, { io, unrepresentable: 'any' }) as JsonSchema;
    const {
      $schema: _ignored,
      $defs,
      ...rest
    } = json as JsonSchema & {
      $defs?: Record<string, JsonSchema>;
    };
    for (const [id, definition] of Object.entries($defs ?? {})) {
      this.components[id] = this.rewriteRefs(definition) as JsonSchema;
    }
    return this.rewriteRefs(rest) as JsonSchema;
  }

  private rewriteRefs(value: unknown): unknown {
    if (Array.isArray(value)) return value.map((item) => this.rewriteRefs(item));
    if (value === null || typeof value !== 'object') return value;
    const result: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value)) {
      result[key] =
        key === '$ref' && typeof entry === 'string'
          ? entry.replace('#/$defs/', '#/components/schemas/')
          : this.rewriteRefs(entry);
    }
    return result;
  }

  /** Turns an object schema for params/query into OpenAPI parameter objects. */
  parameters(schema: ZodType, location: 'path' | 'query'): JsonSchema[] {
    const json = this.convert(schema, 'input') as {
      properties?: Record<string, JsonSchema>;
      required?: string[];
    };
    return Object.entries(json.properties ?? {}).map(([name, property]) => ({
      name,
      in: location,
      required: location === 'path' || (json.required ?? []).includes(name),
      schema: property,
      ...(typeof property.description === 'string' ? { description: property.description } : {}),
    }));
  }
}

export function buildOpenApiDocument(
  routes: readonly RouteRecord[],
  config: AppConfig,
): OpenApiDocument {
  const converter = new SchemaConverter();
  const paths: Record<string, Record<string, unknown>> = {};

  for (const { method, path, schema } of routes) {
    if (schema.hide) continue;
    const parameters = [
      ...(schema.params ? converter.parameters(schema.params as ZodType, 'path') : []),
      ...(schema.query ? converter.parameters(schema.query as ZodType, 'query') : []),
    ];
    const responses: Record<string, unknown> = {};
    for (const [status, responseSchema] of Object.entries(schema.response ?? {})) {
      responses[status] = {
        description: `${status} response`,
        content: { 'application/json': { schema: converter.convert(responseSchema, 'output') } },
      };
    }
    paths[path] ??= {};
    paths[path][method] = {
      ...(schema.tags ? { tags: schema.tags } : {}),
      ...(schema.summary ? { summary: schema.summary } : {}),
      ...(schema.description ? { description: schema.description } : {}),
      ...(schema.security ? { security: schema.security } : {}),
      ...(parameters.length > 0 ? { parameters } : {}),
      ...(schema.body
        ? {
            requestBody: {
              required: true,
              content: {
                'application/json': { schema: converter.convert(schema.body as ZodType, 'input') },
              },
            },
          }
        : {}),
      responses: Object.keys(responses).length > 0 ? responses : { 200: { description: 'OK' } },
    };
  }

  return {
    openapi: '3.1.0',
    info: {
      title: 'Online Examination System API',
      version: config.app.version,
      description:
        'Versioned REST API. See docs/api-conventions.md for envelopes, errors and pagination.',
    },
    tags: [{ name: 'health', description: 'Operational probes' }],
    paths,
    components: {
      schemas: converter.components,
      securitySchemes: {
        sessionCookie: { type: 'apiKey', in: 'cookie', name: config.security.session.cookieName },
        refreshCookie: {
          type: 'apiKey',
          in: 'cookie',
          name: config.security.session.refreshCookieName,
          description: 'Refresh token (ADR 0007); sent only to the auth routes.',
        },
        registrationFlowCookie: { type: 'apiKey', in: 'cookie', name: REGISTRATION_FLOW_COOKIE },
      },
    },
  };
}

/** Serves `/docs/json` and the Swagger UI when OPENAPI_ENABLED. */
export function registerOpenApi(
  app: Express,
  config: AppConfig,
  document: () => OpenApiDocument,
): void {
  if (!config.docs.openApiEnabled) return;
  const docs = express.Router();
  docs.get('/json', (_request, response) => {
    response.json(document());
  });
  docs.use('/', swaggerUi.serve);
  docs.get('/', swaggerUi.setup(undefined, { swaggerOptions: { url: `${DOCS_PREFIX}/json` } }));
  app.use(DOCS_PREFIX, docs);
}

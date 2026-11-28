import swagger from '@fastify/swagger';
import swaggerUi from '@fastify/swagger-ui';
import type { FastifyInstance } from 'fastify';
import { jsonSchemaTransform, jsonSchemaTransformObject } from 'fastify-type-provider-zod';

import type { AppConfig } from '../config/index.js';
import { DOCS_PREFIX } from '../middleware/security.js';

/**
 * OpenAPI 3.1 is generated from the zod route schemas, so the documentation cannot drift
 * from validation. The interactive UI and `/docs/json` are disabled in production by default
 * (OPENAPI_ENABLED). The spec can still be exported in CI with `npm run openapi:export`.
 */
export async function registerOpenApi(app: FastifyInstance, config: AppConfig): Promise<void> {
  await app.register(swagger, {
    openapi: {
      openapi: '3.1.0',
      info: {
        title: 'Online Examination System API',
        version: config.app.version,
        description:
          'Versioned REST API. See docs/api-conventions.md for envelopes, errors and pagination.',
      },
      tags: [{ name: 'health', description: 'Operational probes' }],
      components: {
        securitySchemes: {
          sessionCookie: { type: 'apiKey', in: 'cookie', name: config.security.session.cookieName },
        },
      },
    },
    transform: jsonSchemaTransform,
    transformObject: jsonSchemaTransformObject,
  });

  if (config.docs.openApiEnabled) {
    await app.register(swaggerUi, { routePrefix: DOCS_PREFIX, staticCSP: true });
  }
}

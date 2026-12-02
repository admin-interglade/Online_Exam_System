/**
 * Writes the OpenAPI document to dist/openapi.json without a database or network.
 * Used in CI to publish/diff the API contract even though /docs is off in production.
 */
import { mkdir, writeFile } from 'node:fs/promises';

import { buildTestApp } from '../tests/helpers/test-app.js';

const { app } = await buildTestApp({ env: { OPENAPI_ENABLED: 'true' } });
const spec = app.openApiDocument();
await mkdir('dist', { recursive: true });
await writeFile('dist/openapi.json', `${JSON.stringify(spec, null, 2)}\n`);
await app.close();
process.stdout.write('Wrote dist/openapi.json\n');

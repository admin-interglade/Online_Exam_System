import { parseArgs } from 'node:util';

import { loadConfig } from '../../../config/index.js';
import { createDatabase } from '../../../database/client.js';
import { createLogger } from '../../../observability/logger.js';
import { OrganizationsRepository } from '../organizations.repository.js';

/**
 * Creates the organization at the top of the hierarchy (OES-1). There is no Organization Admin
 * screen yet, so a new environment is bootstrapped with:
 *
 *   npm run org:create -- --code OES --name "Central Examination Board" [--id <uuid>]
 *
 * Then set AUTH_REGISTRATION_ORGANIZATION_ID to the printed id and create admin accounts with
 * `npm run auth:create-user`.
 */
const USAGE = 'Usage: npm run org:create -- --code <CODE> --name <organization name> [--id <uuid>]';
const CODE_PATTERN = /^[A-Z0-9][A-Z0-9_-]{1,49}$/;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function fail(message: string): never {
  process.stderr.write(`${message}\n${USAGE}\n`);
  process.exit(1);
}

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      code: { type: 'string' },
      name: { type: 'string' },
      id: { type: 'string' },
    },
  });

  const code = values.code?.trim().toUpperCase();
  if (!code || !CODE_PATTERN.test(code)) {
    fail('--code: 2–50 characters, A–Z, 0–9, "_" or "-", starting with a letter or digit.');
  }
  const name = values.name?.trim();
  if (!name || name.length > 200) fail('--name is required (at most 200 characters).');
  if (values.id !== undefined && !UUID_PATTERN.test(values.id)) fail('--id must be a UUID.');

  const config = loadConfig();
  const database = createDatabase(config, createLogger(config));
  try {
    const row = await new OrganizationsRepository(database.db).create({
      ...(values.id ? { id: values.id.toLowerCase() } : {}),
      code,
      name,
    });
    process.stdout.write(`Created organization ${row.code} (${row.id}).\n`);
  } finally {
    await database.close();
  }
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  process.stderr.write(
    /uq_organizations_code|organizations_pkey/.test(message)
      ? 'An organization with that code or id already exists.\n'
      : `${message}\n`,
  );
  process.exitCode = 1;
});

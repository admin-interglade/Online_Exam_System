import { createInterface } from 'node:readline/promises';
import { parseArgs } from 'node:util';

import { isRole, ROLES } from '../../../common/constants/roles.js';
import { PASSWORD_POLICY, ScryptPasswordHasher } from '../../../common/security/password.js';
import { loadConfig } from '../../../config/index.js';
import { createDatabase } from '../../../database/client.js';
import { withTransaction } from '../../../database/transaction.js';
import { createLogger } from '../../../observability/logger.js';
import { OrganizationsService } from '../../organizations/index.js';
import { USERNAME_PATTERN } from '../login-identifier.js';
import { isValidMobile, normalizeMobile } from '../registration.rules.js';

/**
 * Provisions an ADMIN account (OES-35): there is no admin-management screen yet.
 *
 *   npm run auth:create-user -- --role SCHOOL_ADMIN --email head@school.example \
 *     --mobile "+91 98765 43210" --username head.demo --name "Head Teacher" --school "Demo Public School"
 *
 * The password is read from the terminal (or the first line of stdin), never from arguments,
 * so it does not end up in shell history or process lists. Students register themselves.
 * Accounts are created ACTIVE; `--organization` defaults to AUTH_REGISTRATION_ORGANIZATION_ID.
 */
const USAGE =
  'Usage: npm run auth:create-user -- --role <SCHOOL_ADMIN|PORTAL_ADMIN|ORGANIZATION_ADMIN> ' +
  '--email <email> --mobile <mobile> --name <display name> [--username <name>] ' +
  '[--school <school name or id>] [--organization <uuid>]';

/** A byte-order mark that Windows shells may put in front of piped text. */
const BYTE_ORDER_MARK = String.fromCharCode(0xfeff);
/** A carriage return left by CRLF line endings when piping on Windows. */
const TRAILING_CR = /\r$/;

function fail(message: string): never {
  process.stderr.write(`${message}\n${USAGE}\n`);
  process.exit(1);
}

async function readPassword(): Promise<string> {
  const prompt = createInterface({ input: process.stdin, output: process.stderr });
  try {
    const answer = await prompt.question(
      `Password (at least ${String(PASSWORD_POLICY.minLength)} characters): `,
    );
    // Only shell artifacts are removed: spaces are valid password characters.
    const withoutBom = answer.startsWith(BYTE_ORDER_MARK) ? answer.slice(1) : answer;
    return withoutBom.replace(TRAILING_CR, '');
  } finally {
    prompt.close();
  }
}

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      role: { type: 'string' },
      email: { type: 'string' },
      mobile: { type: 'string' },
      username: { type: 'string' },
      name: { type: 'string' },
      school: { type: 'string' },
      organization: { type: 'string' },
    },
  });

  const role = values.role?.toUpperCase();
  if (!isRole(role) || role === ROLES.STUDENT) fail('--role must be an admin role.');
  const email = values.email?.trim().toLowerCase();
  if (!email?.includes('@')) fail('--email is required.');
  if (!values.mobile || !isValidMobile(values.mobile)) fail('--mobile must have 7–15 digits.');
  const mobile = normalizeMobile(values.mobile);
  const name = values.name?.trim();
  if (!name) fail('--name is required.');
  const username = values.username?.trim().toLowerCase() ?? null;
  if (username !== null && !USERNAME_PATTERN.test(username)) {
    fail('--username: 3–50 characters, starting with a letter (a–z, 0–9, ".", "_", "-").');
  }

  const config = loadConfig();
  const organizationId = values.organization ?? config.auth.registration.organizationId;
  if (!organizationId) fail('--organization (or AUTH_REGISTRATION_ORGANIZATION_ID) is required.');
  if (role === ROLES.SCHOOL_ADMIN && !values.school) fail('--school is required for SCHOOL_ADMIN.');

  const password = await readPassword();
  if (password.length < PASSWORD_POLICY.minLength || password.length > PASSWORD_POLICY.maxLength) {
    fail(
      `The password must be ${String(PASSWORD_POLICY.minLength)}–${String(PASSWORD_POLICY.maxLength)} characters.`,
    );
  }

  const logger = createLogger(config);
  const database = createDatabase(config, logger);
  try {
    if (!(await new OrganizationsService(database.db).isActive(organizationId))) {
      fail(`No active organization ${organizationId}. Create one with npm run org:create.`);
    }
    let schoolId: string | null = null;
    if (role === ROLES.SCHOOL_ADMIN && values.school) {
      const lookup = values.school;
      const school = await database.db
        .selectFrom('schools')
        .select('id')
        .where('organization_id', '=', organizationId)
        .where((eb) =>
          /^[0-9a-f-]{36}$/i.test(lookup)
            ? eb('id', '=', lookup)
            : eb(eb.fn('lower', ['name']), '=', lookup.toLowerCase()),
        )
        .executeTakeFirst();
      if (!school) fail(`No school "${lookup}" in organization ${organizationId}.`);
      schoolId = school.id;
    }

    const passwordHash = await new ScryptPasswordHasher().hash(password);
    const id = await withTransaction(database.db, async (trx) => {
      const user = await trx
        .insertInto('users')
        .values({
          organization_id: organizationId,
          school_id: schoolId,
          username,
          display_name: name,
          email,
          mobile,
          password_hash: passwordHash,
          status: 'ACTIVE',
        })
        .returning('id')
        .executeTakeFirstOrThrow();
      await trx.insertInto('user_roles').values({ user_id: user.id, role_code: role }).execute();
      return user.id;
    });
    process.stdout.write(`Created ${role} account ${id}.\n`);
  } finally {
    await database.close();
  }
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  process.stderr.write(
    /uq_users_(email|mobile)|uq_users_username/.test(message)
      ? 'An account with that email, mobile number or username already exists.\n'
      : `${message}\n`,
  );
  process.exitCode = 1;
});

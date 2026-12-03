import { ROLES } from '../src/common/constants/roles.js';
import { PERMISSION_MATRIX } from '../src/modules/auth/permission-matrix.js';

/**
 * Prints the role → permission matrix as a Markdown table for docs/rbac.md:
 *   npm run rbac:matrix
 */
const roles = [ROLES.ORGANIZATION_ADMIN, ROLES.PORTAL_ADMIN, ROLES.SCHOOL_ADMIN, ROLES.STUDENT];
const header = [
  'Permission',
  'What it allows',
  'Org Admin',
  'Portal Admin',
  'School Admin',
  'Student',
  'Visitor',
];
const lines = [
  `| ${header.join(' | ')} |`,
  `| ${header.map(() => '---').join(' | ')} |`,
  ...PERMISSION_MATRIX.map(
    (entry) =>
      `| \`${entry.code}\` | ${entry.description} | ${roles
        .map((role) => (entry.roles.includes(role) ? '✓' : ''))
        .join(' | ')} |  |`,
  ),
];
process.stdout.write(`${lines.join('\n')}\n`);

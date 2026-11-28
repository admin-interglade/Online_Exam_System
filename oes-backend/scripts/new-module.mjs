#!/usr/bin/env node
/**
 * Scaffolds a feature module from templates/module.
 *
 *   npm run module:new -- exam-sessions
 *
 * Creates src/modules/<name>/ (controller, service, repository, schemas, tables, permissions,
 * index) and a migration for its table. Then register the module in src/modules/index.ts.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const name = process.argv[2];

if (!name || !/^[a-z][a-z0-9]*(-[a-z0-9]+)*$/.test(name)) {
  process.stderr.write('Usage: npm run module:new -- <kebab-case-name>  (e.g. exam-sessions)\n');
  process.exit(1);
}

const camel = name.replace(/-([a-z0-9])/g, (_, c) => c.toUpperCase());
const tokens = [
  ['__nameCamel__', camel],
  ['__Name__', camel.charAt(0).toUpperCase() + camel.slice(1)],
  ['__table__', name.replaceAll('-', '_')],
  ['__name__', name],
];
const render = (text) => tokens.reduce((out, [token, value]) => out.replaceAll(token, value), text);

const templateDir = path.join(root, 'templates/module');
const moduleDir = path.join(root, 'src/modules', name);
if (existsSync(moduleDir)) {
  process.stderr.write(`src/modules/${name} already exists\n`);
  process.exit(1);
}
mkdirSync(moduleDir, { recursive: true });

const created = [];
for (const file of readdirSync(templateDir)) {
  const source = readFileSync(path.join(templateDir, file), 'utf8');
  let target;
  if (file === 'migration.ts') {
    const now = new Date();
    const pad = (n) => String(n).padStart(2, '0');
    const stamp = `${now.getUTCFullYear()}${pad(now.getUTCMonth() + 1)}${pad(now.getUTCDate())}${pad(now.getUTCHours())}${pad(now.getUTCMinutes())}`;
    target = path.join(
      root,
      'src/database/migrations',
      `${stamp}_create_${name.replaceAll('-', '_')}.ts`,
    );
  } else {
    target = path.join(moduleDir, render(file));
  }
  writeFileSync(target, render(source), { flag: 'wx' });
  created.push(path.relative(root, target));
}

// Import order depends on the generated names, so normalise the new files.
const files = created.map((file) => path.join(root, file));
execFileSync('npx', ['eslint', '--fix', ...files], { cwd: root, stdio: 'inherit' });
execFileSync('npx', ['prettier', '--write', '--log-level', 'warn', ...files], {
  cwd: root,
  stdio: 'inherit',
});

process.stdout.write(`Created:\n  ${created.join('\n  ')}\n\nNext steps:
  1. Adjust the table, schemas and permissions to the real domain.
  2. Register it in src/modules/index.ts:
       import { ${camel}Module } from './${name}/index.js';
       export const appModules = [${camel}Module];
  3. npm run db:migrate && npm run verify
`);

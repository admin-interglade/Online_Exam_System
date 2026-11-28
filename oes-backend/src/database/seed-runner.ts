import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import type { Kysely } from 'kysely';
import type { Logger } from 'pino';

import type { AppEnvironment } from '../config/index.js';

import type { Database } from './schema.js';

export type SeedEnvironment = AppEnvironment;

interface SeedModule {
  environments?: readonly SeedEnvironment[];
  run?: (db: Kysely<Database>) => Promise<void>;
}

export const SEEDS_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), 'seeds');

/** Runs every seed allowed in `env`, in file-name order. Returns the names that ran. */
export async function runSeeds(
  db: Kysely<Database>,
  env: AppEnvironment,
  logger: Logger,
  directory = SEEDS_DIR,
): Promise<string[]> {
  const files = (await fs.readdir(directory))
    .filter((file) => /\.(ts|js|mts|mjs)$/.test(file) && !file.endsWith('.d.ts'))
    .sort();

  const ran: string[] = [];
  for (const file of files) {
    const seed = (await import(pathToFileURL(path.join(directory, file)).href)) as SeedModule;
    if (typeof seed.run !== 'function' || !seed.environments) {
      throw new Error(`Seed ${file} must export "environments" and "run"`);
    }
    if (!seed.environments.includes(env)) {
      logger.info({ seed: file, env }, 'seed skipped for this environment');
      continue;
    }
    await seed.run(db);
    ran.push(file);
    logger.info({ seed: file }, 'seed applied');
  }
  return ran;
}

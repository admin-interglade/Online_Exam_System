import { loadConfig } from '../../config/index.js';
import { createLogger } from '../../observability/logger.js';
import { createDatabase } from '../client.js';
import { runSeeds } from '../seed-runner.js';

async function main(): Promise<void> {
  const config = loadConfig();
  const logger = createLogger(config);
  const database = createDatabase(config, logger);
  try {
    const ran = await runSeeds(database.db, config.env, logger);
    logger.info({ count: ran.length }, 'seeding finished');
  } finally {
    await database.close();
  }
}

main().catch((error: unknown) => {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
});

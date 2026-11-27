// Windows: a lower-case drive letter in the working directory ("e:\…") makes Vitest load
// two copies of itself and every suite fails with "failed to find the current suite".
// Normalise the drive letter, then hand off to the regular Vitest CLI.
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const cwd = process.cwd();
const normalized = cwd.replace(/^[a-z]:/, (drive) => drive.toUpperCase());
if (normalized !== cwd) process.chdir(normalized);

await import(pathToFileURL(join(normalized, 'node_modules', 'vitest', 'vitest.mjs')).href);

import { readFileSync } from 'node:fs';
import { parseEnv } from 'node:util';

import { describe, expect, it } from 'vitest';

import { loadConfig } from '../../src/config/index.js';

/**
 * The per-environment files in deploy/environments must be valid configuration once the
 * secrets from AWS Secrets Manager are added, so a bad value fails CI rather than a deploy.
 */
const SECRETS = {
  DATABASE_URL: 'postgres://oes:secret@db.internal:5432/oes',
  COOKIE_SECRET: 'Zq8v1n4Lk2Rt7Yw9Pm3Xc6Bd0Hs5Jf8Ga2Ue4Wi7Oo',
  CAPTCHA_SECRET_KEY: 'captcha-secret-from-secrets-manager',
  REDIS_URL: 'rediss://default:redis-auth-token-from-secrets@cache.internal:6379',
};

describe.each(['development', 'staging', 'production'])('deploy/environments/%s.env', (name) => {
  const file = readFileSync(
    new URL(`../../deploy/environments/${name}.env`, import.meta.url),
    'utf8',
  );
  const values = parseEnv(file);

  it('declares its own APP_ENV and holds no secrets', () => {
    expect(values.APP_ENV).toBe(name);
    for (const secret of Object.keys(SECRETS)) expect(values).not.toHaveProperty(secret);
  });

  it('passes the configuration schema with the secrets added', () => {
    const config = loadConfig({ ...values, ...SECRETS }, '0.0.0-test');
    expect(config.env).toBe(name);
    expect(config.audit.sink).toBe('database');
    expect(config.database.ssl.mode).toBe('verify-full');
  });
});

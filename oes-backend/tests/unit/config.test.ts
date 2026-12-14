import { describe, expect, it } from 'vitest';

import { ConfigValidationError, loadConfig } from '../../src/config/index.js';
import { TEST_ENV } from '../helpers/test-app.js';

const PRODUCTION_ENV = {
  ...TEST_ENV,
  APP_ENV: 'production',
  DATABASE_SSL_MODE: 'verify-full',
  CORS_ALLOWED_ORIGINS: 'https://exams.example-school.in',
  COOKIE_SECRET: 'Zq8v1n4Lk2Rt7Yw9Pm3Xc6Bd0Hs5Jf8Ga2Ue4Wi7Oo',
  TRUST_PROXY: '10.0.0.0/8',
  CAPTCHA_PROVIDER: 'turnstile',
  CAPTCHA_SECRET_KEY: 'test-captcha-secret',
  AUTH_PASSWORD_RESET_URL: 'https://exams.example-school.in/reset-password',
  AUTH_INVITATION_URL: 'https://exams.example-school.in/accept-invitation',
  CERTIFICATES_PUBLIC_API_URL: 'https://exams.example-school.in/api/v1',
  CERTIFICATES_VERIFY_URL: 'https://exams.example-school.in/verify',
};

function issuesOf(env: Record<string, string>): string[] {
  try {
    loadConfig(env);
  } catch (error) {
    if (error instanceof ConfigValidationError) return [...error.issues];
    throw error;
  }
  return [];
}

describe('loadConfig', () => {
  it('applies safe defaults to a minimal environment', () => {
    const config = loadConfig(TEST_ENV);
    expect(config.server.port).toBe(8080);
    expect(config.server.apiPrefix).toBe('/api');
    expect(config.server.requireHttps).toBe(false);
    expect(config.server.trustProxy).toBe(false);
    expect(config.database.pool.max).toBe(10);
    expect(config.docs.openApiEnabled).toBe(true);
    expect(config.integrations.mode).toBe('mock');
  });

  it('treats empty values as unset', () => {
    expect(loadConfig({ ...TEST_ENV, PORT: '' }).server.port).toBe(8080);
  });

  it('reports variable names but never secret values', () => {
    const secret = 'too-short-secret';
    const issues = issuesOf({ APP_ENV: 'test', COOKIE_SECRET: secret });
    expect(issues.some((issue) => issue.startsWith('DATABASE_URL'))).toBe(true);
    expect(issues.some((issue) => issue.startsWith('COOKIE_SECRET'))).toBe(true);
    expect(issues.join('\n')).not.toContain(secret);
  });

  it('rejects ssl parameters inside DATABASE_URL', () => {
    const issues = issuesOf({ ...TEST_ENV, DATABASE_URL: 'postgres://u:p@db/oes?sslmode=disable' });
    expect(issues.some((issue) => issue.startsWith('DATABASE_URL'))).toBe(true);
  });

  it('forbids disabling outbound TLS verification', () => {
    expect(issuesOf({ ...TEST_ENV, NODE_TLS_REJECT_UNAUTHORIZED: '0' })).toHaveLength(1);
  });

  it('parses TRUST_PROXY hop counts and address lists', () => {
    expect(loadConfig({ ...TEST_ENV, TRUST_PROXY: '1' }).server.trustProxy).toBe(1);
    expect(
      loadConfig({ ...TEST_ENV, TRUST_PROXY: '10.0.0.1, 10.0.0.2' }).server.trustProxy,
    ).toEqual(['10.0.0.1', '10.0.0.2']);
  });

  it('accepts a hardened production environment and enables production defaults', () => {
    const config = loadConfig(PRODUCTION_ENV);
    expect(config.isDeployed).toBe(true);
    expect(config.server.requireHttps).toBe(true);
    expect(config.docs.openApiEnabled).toBe(false);
    expect(config.audit.sink).toBe('database');
  });

  it('defaults to the log audit sink and the registration organization outside deployments', () => {
    const organizationId = '0193a7c0-0000-7000-8000-000000000001';
    const config = loadConfig({ ...TEST_ENV, AUTH_REGISTRATION_ORGANIZATION_ID: organizationId });
    expect(config.audit.sink).toBe('log');
    expect(config.publicSite.organizationId).toBe(organizationId);
    expect(config.publicSite.timeZone).toBe('Asia/Kolkata');
    expect(config.contact.captcha.provider).toBe('mock');
  });

  it('requires a CAPTCHA secret for a real provider and rejects a bad time zone', () => {
    expect(issuesOf({ ...TEST_ENV, CAPTCHA_PROVIDER: 'hcaptcha' })[0]).toMatch(
      /^CAPTCHA_SECRET_KEY/,
    );
    expect(issuesOf({ ...TEST_ENV, PUBLIC_SITE_TIME_ZONE: 'Mars/Olympus' })[0]).toMatch(
      /^PUBLIC_SITE_TIME_ZONE/,
    );
    expect(
      issuesOf({ ...TEST_ENV, CONTACT_NOTIFY_EMAILS: 'ops@example.com,not-an-email' })[0],
    ).toMatch(/^CONTACT_NOTIFY_EMAILS/);
  });

  it.each([
    ['DATABASE_SSL_MODE', 'require'],
    ['CORS_ALLOWED_ORIGINS', 'http://exams.example-school.in'],
    ['TRUST_PROXY', 'true'],
    ['REQUIRE_HTTPS', 'false'],
    ['LOG_PRETTY', 'true'],
    ['COOKIE_SECRET', 'change-me-change-me-change-me-change-me'],
    ['CAPTCHA_PROVIDER', 'mock'],
    ['AUDIT_SINK', 'log'],
  ])('rejects insecure %s in production', (name, value) => {
    const issues = issuesOf({ ...PRODUCTION_ENV, [name]: value });
    expect(issues.some((issue) => issue.startsWith(name))).toBe(true);
  });
});

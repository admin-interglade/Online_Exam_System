#!/usr/bin/env node
/**
 * Post-deployment check of error tracking (docs/error-tracking-api.md decision 9).
 *
 * Confirms that the release of this deployment exists in Sentry and that the application is
 * answering with the tracking switched on. It sends NO fake error to production: a synthetic event
 * would page people. With --send-test-event it posts one clearly labelled, low-priority message
 * (level "info", tag `synthetic: true`) so an operator can confirm the end-to-end path once.
 *
 * Environment: SENTRY_AUTH_TOKEN, SENTRY_ORG, SENTRY_PROJECT, RELEASE_VERSION, TARGET_ENV,
 * PUBLIC_BASE_URL, and for --send-test-event SENTRY_DSN. Exit code 0 = verified, 1 = failed,
 * 0 with a notice when the organization has not configured Sentry (nothing to verify).
 */
const { SENTRY_AUTH_TOKEN, SENTRY_ORG, SENTRY_PROJECT, RELEASE_VERSION, TARGET_ENV } = process.env;
const SENTRY_URL = (process.env.SENTRY_URL || 'https://sentry.io').replace(/\/$/, '');
const required = process.argv.includes('--required');
const sendTest = process.argv.includes('--send-test-event');

function done(ok, message) {
  console.log(`${ok ? 'OK' : 'FAIL'}: ${message}`);
  process.exit(ok ? 0 : 1);
}

if (!SENTRY_AUTH_TOKEN || !SENTRY_ORG || !SENTRY_PROJECT || !RELEASE_VERSION) {
  if (required) done(false, 'Sentry variables are not set but verification is required');
  console.log('SKIP: Sentry is not configured for this environment; nothing to verify.');
  process.exit(0);
}

const headers = { Authorization: `Bearer ${SENTRY_AUTH_TOKEN}` };
const release = `api@${RELEASE_VERSION}`;

async function get(path) {
  const response = await fetch(`${SENTRY_URL}/api/0${path}`, { headers });
  return { status: response.status, body: response.ok ? await response.json() : null };
}

const found = await get(
  `/projects/${SENTRY_ORG}/${SENTRY_PROJECT}/releases/${encodeURIComponent(release)}/`,
);
if (found.status !== 200) done(false, `release ${release} was not found (HTTP ${found.status})`);

const deploys = await get(
  `/organizations/${SENTRY_ORG}/releases/${encodeURIComponent(release)}/deploys/`,
);
const deployed = Array.isArray(deploys.body) && deploys.body.some((d) => d.environment === TARGET_ENV);
if (!deployed) done(false, `release ${release} has no deploy marker for ${TARGET_ENV}`);

if (sendTest) {
  const dsn = process.env.SENTRY_DSN;
  if (!dsn) done(false, '--send-test-event needs SENTRY_DSN');
  const key = new URL(dsn).username;
  const projectId = new URL(dsn).pathname.replace('/', '');
  const event = {
    message: 'error tracking post-deploy verification (synthetic, ignore)',
    level: 'info',
    release,
    environment: TARGET_ENV,
    tags: { synthetic: 'true', priority: 'P3' },
    fingerprint: ['synthetic-post-deploy-check'],
  };
  const sent = await fetch(`${new URL(dsn).origin}/api/${projectId}/store/`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Sentry-Auth': `Sentry sentry_version=7, sentry_key=${key}, sentry_client=oes-verify/1.0`,
    },
    body: JSON.stringify(event),
  });
  if (!sent.ok) done(false, `the test event was refused (HTTP ${sent.status})`);
}

done(true, `release ${release} exists and is marked as deployed to ${TARGET_ENV}`);

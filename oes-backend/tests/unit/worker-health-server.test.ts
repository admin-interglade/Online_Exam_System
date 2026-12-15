import { request } from 'node:http';

import { pino } from 'pino';
import { afterEach, describe, expect, it } from 'vitest';

import { HealthRegistry } from '../../src/observability/health.js';
import {
  startWorkerHealthServer,
  type WorkerHealthServer,
} from '../../src/observability/worker-health-server.js';
import { readinessBody } from '../../src/routes/health.routes.js';

/**
 * The probes of a process without the API port (docs/admin-support-api.md, decision 8): exactly
 * `/health/live` and `/health/ready`, the same 200/503 as the API's readiness from the same
 * registry, and nothing else.
 */
function get(port: number, path: string, method = 'GET') {
  return new Promise<{ status: number; body: string; headers: Record<string, unknown> }>(
    (resolve, reject) => {
      const call = request({ host: '127.0.0.1', port, path, method }, (response) => {
        let body = '';
        response.on('data', (chunk: Buffer) => (body += chunk.toString()));
        response.on('end', () =>
          resolve({ status: response.statusCode ?? 0, body, headers: response.headers }),
        );
      });
      call.on('error', reject);
      call.end();
    },
  );
}

describe('worker health server', () => {
  let server: WorkerHealthServer | undefined;
  afterEach(async () => {
    await server?.close();
    server = undefined;
  });

  const start = async (health: HealthRegistry) => {
    server = await startWorkerHealthServer({
      port: 0,
      host: '127.0.0.1',
      health,
      logger: pino({ level: 'silent' }),
    });
    return server.port;
  };

  it('answers liveness without checking any dependency', async () => {
    const health = new HealthRegistry();
    health.register({
      name: 'database',
      critical: true,
      check: () => Promise.reject(new Error('postgres://user:secret@db/oes is down')),
    });
    const port = await start(health);
    const response = await get(port, '/health/live');
    expect(response.status).toBe(200);
    expect(JSON.parse(response.body)).toEqual({ status: 'ok' });
    expect(response.headers['cache-control']).toBe('no-store');
  });

  it('answers 200 when ready, with the dependency map', async () => {
    const health = new HealthRegistry();
    health.register({ name: 'database', critical: true, check: () => Promise.resolve() });
    health.register({ name: 'queue', critical: false, check: () => Promise.resolve() });
    const port = await start(health);
    const response = await get(port, '/health/ready');
    expect(response.status).toBe(200);
    const body = JSON.parse(response.body) as ReturnType<typeof readinessBody>;
    expect(body.status).toBe('ok');
    expect(body.dependencies).toEqual({ database: 'healthy', redis: 'disabled', queue: 'healthy' });
  });

  it('answers 200 degraded when only a non-critical dependency fails', async () => {
    const health = new HealthRegistry();
    health.register({ name: 'database', critical: true, check: () => Promise.resolve() });
    health.register({
      name: 'redis',
      critical: false,
      check: () => Promise.reject(new Error('redis down')),
    });
    const port = await start(health);
    const response = await get(port, '/health/ready');
    expect(response.status).toBe(200);
    expect(JSON.parse(response.body)).toMatchObject({
      status: 'degraded',
      dependencies: { database: 'healthy', redis: 'unhealthy' },
    });
  });

  it('answers 503 when a critical dependency fails, without leaking its error', async () => {
    const health = new HealthRegistry();
    health.register({
      name: 'database',
      critical: true,
      check: () => Promise.reject(new Error('postgres://user:secret@db.internal/oes refused')),
    });
    const port = await start(health);
    const response = await get(port, '/health/ready');
    expect(response.status).toBe(503);
    expect(JSON.parse(response.body)).toMatchObject({
      status: 'unavailable',
      dependencies: { database: 'unhealthy' },
    });
    expect(response.body).not.toContain('secret');
    expect(response.body).not.toContain('postgres://');
  });

  it('answers 503 while the process is draining', async () => {
    const health = new HealthRegistry();
    health.register({ name: 'database', critical: true, check: () => Promise.resolve() });
    const port = await start(health);
    expect((await get(port, '/health/ready')).status).toBe(200);
    health.markShuttingDown();
    expect((await get(port, '/health/ready')).status).toBe(503);
    // liveness stays up, so the orchestrator drains instead of restarting
    expect((await get(port, '/health/live')).status).toBe(200);
  });

  it('serves nothing else', async () => {
    const port = await start(new HealthRegistry());
    expect((await get(port, '/')).status).toBe(404);
    expect((await get(port, '/metrics')).status).toBe(404);
    expect((await get(port, '/health/redis')).status).toBe(404);
    expect((await get(port, '/health/live', 'POST')).status).toBe(405);
    expect((await get(port, '/health/live?x=1')).status).toBe(200);
  });

  it('builds the same body the API route sends', () => {
    expect(
      readinessBody({
        status: 'ok',
        checks: [{ name: 'database', status: 'ok', durationMs: 1 }],
      }),
    ).toEqual({
      status: 'ok',
      checks: [{ name: 'database', status: 'ok', durationMs: 1 }],
      dependencies: { database: 'healthy', redis: 'disabled', queue: 'disabled' },
    });
  });
});

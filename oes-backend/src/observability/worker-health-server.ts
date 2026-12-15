import { createServer, type Server } from 'node:http';

import type { Logger } from 'pino';

import { readinessBody } from '../routes/health.routes.js';

import type { HealthRegistry } from './health.js';

export interface WorkerHealthServer {
  readonly port: number;
  close(): Promise<void>;
}

export interface WorkerHealthOptions {
  readonly port: number;
  readonly host: string;
  readonly health: HealthRegistry;
  readonly logger: Logger;
}

/**
 * Health probes on their own port (`WORKER_HEALTH_PORT`, docs/deployment.md) for a process the
 * orchestrator cannot reach on the API port, e.g. a worker-only deployment. It answers exactly
 * `GET /health/live` (200, the process is up) and `GET /health/ready` (the same body and the
 * same 200/503 as the API's readiness, from the same registry, so a draining or broken process
 * leaves the pool). Nothing else is served, and no response carries a connection string or a
 * secret. A probe never throws into the process.
 */
export async function startWorkerHealthServer(
  options: WorkerHealthOptions,
): Promise<WorkerHealthServer> {
  const server: Server = createServer((request, response) => {
    const send = (status: number, body: unknown) => {
      const text = JSON.stringify(body);
      response.writeHead(status, {
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Length': Buffer.byteLength(text),
        'Cache-Control': 'no-store',
      });
      response.end(text);
    };
    const path = (request.url ?? '').split('?')[0];
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      send(405, { status: 'method-not-allowed' });
      return;
    }
    if (path === '/health/live') {
      send(200, { status: 'ok' });
      return;
    }
    if (path === '/health/ready') {
      options.health
        .readiness()
        .then((report) => send(report.status === 'unavailable' ? 503 : 200, readinessBody(report)))
        .catch((error: unknown) => {
          options.logger.warn({ err: error }, 'worker health probe failed');
          send(503, { status: 'unavailable' });
        });
      return;
    }
    send(404, { status: 'not-found' });
  });
  server.keepAliveTimeout = 5_000;
  server.requestTimeout = 5_000;

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(options.port, options.host, () => {
      server.off('error', reject);
      resolve();
    });
  });
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : options.port;
  options.logger.info({ port }, 'worker health probes listening');
  return {
    port,
    close: () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
      }),
  };
}

import { createHash, timingSafeEqual } from 'node:crypto';
import { BlockList, isIP } from 'node:net';

import type { RequestHandler } from 'express';

import type { AppDependencies } from '../app.js';

import { PrometheusMetricsRecorder } from './prometheus-metrics.js';

/** An IPv4-mapped IPv6 address (`::ffff:10.0.0.5`) is matched as the IPv4 address it carries. */
function normalizeIp(ip: string): string {
  return ip.startsWith('::ffff:') ? ip.slice(7) : ip;
}

/** `10.0.0.0/8`, `192.168.1.5`, `fd00::/8`. Entries that do not parse are ignored (and rejected by tests). */
export function buildAllowList(entries: readonly string[]): BlockList {
  const list = new BlockList();
  for (const entry of entries) {
    const [address, prefix] = entry.split('/');
    const family = address ? isIP(address) : 0;
    if (!address || family === 0) continue;
    const type = family === 4 ? 'ipv4' : 'ipv6';
    if (prefix === undefined) list.addAddress(address, type);
    else list.addSubnet(address, Number(prefix), type);
  }
  return list;
}

export function ipAllowed(ip: string | undefined, allow: BlockList): boolean {
  if (!ip) return false;
  const address = normalizeIp(ip);
  const family = isIP(address);
  if (family === 0) return false;
  return allow.check(address, family === 4 ? 'ipv4' : 'ipv6');
}

function tokenMatches(expected: string, given: string | undefined): boolean {
  if (!given) return false;
  // Hashing first makes both buffers the same length, so the comparison is constant time.
  const a = createHash('sha256').update(expected).digest();
  const b = createHash('sha256').update(given).digest();
  return timingSafeEqual(a, b);
}

/**
 * `GET /metrics` (docs/apm-tracing-metrics-api.md, decision 6): Prometheus text format for the
 * monitoring system only. No session or cookie authentication: a bearer token (METRICS_TOKEN) and,
 * optionally, an address allow-list (METRICS_ALLOWED_CIDRS). Without a token only the local host
 * may read it. Disabled or unavailable it answers 404, so it is invisible; a wrong token is 401.
 * The body holds aggregates only, never an id.
 */
export function metricsHandler(deps: AppDependencies): RequestHandler {
  const settings = deps.config.observability.metrics;
  const allow = settings.allowedCidrs.length > 0 ? buildAllowList(settings.allowedCidrs) : null;
  const loopback = buildAllowList(['127.0.0.1', '::1']);

  return async (request, response) => {
    request.routeTemplate = '/metrics';
    response.setHeader('cache-control', 'no-store');
    // Never CORS-enabled: a browser page must not be able to read it (the cors middleware ran first).
    for (const header of [
      'access-control-allow-origin',
      'access-control-allow-credentials',
      'access-control-expose-headers',
    ]) {
      response.removeHeader(header);
    }
    const recorder = deps.metrics;
    if (!settings.enabled || !(recorder instanceof PrometheusMetricsRecorder)) {
      response.status(404).type('text/plain').send('Not found');
      return;
    }
    if (allow && !ipAllowed(request.ip, allow)) {
      response.status(403).type('text/plain').send('Forbidden');
      return;
    }
    if (settings.token) {
      const header = request.headers.authorization;
      const bearer = header?.startsWith('Bearer ') ? header.slice(7) : undefined;
      if (!tokenMatches(settings.token, bearer)) {
        response.setHeader('www-authenticate', 'Bearer realm="metrics"');
        response.status(401).type('text/plain').send('Unauthorized');
        return;
      }
    } else if (!ipAllowed(request.ip, loopback)) {
      response.status(403).type('text/plain').send('Forbidden');
      return;
    }
    try {
      const body = await recorder.render();
      response.status(200).set('content-type', recorder.contentType).send(body);
    } catch {
      response.status(503).type('text/plain').send('Metrics unavailable');
    }
  };
}

import { type Logger, type LoggerOptions, pino } from 'pino';

import { LOG_REDACT_PATHS, REDACTED } from '../common/security/redaction.js';
import type { AppConfig } from '../config/index.js';

export type { Logger } from 'pino';

/**
 * Structured JSON logging (pino). Every line carries `time` (ISO-8601), `level` (label),
 * `service`, `env`, `version`, and, inside a request, `correlationId`.
 *
 * Level guide:
 *   fatal: process cannot continue        error: request failed on our side (5xx), needs attention
 *   warn:  degraded or suspicious (4xx security rejections, slow queries, retries)
 *   info:  lifecycle and request summaries debug/trace: local diagnosis only
 */
export function buildLoggerOptions(config: AppConfig): LoggerOptions {
  return {
    level: config.logging.level,
    base: { service: config.app.name, env: config.env, version: config.app.version },
    timestamp: pino.stdTimeFunctions.isoTime,
    formatters: { level: (label) => ({ level: label }) },
    redact: { paths: [...LOG_REDACT_PATHS], censor: REDACTED },
    serializers: {
      err: pino.stdSerializers.err,
      // Query strings can carry tokens, so request URLs are logged without them.
      req: (req: {
        method: string;
        url: string;
        ip?: string;
        headers?: Record<string, unknown>;
      }) => ({
        method: req.method,
        path: req.url.split('?')[0],
        ip: req.ip,
        userAgent: req.headers?.['user-agent'],
      }),
      res: (res: { statusCode: number }) => ({ statusCode: res.statusCode }),
    },
    ...(config.logging.pretty
      ? { transport: { target: 'pino-pretty', options: { translateTime: 'SYS:HH:MM:ss.l' } } }
      : {}),
  };
}

export function createLogger(config: AppConfig): Logger {
  return pino(buildLoggerOptions(config));
}

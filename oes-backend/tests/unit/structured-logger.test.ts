import { describe, expect, it } from 'vitest';

import { ROLES } from '../../src/common/constants/roles.js';
import { PollingWorker } from '../../src/common/jobs/polling-worker.js';
import type { Principal } from '../../src/common/security/principal.js';
import {
  LogLevelController,
  logLevelControllerFor,
  MAX_LEVEL_MINUTES,
} from '../../src/observability/log-level.js';
import {
  bindLogger,
  createLogger,
  getLogger,
  logEvent,
  safeStream,
  setRootLogger,
} from '../../src/observability/logger.js';
import {
  runWithCorrelation,
  runWithFields,
  runWithRequestContext,
  setLogFields,
} from '../../src/observability/request-context.js';
import { testConfig } from '../helpers/test-app.js';

type Line = Record<string, unknown>;

function capture(level = 'debug') {
  const lines: Line[] = [];
  const raw: string[] = [];
  const config = testConfig({ LOG_LEVEL: level });
  const logger = createLogger(config, {
    write(chunk: string) {
      raw.push(chunk);
      lines.push(JSON.parse(chunk) as Line);
    },
  });
  setRootLogger(logger);
  return { lines, raw, logger, config };
}

const principal: Principal = {
  userId: 'usr_1001',
  sessionId: 's1',
  roles: [ROLES.STUDENT],
  permissions: [],
  tenant: null,
  expiresAt: new Date(Date.now() + 60_000),
};

describe('structured logger', () => {
  it('writes the common JSON shape with an upper-case level and a correlation id', () => {
    const { lines, logger, config } = capture();
    logger.info({ attemptId: 'att_1' }, 'Exam attempt started');
    expect(lines).toHaveLength(1);
    const line = lines[0] as Line;
    expect(line).toMatchObject({
      level: 'INFO',
      service: config.app.name,
      environment: config.env,
      message: 'Exam attempt started',
      attemptId: 'att_1',
    });
    expect(typeof line.timestamp).toBe('string');
    expect(new Date(line.timestamp as string).toISOString()).toBe(line.timestamp);
    expect(line.correlationId).toMatch(/^cor_/);
    expect(line.msg).toBeUndefined();
    expect(line.time).toBeUndefined();
  });

  it('adds correlation id, request id, user, role and business ids from the operation context', () => {
    const { lines, logger } = capture();
    runWithRequestContext(
      {
        correlationId: 'cor_abc12345',
        requestId: 'req_def67890',
        ip: '127.0.0.1',
        userAgent: undefined,
        principal,
      },
      () => {
        setLogFields({ attemptId: 'att_9', examId: 'exam_3' });
        logger.warn('slow answer save');
      },
    );
    expect(lines[0]).toMatchObject({
      level: 'WARN',
      correlationId: 'cor_abc12345',
      requestId: 'req_def67890',
      userId: 'usr_1001',
      role: 'STUDENT',
      attemptId: 'att_9',
      examId: 'exam_3',
    });
  });

  it('does not repeat the ids of a request logger that is already bound to them', () => {
    const { lines, raw, logger } = capture();
    const bound = bindLogger(logger, {
      correlationId: 'cor_bound0001',
      requestId: 'req_bound0001',
    });
    runWithCorrelation({ correlationId: 'cor_other00001', fields: { attemptId: 'att_5' } }, () => {
      // Its own ids win, and each key is written once (no duplicate JSON keys).
      bound.child({ component: 'x' }).info('from a request logger');
    });
    expect(lines[0]).toMatchObject({
      correlationId: 'cor_bound0001',
      requestId: 'req_bound0001',
      attemptId: 'att_5',
      component: 'x',
    });
    expect((raw[0] as string).match(/"correlationId"/g)).toHaveLength(1);
    expect((raw[0] as string).match(/"requestId"/g)).toHaveLength(1);
  });

  it('lets a background operation name its service and reuse a correlation id', () => {
    const { lines, logger } = capture();
    runWithCorrelation(
      {
        correlationId: 'cor_fromqueue1',
        service: 'evaluation-worker',
        fields: { queueName: 'exam.evaluation', messageId: 'msg_1', retryCount: 2 },
      },
      () => {
        logger.info('Exam evaluation started');
        runWithFields({ attemptId: 'att_7' }, () => logger.info('inner'));
      },
    );
    expect(lines[0]).toMatchObject({
      service: 'evaluation-worker',
      correlationId: 'cor_fromqueue1',
      queueName: 'exam.evaluation',
      messageId: 'msg_1',
      retryCount: 2,
    });
    expect(lines[1]).toMatchObject({
      correlationId: 'cor_fromqueue1',
      attemptId: 'att_7',
      queueName: 'exam.evaluation',
    });
  });

  it('logEvent names the operation and uses the context logger', () => {
    const { lines } = capture();
    runWithCorrelation({ correlationId: 'cor_event00001' }, () => {
      logEvent('exam.start', 'Exam started', { examId: 'exam_1' });
      logEvent('auth.login.failed', 'Login failed', { errorCode: 'INVALID_CREDENTIALS' }, 'warn');
    });
    expect(lines.map((line) => line.operation)).toEqual(['exam.start', 'auth.login.failed']);
    expect(lines[1]).toMatchObject({ level: 'WARN', correlationId: 'cor_event00001' });
    expect(getLogger()).toBeDefined();
  });

  it('sanitizes every line: fields, nested values, messages and errors', () => {
    const { lines, logger } = capture();
    logger.info({ password: 'hunter2', nested: { accessToken: 'abc' }, note: 'a@b.org' }, 'ok');
    logger.error({ err: new Error('failed for Bearer abcdefgh12345678') }, 'boom');
    logger.info('card 4111111111111111 refused');
    const dump = JSON.stringify(lines);
    expect(dump).not.toContain('hunter2');
    expect(dump).not.toContain('abcdefgh12345678');
    expect(dump).not.toContain('4111111111111111');
    expect(lines[0]).toMatchObject({
      password: '[REDACTED]',
      nested: { accessToken: '[REDACTED]' },
    });
  });

  it('never throws into the caller when the sink fails', () => {
    const config = testConfig({ LOG_LEVEL: 'info' });
    const logger = createLogger(
      config,
      safeStream({
        write() {
          throw new Error('pipe closed');
        },
      }),
    );
    expect(() => {
      logger.info('still fine');
      logger.error({ err: new Error('x') }, 'still fine');
    }).not.toThrow();
  });
});

describe('background work', () => {
  it('gives every poller run its own correlation id and service name', async () => {
    const { lines, logger } = capture();
    let calls = 0;
    const worker = new PollingWorker(
      {
        name: 'timeout-sweeper',
        runOnce() {
          calls += 1;
          logEvent('sweep.tick', `tick ${String(calls)}`);
          return Promise.resolve(calls < 3);
        },
      },
      { intervalMs: 10_000, logger },
    );
    worker.start();
    for (let attempt = 0; attempt < 100 && calls < 3; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    await worker.stop();
    const ticks = lines.filter((line) => line.operation === 'sweep.tick');
    expect(ticks).toHaveLength(3);
    for (const tick of ticks) {
      expect(tick).toMatchObject({
        service: 'timeout-sweeper-worker',
        correlationId: expect.stringMatching(/^cor_/) as string,
      });
    }
    expect(new Set(ticks.map((tick) => tick.correlationId)).size).toBe(3);
  });

  it('logs a failing job without stopping the loop', async () => {
    const { lines, logger } = capture();
    let calls = 0;
    const worker = new PollingWorker(
      {
        name: 'flaky',
        runOnce() {
          calls += 1;
          return Promise.reject(new Error('db down'));
        },
      },
      { intervalMs: 10_000, logger },
    );
    worker.start();
    for (let attempt = 0; attempt < 100 && calls < 1; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    await worker.stop();
    expect(lines.find((line) => line.message === 'background job failed')).toMatchObject({
      level: 'ERROR',
      errorCode: 'BACKGROUND_JOB_FAILED',
      service: 'flaky-worker',
    });
  });
});

describe('runtime log level', () => {
  it('changes the level temporarily and reverts it', () => {
    const { logger } = capture('info');
    let now = new Date('2026-12-14T10:00:00Z');
    const controller = new LogLevelController(logger, 'info', () => now);
    expect(controller.state()).toMatchObject({
      level: 'info',
      defaultLevel: 'info',
      expiresAt: null,
    });
    const changed = controller.set('debug', 5);
    expect(changed.previousLevel).toBe('info');
    expect(logger.level).toBe('debug');
    expect(changed.expiresAt?.toISOString()).toBe('2026-12-14T10:05:00.000Z');
    now = new Date('2026-12-14T10:06:00Z');
    controller.reset();
    expect(logger.level).toBe('info');
    expect(controller.state().expiresAt).toBeNull();
  });

  it('caps the duration and returns to the default when asked for it', () => {
    const { logger } = capture('info');
    const now = new Date('2026-12-14T10:00:00Z');
    const controller = new LogLevelController(logger, 'info', () => now);
    const capped = controller.set('debug', 9_999);
    expect(capped.expiresAt?.getTime()).toBe(now.getTime() + MAX_LEVEL_MINUTES * 60_000);
    const back = controller.set('info');
    expect(back.expiresAt).toBeNull();
    expect(logger.level).toBe('info');
    controller.reset();
  });

  it('keeps one controller per logger', () => {
    const { logger } = capture('warn');
    expect(logLevelControllerFor(logger)).toBe(logLevelControllerFor(logger));
    expect(logLevelControllerFor(logger).state().defaultLevel).toBe('warn');
  });
});

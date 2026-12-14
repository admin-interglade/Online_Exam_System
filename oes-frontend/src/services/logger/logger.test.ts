import { describe, expect, it, vi } from 'vitest';

import { CorrelationScopes } from './correlation-scope';
import { LogShipper } from './log-shipper';
import { type LogEntry } from './log-types';
import { Logger, type LoggerOptions } from './logger';

function setup(overrides: Partial<LoggerOptions> = {}) {
  const sent: LogEntry[] = [];
  const shipper = new LogShipper({
    url: 'u',
    send: (_u, body) => {
      sent.push(...(JSON.parse(body) as { entries: LogEntry[] }).entries);
    },
  });
  const sink = { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() };
  const scopes = new CorrelationScopes();
  const logger = new Logger({
    environment: 'test',
    consoleLevel: 'DEBUG',
    shipLevel: 'WARN',
    shipper,
    console: sink,
    now: () => new Date('2026-12-14T10:00:00.000Z'),
    correlationId: () => scopes.resolve(),
    ...overrides,
  });
  return { logger, shipper, sink, sent, scopes };
}

describe('Logger entries', () => {
  it('has the mandatory fields and always a correlation id', () => {
    const { logger } = setup();
    const entry = logger.build('INFO', 'Exam started');
    expect(entry).toMatchObject({
      timestamp: '2026-12-14T10:00:00.000Z',
      level: 'INFO',
      service: 'oes-frontend',
      environment: 'test',
      message: 'Exam started',
    });
    expect(entry.correlationId).toMatch(/^cor_/);
  });

  it('uses the given correlation id and adds who, which attempt and which error', () => {
    const { logger } = setup();
    logger.setIdentity({ userId: 'usr_1', role: 'STUDENT' });
    const entry = logger.build('ERROR', 'Save failed', {
      correlationId: 'cor_abc_000001',
      attemptId: 'att_1',
      operation: 'exam.answer.save',
      statusCode: 500,
      errorCode: 'ANSWER_SAVE_FAILED',
      error: new TypeError('boom'),
    });
    expect(entry).toMatchObject({
      correlationId: 'cor_abc_000001',
      userId: 'usr_1',
      role: 'STUDENT',
      attemptId: 'att_1',
      operation: 'exam.answer.save',
      statusCode: 500,
      errorCode: 'ANSWER_SAVE_FAILED',
      errorType: 'TypeError',
    });
  });

  it('shares one id between lines of the same operation', () => {
    const { logger, scopes } = setup();
    const id = scopes.start('attempt:1');
    expect(logger.build('INFO', 'a').correlationId).toBe(id);
    expect(logger.build('WARN', 'b').correlationId).toBe(id);
  });

  it('sanitizes message, details and errors before anything is written', () => {
    const { logger, sink, sent } = setup();
    logger.error('login failed for person@example.com', {
      details: { password: 'hunter2', otp: '123456', note: 'Bearer abcdef123456' },
      error: new Error('token=abcdef'),
    });
    logger.flush();
    const text = JSON.stringify([sink.error.mock.calls, sent]);
    for (const secret of ['hunter2', '123456', 'abcdef123456', 'person@', 'token=abcdef']) {
      expect(text).not.toContain(secret);
    }
  });

  it('keeps unknown fields of a legacy call as details', () => {
    const { logger } = setup();
    const entry = logger.build('WARN', 'old style', { request: 'GET /x', status: 500 });
    expect(entry.details).toEqual({ context: { request: 'GET /x', status: 500 } });
  });
});

describe('Logger output', () => {
  it('writes every level to the console in development', () => {
    const { logger, sink } = setup();
    logger.debug('d');
    logger.info('i');
    logger.warn('w');
    logger.error('e');
    expect(sink.debug).toHaveBeenCalledTimes(1);
    expect(sink.info).toHaveBeenCalledTimes(1);
    expect(sink.warn).toHaveBeenCalledTimes(1);
    expect(sink.error).toHaveBeenCalledTimes(1);
  });

  it('ships only the levels allowed, and writes nothing to the console when it is off', () => {
    const { logger, sink, sent } = setup({ consoleLevel: null });
    logger.debug('d');
    logger.info('i');
    logger.warn('w');
    logger.error('e');
    logger.flush();
    expect(sink.warn).not.toHaveBeenCalled();
    expect(sent.map((entry) => entry.message)).toEqual(['w', 'e']);
  });

  it('ships everything when the ship level is DEBUG', () => {
    const { logger, sent } = setup({ consoleLevel: null, shipLevel: 'DEBUG' });
    logger.debug('d');
    logger.info('i');
    logger.flush();
    expect(sent).toHaveLength(2);
  });

  it('never throws, even when the console or the shipper fails', () => {
    const { logger } = setup({
      console: {
        debug: () => {
          throw new Error('console broke');
        },
        info: () => {
          throw new Error('console broke');
        },
        warn: () => {
          throw new Error('console broke');
        },
        error: () => {
          throw new Error('console broke');
        },
      },
    });
    const circular: Record<string, unknown> = {};
    circular.self = circular;
    expect(() => {
      logger.error('x', { details: circular });
      logger.info('y', {
        error: {
          toJSON: () => {
            throw new Error('no');
          },
        },
      });
    }).not.toThrow();
  });
});

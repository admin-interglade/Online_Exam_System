import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { operationOf } from '../../src/observability/operations.js';

const OPS = join(process.cwd(), 'ops', 'logging');

describe('ops/logging files', () => {
  it('ships valid JSON dashboards, index template and metric filters', () => {
    for (const file of [
      'opensearch-index-template.json',
      'dashboards/oes-operations.grafana.json',
      'alerts/cloudwatch-metric-filters.json',
    ]) {
      expect(() => {
        JSON.parse(readFileSync(join(OPS, file), 'utf8'));
      }, file).not.toThrow();
    }
  });

  it('keeps every OpenSearch saved object parseable', () => {
    const lines = readFileSync(join(OPS, 'dashboards/oes-operations.ndjson'), 'utf8')
      .split('\n')
      .filter(Boolean);
    expect(lines.length).toBeGreaterThan(10);
    for (const line of lines) {
      expect(() => {
        JSON.parse(line);
      }).not.toThrow();
    }
  });

  it('maps the fields every log line carries', () => {
    const template = JSON.parse(
      readFileSync(join(OPS, 'opensearch-index-template.json'), 'utf8'),
    ) as { template: { mappings: { properties: Record<string, unknown> } } };
    for (const field of [
      'timestamp',
      'level',
      'service',
      'environment',
      'message',
      'correlationId',
      'requestId',
      'userId',
      'role',
      'attemptId',
      'examId',
      'queueName',
      'messageId',
      'jobId',
      'retryCount',
      'operation',
      'statusCode',
      'durationMs',
      'errorCode',
      'errorType',
    ]) {
      expect(template.template.mappings.properties, field).toHaveProperty(field);
    }
  });

  it('documents the shipper, retention and access control', () => {
    const files = readdirSync(OPS);
    expect(files).toEqual(expect.arrayContaining(['README.md', 'fluent-bit.conf', 'parsers.conf']));
    const readme = readFileSync(join(OPS, 'README.md'), 'utf8');
    expect(readme).toMatch(/Retention/);
    expect(readme).toMatch(/Access control/);
    expect(readFileSync(join(OPS, 'fluent-bit.conf'), 'utf8')).toMatch(
      /storage\.type\s+filesystem/,
    );
  });
});

describe('operation names', () => {
  it('names routes by method and the end of the template', () => {
    expect(operationOf('POST', '/api/v1/student/exams/:examId/start')).toBe('exam.start');
    expect(operationOf('PUT', '/api/v1/student/exam-attempts/:attemptId/answers/:questionId')).toBe(
      'exam.answer.save',
    );
    expect(operationOf('POST', '/api/v1/auth/login')).toBe('auth.login');
    expect(operationOf('GET', '/api/v1/auth/login')).toBeUndefined();
    expect(operationOf('GET', '/api/v1/schools')).toBeUndefined();
    expect(operationOf('GET', undefined)).toBeUndefined();
  });
});

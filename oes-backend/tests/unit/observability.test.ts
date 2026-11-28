import { describe, expect, it } from 'vitest';

import { ROLES } from '../../src/common/constants/roles.js';
import { auditEventSchema } from '../../src/observability/audit/audit-event.js';
import { AuditService, InMemoryAuditSink } from '../../src/observability/audit/audit-service.js';
import { HealthRegistry } from '../../src/observability/health.js';
import { runWithRequestContext } from '../../src/observability/request-context.js';

describe('audit service', () => {
  it('builds schema-valid events from the request context and redacts metadata', async () => {
    const sink = new InMemoryAuditSink();
    const audit = new AuditService(sink);
    const principal = {
      userId: 'u-1',
      sessionId: 's-1',
      roles: [ROLES.SCHOOL_ADMIN],
      permissions: [],
      tenant: { organizationId: 'org-1', schoolId: 'school-1' },
      expiresAt: new Date(Date.now() + 60_000),
    };

    await runWithRequestContext(
      { correlationId: 'corr-1', ip: '10.0.0.1', userAgent: 'vitest', principal },
      () =>
        audit.record({
          action: 'foundation.probe.executed',
          outcome: 'success',
          resource: { type: 'probe', id: 'p-1' },
          metadata: { reason: 'test', password: 'hunter2' },
        }),
    );

    const event = sink.events[0]!;
    expect(auditEventSchema.parse(event)).toEqual(event);
    expect(event.actor).toMatchObject({
      type: 'user',
      id: 'u-1',
      sessionId: 's-1',
      ip: '10.0.0.1',
    });
    expect(event.tenant).toEqual({ organizationId: 'org-1', schoolId: 'school-1' });
    expect(event.correlationId).toBe('corr-1');
    expect(event.metadata).toEqual({ reason: 'test', password: '[REDACTED]' });
  });

  it('chains event hashes for tamper evidence', async () => {
    const sink = new InMemoryAuditSink();
    const audit = new AuditService(sink);
    const input = {
      action: 'foundation.probe.executed',
      outcome: 'success',
      resource: { type: 'probe' },
    } as const;
    await audit.record(input);
    await audit.record(input);
    const [first, second] = sink.events;
    expect(first?.integrity.previousHash).toBeNull();
    expect(second?.integrity.previousHash).toBe(first?.integrity.hash);
    expect(second?.actor.type).toBe('anonymous');
  });

  it('does not write when disabled', async () => {
    const sink = new InMemoryAuditSink();
    await new AuditService(sink, false).record({
      action: 'foundation.probe.executed',
      outcome: 'success',
      resource: { type: 'probe' },
    });
    expect(sink.events).toHaveLength(0);
  });
});

describe('health registry', () => {
  it('reports degraded for non-critical failures and unavailable for critical ones', async () => {
    const registry = new HealthRegistry();
    registry.register({ name: 'db', critical: true, check: () => Promise.resolve() });
    registry.register({
      name: 'cache',
      critical: false,
      check: () => Promise.reject(new Error('down')),
    });
    expect((await registry.readiness()).status).toBe('degraded');

    registry.register({
      name: 'slow',
      critical: true,
      timeoutMs: 10,
      check: () => new Promise(() => undefined),
    });
    const report = await registry.readiness();
    expect(report.status).toBe('unavailable');
    expect(report.checks.find((check) => check.name === 'slow')?.status).toBe('failed');
  });

  it('reports unavailable while shutting down', async () => {
    const registry = new HealthRegistry();
    registry.markShuttingDown();
    expect((await registry.readiness()).status).toBe('unavailable');
  });
});

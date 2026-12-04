import type { Kysely } from 'kysely';

import { AppError } from '../../common/errors/app-error.js';
import type { Principal } from '../../common/security/principal.js';
import type { Database } from '../../database/schema.js';
import { withTransaction } from '../../database/transaction.js';
import type { Auditor } from '../../observability/audit/audit-service.js';

import { SchoolStudentsRepository } from './school-students.repository.js';
import {
  CONSENT_STATEMENT,
  CONSENT_VERSION,
  GUARDIAN_RELATIONSHIPS,
  type GuardianRelationship,
} from './school-students.rules.js';
import type { GiveConsentBody } from './school-students.schemas.js';

export interface GuardianConsentDeps {
  readonly db: Kysely<Database>;
  readonly audit: Auditor;
  readonly now?: () => Date;
}

/**
 * Guardian consent at the student's first sign-in (ADR 0013). Only the student's own session can
 * record it, with the guardian's name, relationship, the statement version, time, IP address and
 * browser. There is deliberately no administrator endpoint that marks consent as given.
 */
export class GuardianConsentService {
  constructor(private readonly deps: GuardianConsentDeps) {}

  async get(principal: Principal) {
    const row = await new SchoolStudentsRepository(this.deps.db).ownConsent(principal.userId);
    return {
      status: row?.status ?? ('NOT_APPLICABLE' as const),
      statement: CONSENT_STATEMENT,
      version: CONSENT_VERSION,
      relationships: [...GUARDIAN_RELATIONSHIPS],
      givenAt: row?.given_at?.toISOString() ?? null,
      guardianName: row?.guardian_name ?? null,
      guardianRelationship: (row?.guardian_relationship ?? null) as GuardianRelationship | null,
    };
  }

  async give(
    principal: Principal,
    body: GiveConsentBody,
    client: { ip: string | null; userAgent: string | null },
  ) {
    if (body.version !== CONSENT_VERSION) {
      throw AppError.validation([
        {
          field: 'body.version',
          issue: 'The consent statement has changed. Reload the page and read it again.',
        },
      ]);
    }
    const outcome = await withTransaction(this.deps.db, async (trx) => {
      const repository = new SchoolStudentsRepository(trx);
      const current = await repository.lockOwnConsent(principal.userId);
      if (!current || current.status === 'NOT_REQUIRED') {
        throw AppError.conflict('Guardian consent is not required for this account.');
      }
      if (current.status === 'GIVEN')
        return { changed: false, organizationId: current.organization_id };
      await repository.recordConsent(principal.userId, {
        guardianName: body.guardianName,
        guardianRelationship: body.guardianRelationship,
        version: CONSENT_VERSION,
        at: this.deps.now ? this.deps.now() : new Date(),
        ip: client.ip,
        userAgent: client.userAgent?.slice(0, 512) ?? null,
      });
      return { changed: true, organizationId: current.organization_id };
    });
    if (outcome.changed) {
      await this.deps.audit.record({
        action: 'school-students.consent.given',
        outcome: 'success',
        actor: { type: 'user', id: principal.userId },
        resource: { type: 'student', id: principal.userId },
        tenant: {
          organizationId: outcome.organizationId,
          schoolId: principal.tenant?.schoolId ?? null,
        },
        metadata: { relationship: body.guardianRelationship, version: CONSENT_VERSION },
      });
    }
    return this.get(principal);
  }
}

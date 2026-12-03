import type { Kysely } from 'kysely';

import type { Principal } from '../../common/security/principal.js';
import type { RequestLike, SessionResolver } from '../../common/security/session.js';
import { hashToken } from '../../common/security/tokens.js';
import type { AppConfig } from '../../config/index.js';
import type { Database } from '../../database/schema.js';

import { canSignIn, supportedRoles, tenantFor } from './access.js';
import { AccessRepository } from './access.repository.js';
import { schoolActiveFor } from './school-access.js';
import { DbSessionStore } from './session-store.js';

/** last_seen_at is written at most this often per session, to keep reads cheap. */
const TOUCH_INTERVAL_MS = 60_000;
/** A 256-bit base64url token is 43 characters; anything far off is not ours. */
const MAX_TOKEN_LENGTH = 128;

/**
 * Resolves the session cookie into a Principal on every authenticated request (OES-35).
 *
 * Enforced here, on the server, each time: the token hash exists, the session is not revoked,
 * the absolute expiry and idle timeout have not passed, the account may still sign in, and
 * roles, permissions and tenant scope are re-read from the database. Nothing comes from the
 * client except the opaque token, so edited cookies or claims cannot raise privileges, and
 * suspending an account or changing its roles takes effect on its next request.
 */
export class DbSessionResolver implements SessionResolver {
  constructor(
    private readonly deps: {
      readonly db: Kysely<Database>;
      readonly config: Pick<AppConfig, 'security'>;
      readonly now?: () => Date;
    },
  ) {}

  async resolve(request: RequestLike): Promise<Principal | null> {
    const cookies = request.cookies as Record<string, unknown>;
    const token = cookies[this.deps.config.security.session.cookieName];
    if (typeof token !== 'string') return null;
    if (token === '' || token.length > MAX_TOKEN_LENGTH) return null;

    const store = new DbSessionStore(this.deps.db);
    const session = await store.findByTokenHash(hashToken(token));
    if (!session || session.revokedAt) return null;

    const now = this.deps.now ? this.deps.now() : new Date();
    const idleExpiresAt = new Date(
      session.lastSeenAt.getTime() + session.idleTimeoutMinutes * 60_000,
    );
    if (session.expiresAt <= now || idleExpiresAt <= now) {
      await store.revoke(session.id, 'EXPIRED');
      return null;
    }

    const access = await new AccessRepository(this.deps.db).loadAccess(session.userId);
    const roles = supportedRoles(access?.roleCodes ?? []);
    if (
      !access ||
      roles.length === 0 ||
      !canSignIn(
        roles,
        access.account.status,
        await schoolActiveFor(this.deps.db, access.account, roles),
      )
    ) {
      await store.revoke(session.id, 'ACCOUNT_INACTIVE');
      return null;
    }
    const tenant = tenantFor(access.account, roles);
    if (tenant === undefined) return null;

    if (now.getTime() - session.lastSeenAt.getTime() >= TOUCH_INTERVAL_MS) {
      await store.touch(session.id, now);
    }
    const nextIdleExpiry = now.getTime() + session.idleTimeoutMinutes * 60_000;
    return {
      userId: session.userId,
      sessionId: session.id,
      roles,
      permissions: access.permissions,
      tenant,
      expiresAt: new Date(Math.min(session.expiresAt.getTime(), nextIdleExpiry)),
    };
  }
}

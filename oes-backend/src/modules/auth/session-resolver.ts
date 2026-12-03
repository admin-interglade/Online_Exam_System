import type { Kysely } from 'kysely';

import type { Principal } from '../../common/security/principal.js';
import type { RequestLike, SessionResolver } from '../../common/security/session.js';
import type { AppConfig } from '../../config/index.js';
import type { Database } from '../../database/schema.js';

import { presentedToken, SessionService } from './session.service.js';

/**
 * Resolves the access-token cookie into a Principal on every authenticated request (OES-35,
 * ADR 0007).
 *
 * Enforced here, on the server, each time (see `SessionService.resolve`): the token hash exists,
 * the session is not revoked, the access token has not expired, the idle and absolute expiry
 * have not passed (an exam in progress excepted), the account may still sign in, and roles,
 * permissions and tenant scope are re-read from the database. Nothing comes from the client
 * except the opaque token, so edited cookies or claims cannot raise privileges, and
 * suspending an account or changing its roles takes effect on its next request.
 */
export class DbSessionResolver implements SessionResolver {
  constructor(
    private readonly deps: {
      readonly db: Kysely<Database>;
      readonly config: Pick<AppConfig, 'auth' | 'security'>;
      readonly now?: () => Date;
    },
  ) {}

  async resolve(request: RequestLike): Promise<Principal | null> {
    const cookies = request.cookies as Record<string, unknown>;
    const token = presentedToken(cookies[this.deps.config.security.session.cookieName]);
    if (!token) return null;
    const { audit, tenantSettings } = request.deps;
    return await new SessionService({
      db: this.deps.db,
      config: this.deps.config,
      audit,
      tenantSettings,
      logger: request.log,
      ...(this.deps.now ? { now: this.deps.now } : {}),
    }).resolve(token);
  }
}

# 0017. Administrator user management: central admins only, last Organization Admin lock

- Status: Proposed (2026-12-04)
- Context: Administrative user management story (Organization Admin manages Portal Admin and
  Organization Admin accounts)

## Context

Organization Admins need to invite, edit, change the role of, deactivate, reactivate and reset
the password of the organization's central administrators. School Admin management (ADR 0009)
already provides invitations, password resets through the normal workflow, session revocation
and audit history for school-scoped admins. The `users:manage` permission exists in the matrix
(Organization Admin only) but had no endpoints. An organization that loses its last Organization
Admin who can sign in cannot be recovered from the product.

## Decision

1. **Endpoints.** An `admin-user-management` module (HTTP only) serves `/api/v1/admin-users`. The
   accounts stay owned by the auth module (`AdminAccountsService`, `AdminAccountsRepository`).
   Access: role ORGANIZATION_ADMIN **and** `users:manage`. The organization comes from the
   session; other organizations' accounts and non-admin accounts are 404.
2. **Scope.** Only PORTAL_ADMIN and ORGANIZATION_ADMIN accounts. School Admins stay in ADR 0009.
3. **Statuses** are derived: ACTIVE, INVITATION_PENDING (invitation not accepted), INACTIVE
   (`users.status` not ACTIVE). Nothing new is stored.
4. **Invitations** reuse `account_invitations` with `school_id = NULL`, the same token handling
   (only a hash is stored), the same accept endpoint and the same re-send cooldown.
5. **Last Organization Admin rule.** A change that would leave no Organization Admin who can sign
   in (ACTIVE and invitation accepted or absent) is refused with 409 `LAST_ORGANIZATION_ADMIN`.
   Pending invitees do not count — they cannot sign in yet. Every deactivation and role change
   takes `pg_advisory_xact_lock(hashtext('organization-admins:' || organization_id))` before
   counting, so concurrent requests are serialized per organization (READ COMMITTED is enough
   after the lock). Self-deactivation and self-demotion are allowed when another Organization
   Admin can sign in.
6. **Contact details** (email, mobile) are editable only until the invitation is accepted; after
   that the administrator changes them through their own profile. This prevents redirecting
   another admin's password reset to an address the editor controls.
7. **Role changes** do not end sessions: roles and permissions are re-read on every request, so
   the change applies from the next request.
8. **Audit** records every action and every expected refusal (`admin-users.request.rejected` with
   `attempted` and `reason`). Tokens and links are never logged or returned.

## Consequences

- Mobile is required when inviting (the column is NOT NULL and unique).
- An Organization Admin cannot lock the organization out by mistake or by racing a colleague.
- `LAST_ORGANIZATION_ADMIN` is a new error code (409).
- Open questions for the business: whether pending invitees should count, whether self-demotion
  should need a second admin's approval, and whether role changes should end sessions.

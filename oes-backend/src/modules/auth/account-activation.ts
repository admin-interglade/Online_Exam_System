import type { DbExecutor } from '../../database/transaction.js';

/**
 * A student whose account waits for the registration fee becomes ACTIVE once the payments module
 * has recorded the fee as paid (call it in the same transaction). Other statuses (ACTIVE,
 * SUSPENDED, DISABLED) are never changed. Returns the account status after the call.
 */
export async function activateStudentAfterFeePayment(
  db: DbExecutor,
  userId: string,
): Promise<string | null> {
  const updated = await db
    .updateTable('users')
    .set({ status: 'ACTIVE' })
    .where('id', '=', userId)
    .where('status', '=', 'PENDING_PAYMENT')
    .returning('status')
    .executeTakeFirst();
  if (updated) return updated.status;
  const current = await db
    .selectFrom('users')
    .select('status')
    .where('id', '=', userId)
    .executeTakeFirst();
  return current?.status ?? null;
}

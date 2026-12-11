import { type SystemCheckLog, type SystemCheckLogEntry } from '@/types/exam-eligibility';

import { type CheckDetail, type CheckRow } from './types';

const MAX_MESSAGE = 300;
const MAX_DETAILS = 10;
const MAX_DETAIL_TEXT = 100;

/** `CHECK-` and 12 random characters; the server accepts 8 to 64 letters, digits, `-` and `_`. */
export function newCheckSessionId(random: () => Uint8Array = randomBytes): string {
  const hex = Array.from(random(), (byte) => byte.toString(16).padStart(2, '0')).join('');
  return `CHECK-${hex.slice(0, 12).toUpperCase()}`;
}

function randomBytes(): Uint8Array {
  const bytes = new Uint8Array(6);
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(bytes);
  } else {
    // Only an id to group one run: it carries no secret.
    for (let index = 0; index < bytes.length; index += 1) {
      bytes[index] = Math.floor(Math.random() * 256);
    }
  }
  return bytes;
}

/** Keeps only small scalar values, as the server accepts (at most 10, short text, finite numbers). */
export function cleanDetails(
  details: Readonly<Record<string, CheckDetail>> | undefined,
): Record<string, CheckDetail> | undefined {
  if (!details) return undefined;
  const entries = Object.entries(details)
    .filter(([, value]) =>
      typeof value === 'number' ? Number.isFinite(value) : typeof value !== 'undefined',
    )
    .slice(0, MAX_DETAILS)
    .map(([key, value]): [string, CheckDetail] => [
      key,
      typeof value === 'string' ? value.slice(0, MAX_DETAIL_TEXT) : value,
    ]);
  return entries.length === 0 ? undefined : Object.fromEntries(entries);
}

/**
 * The payload for the server: only FINISHED checks (a check that is still running is never sent),
 * one per check, with short messages and small details. Null when there is nothing to send.
 */
export function buildLog(checkSessionId: string, rows: readonly CheckRow[]): SystemCheckLog | null {
  const results: SystemCheckLogEntry[] = [];
  const seen = new Set<string>();
  for (const row of rows) {
    if (row.status === 'CHECKING' || seen.has(row.check)) continue;
    seen.add(row.check);
    const details = cleanDetails(row.details);
    results.push({
      check: row.check,
      status: row.status,
      message: row.message.slice(0, MAX_MESSAGE),
      ...(details ? { details } : {}),
    });
  }
  return results.length === 0 ? null : { checkSessionId, results };
}

import { createHmac, timingSafeEqual } from 'node:crypto';

/**
 * Pure rules of Level 3 (docs/level3-api.md): the shortlist criteria, slot validation, the
 * automatic allocation planner, roll numbers, the admit-card token and the time zone arithmetic.
 * Nothing here touches the database, so every rule is unit tested.
 */

// ==============================================================================================
// Shortlist criteria
// ==============================================================================================

export interface CategoryCutoff {
  readonly categoryId: string;
  readonly minimumScore?: number | undefined;
  readonly maximumRank?: number | undefined;
}

export interface ShortlistCriteria {
  readonly minimumScore?: number | undefined;
  readonly maximumRank?: number | undefined;
  readonly categoryCutoffs?: CategoryCutoff[] | undefined;
}

export interface Level2Candidate {
  readonly qualified: boolean;
  readonly score: number | null;
  readonly rank: number | null;
  readonly categoryId: string | null;
}

/** Drops undefined values and sorts the cut-offs, so equal criteria always compare equal. */
export function normalizeCriteria(criteria: ShortlistCriteria): ShortlistCriteria {
  const cutoffs = [...(criteria.categoryCutoffs ?? [])]
    .map((cutoff) => ({
      categoryId: cutoff.categoryId,
      ...(cutoff.minimumScore !== undefined ? { minimumScore: cutoff.minimumScore } : {}),
      ...(cutoff.maximumRank !== undefined ? { maximumRank: cutoff.maximumRank } : {}),
    }))
    .sort((a, b) => a.categoryId.localeCompare(b.categoryId));
  return {
    ...(criteria.minimumScore !== undefined ? { minimumScore: criteria.minimumScore } : {}),
    ...(criteria.maximumRank !== undefined ? { maximumRank: criteria.maximumRank } : {}),
    ...(cutoffs.length > 0 ? { categoryCutoffs: cutoffs } : {}),
  };
}

export function sameCriteria(a: ShortlistCriteria, b: ShortlistCriteria): boolean {
  return JSON.stringify(normalizeCriteria(a)) === JSON.stringify(normalizeCriteria(b));
}

/**
 * A student is shortlisted when qualified at Level 2 AND every given criterion passes. A
 * category cut-off, when one exists for the student's category, replaces the general score and
 * rank limits for that category. A missing rank never passes a rank limit.
 */
export function isShortlisted(candidate: Level2Candidate, criteria: ShortlistCriteria): boolean {
  if (!candidate.qualified) return false;
  const cutoff = candidate.categoryId
    ? criteria.categoryCutoffs?.find((item) => item.categoryId === candidate.categoryId)
    : undefined;
  const minimumScore = cutoff ? cutoff.minimumScore : criteria.minimumScore;
  const maximumRank = cutoff ? cutoff.maximumRank : criteria.maximumRank;
  if (minimumScore !== undefined && (candidate.score === null || candidate.score < minimumScore)) {
    return false;
  }
  if (maximumRank !== undefined && (candidate.rank === null || candidate.rank > maximumRank)) {
    return false;
  }
  return true;
}

// ==============================================================================================
// Venues and slots
// ==============================================================================================

/** `HH:mm` (or `HH:mm:ss`) to minutes after midnight; NaN when it is not a clock time. */
export function minutesOf(time: string): number {
  const match = /^([01]\d|2[0-3]):([0-5]\d)(?::[0-5]\d)?$/.exec(time);
  return match ? Number(match[1]) * 60 + Number(match[2]) : Number.NaN;
}

export interface SlotTimes {
  readonly reportingTime: string;
  readonly startTime: string;
  readonly endTime: string;
  readonly capacity: number;
}

/** The problems of a slot against its venue's capacity: `{ field, issue }` for the 400 body. */
export function slotProblems(
  slot: SlotTimes,
  venueCapacity: number,
): { field: string; issue: string }[] {
  const problems: { field: string; issue: string }[] = [];
  const reporting = minutesOf(slot.reportingTime);
  const start = minutesOf(slot.startTime);
  const end = minutesOf(slot.endTime);
  if (end <= start)
    problems.push({ field: 'endTime', issue: 'The end time must be after the start time.' });
  if (reporting > start) {
    problems.push({
      field: 'reportingTime',
      issue: 'The reporting time must not be after the exam start time.',
    });
  }
  if (slot.capacity > venueCapacity) {
    problems.push({
      field: 'capacity',
      issue: 'The slot capacity cannot exceed the venue capacity.',
    });
  }
  return problems;
}

/** Two slots of the same venue and date overlap when their exam windows intersect. */
export function slotsOverlap(
  a: { examDate: string; startTime: string; endTime: string },
  b: { examDate: string; startTime: string; endTime: string },
): boolean {
  if (a.examDate !== b.examDate) return false;
  return (
    minutesOf(a.startTime) < minutesOf(b.endTime) && minutesOf(b.startTime) < minutesOf(a.endTime)
  );
}

export function formatRollNumber(sequence: number): string {
  return `L3-${String(sequence).padStart(5, '0')}`;
}

/** Unique across exams: the roll number restarts for every exam, so the exam's id leads. */
export function admitCardNumber(examId: string, rollNumber: string, version: number): string {
  return `ADM-${examId.replace(/-/g, '').slice(0, 6).toUpperCase()}-${rollNumber}-${String(version)}`;
}

// ==============================================================================================
// Automatic allocation
// ==============================================================================================

export const ALLOCATION_STRATEGIES = ['LOCATION', 'SCHOOL', 'CAPACITY', 'BALANCED'] as const;
export type AllocationStrategy = (typeof ALLOCATION_STRATEGIES)[number];

export interface PlanSlot {
  readonly slotId: string;
  readonly venueId: string;
  readonly venueCity: string;
  readonly venueState: string;
  readonly examDate: string;
  readonly startTime: string;
  readonly venueName: string;
  readonly capacity: number;
  /** Allocated so far (the planner is given a live copy and updates it). */
  allocated: number;
  readonly venueCapacity: number;
  venueAllocated: number;
  /** Allocated per school in this slot. */
  readonly schools: Map<string, number>;
}

export interface PlanStudent {
  readonly studentId: string;
  readonly schoolId: string | null;
  readonly city: string | null;
  readonly state: string | null;
  readonly address: string | null;
}

const lower = (value: string | null | undefined) => (value ?? '').trim().toLowerCase();

export function hasRoom(slot: PlanSlot): boolean {
  return slot.allocated < slot.capacity && slot.venueAllocated < slot.venueCapacity;
}

/** How well a venue's location matches the student: 2 same city, 1 same state, 0 none. */
export function locationMatch(student: PlanStudent, slot: PlanSlot): 0 | 1 | 2 {
  const city = lower(student.city);
  const state = lower(student.state);
  const address = lower(student.address);
  const venueCity = lower(slot.venueCity);
  const venueState = lower(slot.venueState);
  if (venueCity && (city === venueCity || (city === '' && address.includes(venueCity)))) return 2;
  if (venueState && (state === venueState || (state === '' && address.includes(venueState)))) {
    return 1;
  }
  return 0;
}

const byOrder = (a: PlanSlot, b: PlanSlot) =>
  a.examDate.localeCompare(b.examDate) ||
  a.startTime.localeCompare(b.startTime) ||
  a.venueName.localeCompare(b.venueName) ||
  a.slotId.localeCompare(b.slotId);

/**
 * The slots to try for one student, best first, among those with room. LOCATION only offers
 * venues in the student's city, then state (never a far-away venue: the student stays pending
 * for a manual decision). SCHOOL keeps a school's students together. CAPACITY fills slots in
 * order. BALANCED spreads students over the least filled slots.
 */
export function candidateSlots(
  strategy: AllocationStrategy,
  student: PlanStudent,
  slots: readonly PlanSlot[],
): PlanSlot[] {
  const open = slots.filter(hasRoom);
  switch (strategy) {
    case 'LOCATION':
      return open
        .map((slot) => ({ slot, match: locationMatch(student, slot) }))
        .filter((item) => item.match > 0)
        .sort(
          (a, b) =>
            b.match - a.match ||
            a.slot.allocated / a.slot.capacity - b.slot.allocated / b.slot.capacity ||
            byOrder(a.slot, b.slot),
        )
        .map((item) => item.slot);
    case 'SCHOOL':
      return [...open].sort((a, b) => {
        const sameA = student.schoolId ? (a.schools.get(student.schoolId) ?? 0) : 0;
        const sameB = student.schoolId ? (b.schools.get(student.schoolId) ?? 0) : 0;
        return (
          sameB - sameA || b.capacity - b.allocated - (a.capacity - a.allocated) || byOrder(a, b)
        );
      });
    case 'CAPACITY':
      return [...open].sort(byOrder);
    case 'BALANCED':
      return [...open].sort(
        (a, b) => a.allocated / a.capacity - b.allocated / b.capacity || byOrder(a, b),
      );
  }
}

// ==============================================================================================
// Admit card token (QR)
// ==============================================================================================

export const TOKEN_VERSION = 'v1';

const b64 = (value: Buffer | string) => Buffer.from(value).toString('base64url');

/** `v1.<payload>.<signature>`: the payload holds ids only, never personal data. */
export function signAdmitCardToken(
  secret: string,
  payload: { admitCardId: string; version: number },
): string {
  const body = b64(JSON.stringify({ c: payload.admitCardId, v: payload.version }));
  const signature = createHmac('sha256', secret).update(`${TOKEN_VERSION}.${body}`).digest();
  return `${TOKEN_VERSION}.${body}.${b64(signature)}`;
}

/** The payload of a genuine token, or null for any malformed or tampered one. */
export function verifyAdmitCardToken(
  secret: string,
  token: string,
): { admitCardId: string; version: number } | null {
  const parts = token.split('.');
  if (parts.length !== 3 || parts[0] !== TOKEN_VERSION) return null;
  const [, body, signature] = parts as [string, string, string];
  const expected = createHmac('sha256', secret).update(`${TOKEN_VERSION}.${body}`).digest();
  const given = Buffer.from(signature, 'base64url');
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  try {
    const parsed = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as {
      c?: unknown;
      v?: unknown;
    };
    if (typeof parsed.c !== 'string' || typeof parsed.v !== 'number') return null;
    return { admitCardId: parsed.c, version: parsed.v };
  } catch {
    return null;
  }
}

// ==============================================================================================
// Time zone arithmetic and verification state
// ==============================================================================================

/** The UTC instant of a local `date` + `HH:mm` in an IANA time zone (DST safe). */
export function zonedInstant(date: string, time: string, timeZone: string): Date {
  const [year, month, day] = date.split('-').map(Number) as [number, number, number];
  const minutes = minutesOf(time);
  const guess = Date.UTC(year, month - 1, day, Math.floor(minutes / 60), minutes % 60);
  const offsetAt = (instant: number) => {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    }).formatToParts(new Date(instant));
    const get = (type: string) => Number(parts.find((part) => part.type === type)?.value);
    const asUtc = Date.UTC(
      get('year'),
      get('month') - 1,
      get('day'),
      get('hour'),
      get('minute'),
      get('second'),
    );
    return asUtc - Math.floor(instant / 1000) * 1000;
  };
  const first = guess - offsetAt(guess);
  return new Date(guess - offsetAt(first));
}

export type VerificationStatus =
  'VALID' | 'CANCELLED' | 'SUPERSEDED' | 'NOT_PUBLISHED' | 'EXPIRED' | 'INVALID';

/** The state of a scanned admit card from the stored card, allocation and the slot's end. */
export function verificationStatus(input: {
  cardStatus: 'GENERATED' | 'PUBLISHED' | 'SUPERSEDED' | 'CANCELLED';
  allocationActive: boolean;
  slotEnd: Date;
  now: Date;
}): VerificationStatus {
  if (input.cardStatus === 'SUPERSEDED') return 'SUPERSEDED';
  if (input.cardStatus === 'CANCELLED' || !input.allocationActive) return 'CANCELLED';
  if (input.cardStatus === 'GENERATED') return 'NOT_PUBLISHED';
  if (input.now.getTime() > input.slotEnd.getTime() + 24 * 3_600_000) return 'EXPIRED';
  return 'VALID';
}

/** Whether `now` is inside the confirmation window (null bounds are open) and before the slot. */
export function confirmationOpen(input: {
  opensAt: Date | null;
  closesAt: Date | null;
  slotStart: Date;
  now: Date;
}): boolean {
  const { opensAt, closesAt, slotStart, now } = input;
  if (opensAt && now < opensAt) return false;
  if (closesAt && now > closesAt) return false;
  return now < slotStart;
}

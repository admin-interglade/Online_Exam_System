import type { Kysely } from 'kysely';

import { ROLES } from '../../common/constants/roles.js';
import { AppError } from '../../common/errors/app-error.js';
import { hasAnyRole, type Principal } from '../../common/security/principal.js';
import { requireTenant } from '../../common/security/tenant.js';
import type { Database } from '../../database/schema.js';
import type { Auditor } from '../../observability/audit/audit-service.js';

import type {
  AssignmentRow,
  EventRow,
  SlotRow,
  StudentRegistrationRow,
} from './exam-scheduling.repository.js';
import {
  derivePhase,
  formatReference,
  type Phase,
  registrationStateOf,
  remainingCapacity,
  slotStatusOf,
} from './exam-scheduling.rules.js';
import type {
  AssignmentItemDto,
  EventDto,
  SlotDto,
  StudentSlotDto,
} from './exam-scheduling.schemas.js';

export interface SchedulingDeps {
  readonly db: Kysely<Database>;
  readonly audit: Auditor;
  /** The organization's time zone (`PUBLIC_SITE_TIME_ZONE`), used in notification texts. */
  readonly timeZone: string;
  readonly now?: () => Date;
}

/** Who is calling, as far as scheduling cares: central admins act on the whole organization. */
export interface Caller {
  readonly userId: string;
  readonly organizationId: string;
  readonly central: boolean;
  /** Set for a school admin: every query is confined to this school. */
  readonly schoolId: string | null;
  readonly canAssign: boolean;
}

export function callerOf(principal: Principal): Caller {
  const tenant = requireTenant(principal);
  const central = hasAnyRole(principal, [ROLES.PORTAL_ADMIN, ROLES.ORGANIZATION_ADMIN]);
  if (!central && !tenant.schoolId && principal.roles.includes(ROLES.SCHOOL_ADMIN)) {
    throw AppError.forbidden(undefined, 'school-admin-without-school');
  }
  return {
    userId: principal.userId,
    organizationId: tenant.organizationId,
    central,
    schoolId: central ? null : (tenant.schoolId ?? null),
    canAssign: principal.permissions.includes('exam-slots:assign'),
  };
}

/** Central admins only (create, edit, schedule, reschedule, cancel, slots, move). */
export function centralOf(principal: Principal): Caller {
  const caller = callerOf(principal);
  if (!caller.central) throw AppError.forbidden(undefined, 'central-admin-required');
  return caller;
}

const toNumber = (value: string) => Number(value);
const iso = (value: Date | null) => (value ? value.toISOString() : null);

export const isLive = (status: string) => status === 'PUBLISHED' || status === 'SCHEDULED';

/** The phase of an event row, from the clock handed in. */
export function phaseOf(
  row: Pick<
    EventRow,
    'status' | 'starts_at' | 'ends_at' | 'registration_opens_at' | 'registration_closes_at'
  >,
  now: Date,
): Phase {
  return derivePhase(row, now);
}

function allowedActions(row: EventRow, phase: Phase, caller: Caller): EventDto['allowedActions'] {
  const draft = row.status === 'DRAFT';
  const live = isLive(row.status);
  const ended = phase === 'COMPLETED' || phase === 'CANCELLED';
  const state = registrationStateOf(row.status, phase);
  return {
    edit: caller.central && (draft || (live && !ended)),
    schedule: caller.central && draft,
    reschedule: caller.central && live && !ended,
    cancel: caller.central && (draft || (live && !ended)),
    manageSlots: caller.central && (draft || (live && !ended)),
    assign:
      caller.canAssign && live && state === 'OPEN' && row.allocation_mode === 'ADMIN_ASSIGNED',
  };
}

/** The part of an event shared by the admin and the student views. */
function eventBase(row: EventRow, now: Date) {
  const phase = phaseOf(row, now);
  return {
    phase,
    base: {
      id: row.id,
      code: row.code,
      name: row.name,
      status: row.status,
      phase,
      registrationState: registrationStateOf(row.status, phase),
      templateVersion:
        row.template_version_id !== null &&
        row.template_id !== null &&
        row.template_version !== null &&
        row.template_name !== null &&
        row.template_type !== null &&
        row.template_status !== null
          ? {
              versionId: row.template_version_id,
              templateId: row.template_id,
              version: row.template_version,
              name: row.template_name,
              templateType: row.template_type,
              status: row.template_status,
            }
          : null,
      category: { id: row.category_id, name: row.category_name },
      level: { id: row.exam_level_id, name: row.level_name, sequence: row.level_sequence },
      startsAt: iso(row.starts_at),
      endsAt: iso(row.ends_at),
      registrationOpensAt: iso(row.registration_opens_at),
      registrationClosesAt: iso(row.registration_closes_at),
      allocationMode: row.allocation_mode,
      durationMinutes: row.duration_minutes,
      totalMarks: toNumber(row.total_marks),
      passMarks: row.pass_marks === null ? null : toNumber(row.pass_marks),
      cancelledAt: iso(row.cancelled_at),
      cancelReason: row.cancel_reason,
      slotCount: toNumber(row.slot_count),
      availableSlotCount: toNumber(row.available_slot_count),
      createdAt: row.created_at.toISOString(),
      updatedAt: row.updated_at.toISOString(),
    },
  };
}

export function toEventDto(row: EventRow, caller: Caller, now: Date): EventDto {
  const { phase, base } = eventBase(row, now);
  return {
    ...base,
    capacity: toNumber(row.capacity),
    registeredCount: toNumber(row.registered_count),
    assignedCount: toNumber(row.assigned_count),
    allowedActions: allowedActions(row, phase, caller),
  };
}

/** The student view: no admin counts and no admin actions. */
export function toStudentEventBase(row: EventRow, now: Date) {
  return eventBase(row, now).base;
}

export function toSlotDto(row: SlotRow): SlotDto {
  const registered = toNumber(row.registered_count);
  return {
    id: row.id,
    eventId: row.exam_id,
    label: row.label,
    startsAt: row.starts_at.toISOString(),
    endsAt: row.ends_at.toISOString(),
    capacity: row.capacity,
    registeredCount: registered,
    remainingCapacity: remainingCapacity(row.status, registered, row.capacity),
    status: slotStatusOf(row.status, registered, row.capacity),
    updatedAt: row.updated_at.toISOString(),
  };
}

export function toStudentSlot(row: SlotRow): StudentSlotDto {
  const { registeredCount: _registered, updatedAt: _updated, ...student } = toSlotDto(row);
  return student;
}

export function toAssignmentItem(row: AssignmentRow): AssignmentItemDto {
  const registered = Number(row.slot_registered ?? 0);
  return {
    registrationId: row.registration_id,
    reference: formatReference(row.registration_id),
    student: { id: row.student_id, fullName: row.full_name, grade: row.grade },
    school: row.school_id && row.school_name ? { id: row.school_id, name: row.school_name } : null,
    status: row.status,
    slot:
      row.slot_id && row.slot_starts_at && row.slot_ends_at && row.slot_status
        ? {
            id: row.slot_id,
            label: row.slot_label,
            startsAt: row.slot_starts_at.toISOString(),
            endsAt: row.slot_ends_at.toISOString(),
            status: slotStatusOf(row.slot_status, registered, row.slot_capacity ?? 0),
          }
        : null,
    assignedAt: iso(row.slot_assigned_at),
    assignedVia: row.slot_assigned_via,
  };
}

/** The student's own slot as shown in their registration. */
export function toStudentRegistration(row: StudentRegistrationRow) {
  const registered = Number(row.slot_registered ?? 0);
  const slot =
    row.slot_id && row.slot_starts_at && row.slot_ends_at && row.slot_status
      ? {
          id: row.slot_id,
          eventId: row.exam_id,
          label: row.slot_label,
          startsAt: row.slot_starts_at.toISOString(),
          endsAt: row.slot_ends_at.toISOString(),
          capacity: row.slot_capacity ?? 0,
          remainingCapacity: remainingCapacity(row.slot_status, registered, row.slot_capacity ?? 0),
          status: slotStatusOf(row.slot_status, registered, row.slot_capacity ?? 0),
        }
      : null;
  return {
    registrationId: row.registration_id,
    reference: formatReference(row.registration_id),
    status: row.status,
    slot,
    assignedAt: iso(row.slot_assigned_at),
  };
}

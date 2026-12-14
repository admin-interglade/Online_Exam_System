import { z } from 'zod';

import { pageMetaSchema, paginationQuerySchema } from '../../common/http/pagination.js';

import { ALLOCATION_STRATEGIES } from './level3.rules.js';
import { SHORTLIST_STATUSES } from './level3.tables.js';

const uuid = z.uuid();
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD.');
const clock = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use HH:mm.');
const text = (max: number) => z.string().trim().min(1).max(max);
const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .transform((value) => (value === '' ? undefined : value));
const reason = z.string().trim().min(3).max(500);

// --- params -----------------------------------------------------------------------------------

export const venueParamsSchema = z.object({ venueId: uuid });
export const slotParamsSchema = z.object({ venueId: uuid, slotId: uuid });
export const allocationParamsSchema = z.object({ allocationId: uuid });
export const admitCardParamsSchema = z.object({ admitCardId: uuid });
export const tokenParamsSchema = z.object({ token: z.string().min(10).max(600) });

// --- shortlist --------------------------------------------------------------------------------

export const criteriaSchema = z
  .strictObject({
    minimumScore: z.number().min(0).max(100_000).optional(),
    maximumRank: z.number().int().min(1).max(10_000_000).optional(),
    categoryCutoffs: z
      .array(
        z.strictObject({
          categoryId: uuid,
          minimumScore: z.number().min(0).max(100_000).optional(),
          maximumRank: z.number().int().min(1).max(10_000_000).optional(),
        }),
      )
      .max(100)
      .optional(),
  })
  .meta({ id: 'Level3ShortlistCriteria' });

const confirmationSchema = z.object({
  opensAt: z.string().nullable(),
  closesAt: z.string().nullable(),
});

export const examQuerySchema = z.object({ examId: uuid });

export const shortlistConfigSchema = z
  .object({
    examId: uuid,
    examName: z.string(),
    level2ExamId: uuid.nullable(),
    level2ExamName: z.string().nullable(),
    level2ResultsPublished: z.boolean(),
    criteria: criteriaSchema,
    criteriaVersion: z.number().int(),
    attendanceConfirmation: confirmationSchema,
    shortlistPublishedAt: z.string().nullable(),
    admitCardsPublishedAt: z.string().nullable(),
  })
  .meta({ id: 'Level3ShortlistConfig' });

export const saveConfigBodySchema = z
  .strictObject({
    examId: uuid,
    level2ExamId: uuid,
    criteria: criteriaSchema,
    attendanceConfirmation: z
      .strictObject({
        opensAt: z.iso.datetime({ offset: true }).nullable().optional(),
        closesAt: z.iso.datetime({ offset: true }).nullable().optional(),
      })
      .optional(),
  })
  .meta({ id: 'SaveLevel3ConfigRequest' });

export const shortlistQuerySchema = paginationQuerySchema.extend({
  examId: uuid,
  search: z.string().trim().max(100).optional(),
  schoolId: uuid.optional(),
  city: z.string().trim().max(100).optional(),
  status: z.enum(SHORTLIST_STATUSES).optional(),
  qualification: z.enum(['QUALIFIED', 'NOT_QUALIFIED']).optional(),
  sort: z.enum(['rank', '-rank', 'score', '-score', 'name']).default('rank'),
});

export const shortlistItemSchema = z.object({
  id: uuid,
  studentId: uuid,
  studentName: z.string(),
  applicationNumber: z.string(),
  schoolId: uuid.nullable(),
  schoolName: z.string().nullable(),
  city: z.string().nullable(),
  level2Score: z.number().nullable(),
  level2Rank: z.number().int().nullable(),
  level2Percentile: z.number().nullable(),
  qualificationStatus: z.enum(['QUALIFIED', 'NOT_QUALIFIED']),
  shortlistStatus: z.enum(SHORTLIST_STATUSES),
  criteriaVersion: z.number().int(),
  allocation: z.object({ allocationId: uuid, rollNumber: z.string() }).nullable(),
});

export const shortlistListSchema = z
  .object({
    summary: z.object({
      level2Candidates: z.number().int(),
      qualified: z.number().int(),
      shortlisted: z.number().int(),
      notShortlisted: z.number().int(),
      pending: z.number().int(),
    }),
    items: z.array(shortlistItemSchema),
    pagination: pageMetaSchema,
  })
  .meta({ id: 'Level3ShortlistList' });

export const generateBodySchema = z
  .strictObject({ level3ExamId: uuid, level2ExamId: uuid, criteria: criteriaSchema })
  .meta({ id: 'GenerateLevel3ShortlistRequest' });

export const generateResultSchema = z.object({
  examId: uuid,
  totalCandidates: z.number().int(),
  qualified: z.number().int(),
  shortlisted: z.number().int(),
  notShortlisted: z.number().int(),
  blockedByAllocation: z.number().int(),
  criteriaVersion: z.number().int(),
  unchanged: z.boolean(),
});

export const examBodySchema = z.strictObject({ examId: uuid });

export const publishResultSchema = z.object({
  examId: uuid,
  notified: z.number().int(),
  publishedAt: z.string(),
});

// --- venues and slots -------------------------------------------------------------------------

const venueFields = {
  name: text(200),
  address: text(500),
  city: text(100),
  state: text(100),
  pincode: z
    .string()
    .trim()
    .regex(/^[A-Za-z0-9 -]{3,10}$/, 'Enter a valid PIN code.'),
  latitude: z.number().min(-90).max(90).nullable().optional(),
  longitude: z.number().min(-180).max(180).nullable().optional(),
  capacity: z.number().int().min(1).max(1_000_000),
  contactPerson: optionalText(150),
  contactNumber: optionalText(30),
  contactEmail: z.union([z.email().max(254), z.literal('')]).optional(),
};

export const createVenueBodySchema = z
  .strictObject({ examId: uuid, ...venueFields })
  .meta({ id: 'CreateLevel3VenueRequest' });

export const updateVenueBodySchema = z
  .strictObject({
    name: venueFields.name.optional(),
    address: venueFields.address.optional(),
    city: venueFields.city.optional(),
    state: venueFields.state.optional(),
    pincode: venueFields.pincode.optional(),
    latitude: venueFields.latitude,
    longitude: venueFields.longitude,
    capacity: venueFields.capacity.optional(),
    contactPerson: venueFields.contactPerson,
    contactNumber: venueFields.contactNumber,
    contactEmail: venueFields.contactEmail,
    status: z.enum(['ACTIVE', 'INACTIVE']).optional(),
    expectedUpdatedAt: z.iso.datetime({ offset: true }).optional(),
  })
  .meta({ id: 'UpdateLevel3VenueRequest' });

export const venueSchema = z
  .object({
    id: uuid,
    examId: uuid,
    name: z.string(),
    address: z.string(),
    city: z.string(),
    state: z.string(),
    pincode: z.string(),
    latitude: z.number().nullable(),
    longitude: z.number().nullable(),
    capacity: z.number().int(),
    contactPerson: z.string().nullable(),
    contactNumber: z.string().nullable(),
    contactEmail: z.string().nullable(),
    status: z.enum(['ACTIVE', 'INACTIVE']),
    allocatedCount: z.number().int(),
    availableCapacity: z.number().int(),
    slotCount: z.number().int(),
    updatedAt: z.string(),
  })
  .meta({ id: 'Level3Venue' });

export const slotBodyFields = {
  examDate: date,
  reportingTime: clock,
  startTime: clock,
  endTime: clock,
  capacity: z.number().int().min(1).max(1_000_000),
};

export const createSlotBodySchema = z
  .strictObject(slotBodyFields)
  .meta({ id: 'CreateLevel3SlotRequest' });

export const updateSlotBodySchema = z
  .strictObject({
    examDate: slotBodyFields.examDate.optional(),
    reportingTime: slotBodyFields.reportingTime.optional(),
    startTime: slotBodyFields.startTime.optional(),
    endTime: slotBodyFields.endTime.optional(),
    capacity: slotBodyFields.capacity.optional(),
    status: z.enum(['ACTIVE', 'INACTIVE']).optional(),
  })
  .meta({ id: 'UpdateLevel3SlotRequest' });

export const slotSchema = z
  .object({
    id: uuid,
    venueId: uuid,
    examDate: z.string(),
    reportingTime: z.string(),
    startTime: z.string(),
    endTime: z.string(),
    capacity: z.number().int(),
    status: z.enum(['ACTIVE', 'INACTIVE']),
    allocatedCount: z.number().int(),
    availableCapacity: z.number().int(),
  })
  .meta({ id: 'Level3Slot' });

export const deletedSchema = z.object({ deleted: z.literal(true) });

// --- allocation -------------------------------------------------------------------------------

export const autoAllocateBodySchema = z
  .strictObject({
    examId: uuid,
    allocationStrategy: z.enum(ALLOCATION_STRATEGIES),
    studentIds: z.array(uuid).max(5_000).default([]),
    venueIds: z.array(uuid).max(500).default([]),
  })
  .meta({ id: 'AutoAllocateLevel3Request' });

export const autoAllocateResultSchema = z.object({
  allocated: z.number().int(),
  pendingAllocation: z.number().int(),
  failed: z.number().int(),
  failures: z.array(z.object({ studentId: uuid, reason: z.string() })),
});

export const manualAllocateBodySchema = z
  .strictObject({ examId: uuid, studentId: uuid, venueId: uuid, slotId: uuid })
  .meta({ id: 'AllocateLevel3Request' });

export const reallocateBodySchema = z
  .strictObject({ venueId: uuid, slotId: uuid, reason })
  .meta({ id: 'ReallocateLevel3Request' });

export const cancelAllocationBodySchema = z
  .strictObject({ reason })
  .meta({ id: 'CancelLevel3AllocationRequest' });

export const allocationQuerySchema = paginationQuerySchema.extend({
  examId: uuid,
  venueId: uuid.optional(),
  slotId: uuid.optional(),
  search: z.string().trim().max(100).optional(),
  attendanceStatus: z.enum(['PENDING', 'CONFIRMED']).optional(),
  admitCardStatus: z.enum(['NONE', 'GENERATED', 'PUBLISHED', 'SUPERSEDED', 'CANCELLED']).optional(),
});

const admitCardStatusSchema = z.enum(['GENERATED', 'PUBLISHED', 'SUPERSEDED', 'CANCELLED']);

export const allocationItemSchema = z
  .object({
    id: uuid,
    studentId: uuid,
    studentName: z.string(),
    schoolName: z.string().nullable(),
    city: z.string().nullable(),
    rollNumber: z.string(),
    venueId: uuid,
    venueName: z.string(),
    examDate: z.string(),
    slotId: uuid,
    startTime: z.string(),
    endTime: z.string(),
    reportingTime: z.string(),
    attendanceStatus: z.enum(['PENDING', 'CONFIRMED']),
    confirmedAt: z.string().nullable(),
    admitCardStatus: admitCardStatusSchema.nullable(),
    allocationStatus: z.enum(['ACTIVE', 'CANCELLED']),
  })
  .meta({ id: 'Level3Allocation' });

export const allocationListSchema = z
  .object({
    items: z.array(allocationItemSchema),
    pagination: pageMetaSchema,
    summary: z.object({
      allocated: z.number().int(),
      unallocated: z.number().int(),
      confirmed: z.number().int(),
    }),
  })
  .meta({ id: 'Level3AllocationList' });

export const historyItemSchema = z.object({
  action: z.enum(['ALLOCATED', 'REALLOCATED', 'CANCELLED']),
  previousVenue: z.string().nullable(),
  previousSlot: z.string().nullable(),
  newVenue: z.string().nullable(),
  newSlot: z.string().nullable(),
  reason: z.string().nullable(),
  changedBy: z.string().nullable(),
  changedAt: z.string(),
});

// --- admit cards ------------------------------------------------------------------------------

export const generateCardsBodySchema = z
  .strictObject({ examId: uuid, allocationIds: z.array(uuid).max(5_000).default([]) })
  .meta({ id: 'GenerateLevel3AdmitCardsRequest' });

export const generateCardsResultSchema = z.object({
  generated: z.number().int(),
  alreadyExisting: z.number().int(),
  skipped: z.array(z.object({ allocationId: uuid, reason: z.string() })),
});

export const publishCardsResultSchema = z.object({
  published: z.number().int(),
  notified: z.number().int(),
  publishedAt: z.string(),
});

export const cardQuerySchema = paginationQuerySchema.extend({
  examId: uuid,
  status: admitCardStatusSchema.optional(),
  search: z.string().trim().max(100).optional(),
});

export const cardItemSchema = z.object({
  id: uuid,
  allocationId: uuid,
  admitCardNumber: z.string(),
  studentName: z.string(),
  rollNumber: z.string(),
  status: admitCardStatusSchema,
  documentVersion: z.number().int(),
  generatedAt: z.string(),
  publishedAt: z.string().nullable(),
});

export const cardListSchema = z
  .object({ items: z.array(cardItemSchema), pagination: pageMetaSchema })
  .meta({ id: 'Level3AdmitCardList' });

export const bulkDownloadBodySchema = z
  .strictObject({ examId: uuid, allocationIds: z.array(uuid).min(1).max(200) })
  .meta({ id: 'BulkDownloadLevel3AdmitCardsRequest' });

// --- student ----------------------------------------------------------------------------------

export const studentAllocationSchema = z
  .object({
    eligible: z.boolean(),
    reason: z
      .enum(['LEVEL_2_NOT_QUALIFIED', 'NOT_SHORTLISTED', 'SHORTLIST_NOT_PUBLISHED', 'NO_EXAM'])
      .optional(),
    shortlisted: z.boolean(),
    shortlistPublished: z.boolean(),
    allocation: z
      .object({
        allocationId: uuid,
        examId: uuid,
        examName: z.string(),
        venueName: z.string(),
        address: z.string(),
        city: z.string(),
        state: z.string(),
        pincode: z.string(),
        examDate: z.string(),
        reportingTime: z.string(),
        startTime: z.string(),
        endTime: z.string(),
        rollNumber: z.string(),
      })
      .nullable(),
    attendanceStatus: z.enum(['PENDING', 'CONFIRMED']).nullable(),
    confirmation: z.object({
      opensAt: z.string().nullable(),
      closesAt: z.string().nullable(),
      open: z.boolean(),
    }),
    admitCardStatus: z.enum(['NOT_AVAILABLE', 'AVAILABLE']),
  })
  .meta({ id: 'Level3StudentAllocation' });

export const confirmBodySchema = z
  .strictObject({ allocationId: uuid, confirmed: z.literal(true) })
  .meta({ id: 'ConfirmLevel3AttendanceRequest' });

export const confirmResultSchema = z.object({
  confirmed: z.literal(true),
  confirmedAt: z.string(),
});

// --- public verification ----------------------------------------------------------------------

export const verifyResultSchema = z
  .object({
    valid: z.boolean(),
    status: z.enum(['VALID', 'CANCELLED', 'SUPERSEDED', 'NOT_PUBLISHED', 'EXPIRED', 'INVALID']),
    studentName: z.string().optional(),
    rollNumber: z.string().optional(),
    examDate: z.string().optional(),
    venue: z.string().optional(),
    slot: z.string().optional(),
  })
  .meta({ id: 'Level3AdmitCardVerification' });

export type Criteria = z.infer<typeof criteriaSchema>;
export type SaveConfigBody = z.infer<typeof saveConfigBodySchema>;
export type ShortlistQuery = z.infer<typeof shortlistQuerySchema>;
export type GenerateBody = z.infer<typeof generateBodySchema>;
export type CreateVenueBody = z.infer<typeof createVenueBodySchema>;
export type UpdateVenueBody = z.infer<typeof updateVenueBodySchema>;
export type CreateSlotBody = z.infer<typeof createSlotBodySchema>;
export type UpdateSlotBody = z.infer<typeof updateSlotBodySchema>;
export type AutoAllocateBody = z.infer<typeof autoAllocateBodySchema>;
export type ManualAllocateBody = z.infer<typeof manualAllocateBodySchema>;
export type ReallocateBody = z.infer<typeof reallocateBodySchema>;
export type AllocationQuery = z.infer<typeof allocationQuerySchema>;
export type GenerateCardsBody = z.infer<typeof generateCardsBodySchema>;
export type CardQuery = z.infer<typeof cardQuerySchema>;

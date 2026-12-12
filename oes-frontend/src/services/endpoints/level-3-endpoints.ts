/**
 * Level 3, the in-person exam (oes-backend docs/level3-api.md). Paths are relative to
 * VITE_API_BASE_URL (`…/api/v1`). The student is the session: no student id is ever sent.
 */
const admin = '/admin/exams/level-3';
const student = '/student/exams/level-3';
const enc = encodeURIComponent;

export const LEVEL_3_ADMIN_ENDPOINTS = {
  shortlistConfig: `${admin}/shortlist/config`,
  shortlist: `${admin}/shortlist`,
  generateShortlist: `${admin}/shortlist/generate`,
  publishShortlist: `${admin}/shortlist/publish`,
  venues: `${admin}/venues`,
  venue: (venueId: string) => `${admin}/venues/${enc(venueId)}`,
  slots: (venueId: string) => `${admin}/venues/${enc(venueId)}/slots`,
  slot: (venueId: string, slotId: string) => `${admin}/venues/${enc(venueId)}/slots/${enc(slotId)}`,
  allocations: `${admin}/allocations`,
  autoAllocate: `${admin}/allocations/auto`,
  allocation: (allocationId: string) => `${admin}/allocations/${enc(allocationId)}`,
  allocationHistory: (allocationId: string) => `${admin}/allocations/${enc(allocationId)}/history`,
  admitCards: `${admin}/admit-cards`,
  generateAdmitCards: `${admin}/admit-cards/generate`,
  publishAdmitCards: `${admin}/admit-cards/publish`,
  admitCard: (admitCardId: string) => `${admin}/admit-cards/${enc(admitCardId)}`,
  bulkDownload: `${admin}/admit-cards/bulk-download`,
} as const;

export const LEVEL_3_STUDENT_ENDPOINTS = {
  allocation: `${student}/allocation`,
  confirmAttendance: `${student}/attendance-confirmation`,
  admitCard: `${student}/admit-card`,
} as const;

export const LEVEL_3_PUBLIC_ENDPOINTS = {
  /** GET, no session. */
  verify: (token: string) => `/exams/level-3/admit-cards/verify/${enc(token)}`,
} as const;

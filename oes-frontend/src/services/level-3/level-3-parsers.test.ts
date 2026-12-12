import { describe, expect, it } from 'vitest';

import {
  parseAdmitCardPage,
  parseAllocationPage,
  parseAutoAllocateResult,
  parseShortlistConfig,
  parseShortlistPage,
  parseSlots,
  parseStudentLevel3,
  parseVenues,
  parseVerification,
} from './level-3-parsers';

const PAGE = { page: 1, pageSize: 10, totalItems: 1, totalPages: 1 };

const VENUE = {
  id: 'v1',
  examId: 'e3',
  name: 'ABC Public School',
  address: 'Main Road',
  city: 'Pune',
  state: 'Maharashtra',
  pincode: '411001',
  capacity: 150,
  status: 'ACTIVE',
  allocatedCount: 10,
  availableCapacity: 140,
  slotCount: 2,
};

const ALLOCATION = {
  id: 'a1',
  studentId: 's1',
  studentName: 'Asha Rao',
  rollNumber: 'L3-00125',
  venueId: 'v1',
  venueName: 'ABC Public School',
  examDate: '2026-12-15',
  slotId: 'sl1',
  startTime: '09:00',
  endTime: '11:00',
  reportingTime: '08:30',
  attendanceStatus: 'PENDING',
  admitCardStatus: null,
};

describe('shortlist', () => {
  it('reads the config and the attendance window', () => {
    const config = parseShortlistConfig({
      data: {
        examId: 'e3',
        examName: 'Level 3 2026',
        level2ExamId: 'e2',
        level2ExamName: 'Level 2 2026',
        level2ResultsPublished: true,
        criteria: { minimumScore: 70, maximumRank: 500 },
        criteriaVersion: 2,
        attendanceConfirmation: { opensAt: '2026-12-01T00:00:00Z', closesAt: null },
        admitCardsPublishedAt: null,
      },
    });
    expect(config.criteria).toEqual({ minimumScore: 70, maximumRank: 500, categoryCutoffs: [] });
    expect(config.attendanceOpensAt).toBe('2026-12-01T00:00:00Z');
    expect(config.level2ResultsPublished).toBe(true);
  });

  it('reads the page with the pagination inside data, and decimal scores', () => {
    const page = parseShortlistPage({
      data: {
        summary: { level2Candidates: 1000, qualified: 400, shortlisted: 300, notShortlisted: 700 },
        items: [
          {
            id: 'sh1',
            studentId: 's1',
            studentName: 'Asha Rao',
            level2Score: 82.5,
            level2Rank: 12,
            level2Percentile: 98.7,
            qualificationStatus: 'QUALIFIED',
            shortlistStatus: 'SHORTLISTED',
            criteriaVersion: 2,
            allocation: { allocationId: 'a1', rollNumber: 'L3-00125' },
          },
        ],
        pagination: PAGE,
      },
    });
    expect(page.items[0]).toMatchObject({ level2Score: 82.5, rollNumber: 'L3-00125' });
    expect(page.summary.shortlisted).toBe(300);
    expect(page.page.totalItems).toBe(1);
  });

  it('rejects an item without a qualification status', () => {
    expect(() =>
      parseShortlistPage({
        data: {
          summary: { level2Candidates: 0, qualified: 0, shortlisted: 0, notShortlisted: 0 },
          items: [{ id: 'sh1', studentId: 's1', studentName: 'A' }],
          pagination: PAGE,
        },
      }),
    ).toThrow();
  });
});

describe('venues and slots', () => {
  it('reads venues from a bare list', () => {
    expect(parseVenues({ data: [VENUE] })[0]).toMatchObject({
      name: 'ABC Public School',
      capacity: 150,
    });
  });

  it('drops seconds from slot times', () => {
    const [slot] = parseSlots({
      data: [
        {
          id: 'sl1',
          venueId: 'v1',
          examDate: '2026-12-15',
          reportingTime: '08:30:00',
          startTime: '09:00:00',
          endTime: '11:00:00',
          capacity: 75,
          status: 'ACTIVE',
          allocatedCount: 5,
          availableCapacity: 70,
        },
      ],
    });
    expect(slot).toMatchObject({ reportingTime: '08:30', startTime: '09:00', endTime: '11:00' });
  });

  it('rejects a venue with an unknown status', () => {
    expect(() => parseVenues({ data: [{ ...VENUE, status: 'GONE' }] })).toThrow();
  });
});

describe('allocations and admit cards', () => {
  it('reads the allocation page with its summary', () => {
    const page = parseAllocationPage({
      data: {
        items: [ALLOCATION],
        summary: { allocated: 280, unallocated: 20, confirmed: 100 },
        pagination: PAGE,
      },
    });
    expect(page.items[0]?.allocationStatus).toBe('ACTIVE');
    expect(page.summary.confirmed).toBe(100);
  });

  it('reads the automatic allocation result', () => {
    expect(
      parseAutoAllocateResult({ data: { allocated: 280, pendingAllocation: 20, failed: 0 } }),
    ).toEqual({ allocated: 280, pendingAllocation: 20, failed: 0, failures: [] });
  });

  it('reads admit cards', () => {
    const page = parseAdmitCardPage({
      data: {
        items: [
          {
            id: 'c1',
            allocationId: 'a1',
            admitCardNumber: 'AC-1',
            studentName: 'Asha Rao',
            rollNumber: 'L3-00125',
            status: 'PUBLISHED',
            documentVersion: 2,
            generatedAt: '2026-12-10T10:00:00Z',
            publishedAt: null,
          },
        ],
        pagination: PAGE,
      },
    });
    expect(page.items[0]).toMatchObject({ status: 'PUBLISHED', documentVersion: 2 });
  });
});

describe('student and verification', () => {
  it('reads an allocation and card availability', () => {
    const data = parseStudentLevel3({
      data: {
        eligible: true,
        shortlisted: true,
        allocation: {
          allocationId: 'a1',
          venueName: 'ABC Public School',
          address: 'Main Road, Pune',
          examDate: '2026-12-15',
          reportingTime: '08:30',
          startTime: '09:00',
          endTime: '11:00',
          rollNumber: 'L3-00125',
        },
        attendanceStatus: 'PENDING',
        confirmation: { opensAt: null, closesAt: null, open: true },
        admitCardStatus: 'AVAILABLE',
      },
    });
    expect(data.allocation?.rollNumber).toBe('L3-00125');
    expect(data.admitCardAvailable).toBe(true);
    expect(data.confirmation?.open).toBe(true);
  });

  it('keeps a reason from a newer backend as OTHER', () => {
    const data = parseStudentLevel3({
      data: { eligible: false, reason: 'SOMETHING_NEW', allocation: null },
    });
    expect(data).toMatchObject({ eligible: false, reason: 'OTHER', allocation: null });
  });

  it('reads an invalid verification without personal data', () => {
    expect(parseVerification({ data: { valid: false, status: 'INVALID' } })).toMatchObject({
      valid: false,
      status: 'INVALID',
      studentName: null,
    });
  });
});

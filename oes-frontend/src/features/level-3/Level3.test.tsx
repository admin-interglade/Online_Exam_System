import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { App } from '@/app/App';
import { queryClient } from '@/app/providers/app-services';
import { AppProviders } from '@/app/providers/AppProviders';
import { router } from '@/app/routes/router';
import { ApiError } from '@/services/api/api-error';
import { examSchedulingService } from '@/services/exam-scheduling/exam-scheduling-service';
import { level3AdminService } from '@/services/level-3/level-3-service';
import { store } from '@/store';
import { sessionCleared, sessionEstablished } from '@/store/slices/auth-slice';
import {
  type AdmitCardPage,
  type AllocationPage,
  type ShortlistConfig,
  type ShortlistPage,
  type Venue,
} from '@/types/level-3';

import { LEVEL_3_PATHS } from './access';

vi.setConfig({ testTimeout: 30_000 });

const EXAM_ID = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const PAGE = { page: 1, pageSize: 10, totalItems: 1, totalPages: 1 };

const CONFIG: ShortlistConfig = {
  examId: EXAM_ID,
  examName: 'Level 3 2026',
  level2ExamId: 'e2',
  level2ExamName: 'Level 2 2026',
  level2ResultsPublished: true,
  criteria: { minimumScore: 70, maximumRank: 500, categoryCutoffs: [] },
  criteriaVersion: 1,
  attendanceOpensAt: null,
  attendanceClosesAt: null,
  admitCardsPublishedAt: null,
  shortlistPublishedAt: null,
};

const SHORTLIST: ShortlistPage = {
  summary: {
    level2Candidates: 1000,
    qualified: 400,
    shortlisted: 300,
    notShortlisted: 700,
    pending: 0,
  },
  items: [
    {
      id: 'sh1',
      studentId: 's1',
      studentName: 'Asha Rao',
      applicationNumber: 'APP-1',
      schoolName: 'Green School',
      city: 'Pune',
      level2Score: 82.5,
      level2Rank: 12,
      level2Percentile: 98,
      qualificationStatus: 'QUALIFIED',
      shortlistStatus: 'SHORTLISTED',
      criteriaVersion: 1,
      rollNumber: null,
    },
  ],
  page: PAGE,
};

const VENUE: Venue = {
  id: 'v1',
  examId: EXAM_ID,
  name: 'ABC Public School',
  address: 'Main Road',
  city: 'Pune',
  state: 'Maharashtra',
  pincode: '411001',
  latitude: null,
  longitude: null,
  capacity: 150,
  contactPerson: null,
  contactNumber: null,
  contactEmail: null,
  status: 'ACTIVE',
  allocatedCount: 10,
  availableCapacity: 140,
  slotCount: 2,
  updatedAt: '2026-12-01T00:00:00.000Z',
};

const ALLOCATIONS: AllocationPage = {
  items: [
    {
      id: 'a1',
      studentId: 's1',
      studentName: 'Asha Rao',
      schoolName: 'Green School',
      city: 'Pune',
      rollNumber: 'L3-00125',
      venueId: 'v1',
      venueName: 'ABC Public School',
      examDate: '2026-12-15',
      slotId: 'sl1',
      startTime: '09:00',
      endTime: '11:00',
      reportingTime: '08:30',
      attendanceStatus: 'PENDING',
      confirmedAt: null,
      admitCardStatus: null,
      allocationStatus: 'ACTIVE',
    },
  ],
  summary: { allocated: 280, unallocated: 20, confirmed: 100 },
  page: PAGE,
};

const CARDS: AdmitCardPage = {
  items: [
    {
      id: 'c1',
      allocationId: 'a1',
      admitCardNumber: 'AC-0001',
      studentName: 'Asha Rao',
      rollNumber: 'L3-00125',
      status: 'GENERATED',
      documentVersion: 1,
      generatedAt: '2026-12-10T10:00:00.000Z',
      publishedAt: null,
    },
  ],
  page: PAGE,
};

function signIn(permissions: string[] = ['exams:read', 'exams:manage']) {
  store.dispatch(
    sessionEstablished({
      id: 'admin-1',
      displayName: 'Org Admin',
      roles: ['ORGANIZATION_ADMIN'],
      permissions,
      dashboard: 'ORGANIZATION_ADMIN',
    }),
  );
}

async function open(tab?: string) {
  await act(() => router.navigate(LEVEL_3_PATHS.admin(EXAM_ID)));
  render(
    <AppProviders>
      <App />
    </AppProviders>,
  );
  await screen.findByRole('tab', { name: 'Shortlist' });
  if (tab) await userEvent.setup().click(screen.getByRole('tab', { name: tab }));
}

beforeEach(() => {
  queryClient.clear();
  signIn();
  const gone = () => Promise.reject(new ApiError('notFound', { status: 404 }));
  vi.spyOn(examSchedulingService, 'fetchEvent').mockImplementation(gone);
  vi.spyOn(examSchedulingService, 'fetchOptions').mockImplementation(gone);
  vi.spyOn(level3AdminService, 'fetchConfig').mockResolvedValue(CONFIG);
  vi.spyOn(level3AdminService, 'fetchShortlist').mockResolvedValue(SHORTLIST);
  vi.spyOn(level3AdminService, 'fetchVenues').mockResolvedValue([VENUE]);
  vi.spyOn(level3AdminService, 'fetchSlots').mockResolvedValue([]);
  vi.spyOn(level3AdminService, 'fetchAllocations').mockResolvedValue(ALLOCATIONS);
  vi.spyOn(level3AdminService, 'fetchAdmitCards').mockResolvedValue(CARDS);
});

afterEach(() => {
  vi.restoreAllMocks();
  store.dispatch(sessionCleared());
});

describe('shortlist', () => {
  it('shows the saved criteria, the server summary and the candidates', async () => {
    await open();
    expect(await screen.findByText('Asha Rao')).toBeInTheDocument();
    const row = screen.getByText('Asha Rao').closest('tr') as HTMLElement;
    expect(row).toHaveTextContent('Green School');
    expect(row).toHaveTextContent('82.5');
    expect(row).toHaveTextContent('Shortlisted');
    expect(screen.getByLabelText('Minimum Level 2 score')).toHaveValue(70);
    expect(screen.getByLabelText('Maximum rank')).toHaveValue(500);
    expect(screen.getByText('1000')).toBeInTheDocument();
    expect(screen.getByText('300')).toBeInTheDocument();
  });

  it('sends the criteria to the server to generate the shortlist', async () => {
    const generate = vi.spyOn(level3AdminService, 'generateShortlist').mockResolvedValue({
      totalCandidates: 1000,
      qualified: 400,
      shortlisted: 300,
      notShortlisted: 700,
      blockedByAllocation: 0,
      criteriaVersion: 2,
      unchanged: false,
    });
    const user = userEvent.setup();
    await open();
    await user.click(await screen.findByRole('button', { name: 'Generate shortlist' }));
    await waitFor(() => {
      expect(generate).toHaveBeenCalledWith({
        level3ExamId: EXAM_ID,
        level2ExamId: 'e2',
        criteria: { minimumScore: 70, maximumRank: 500, categoryCutoffs: [] },
      });
    });
    expect(await screen.findByText(/300 of 1000 candidates were shortlisted/)).toBeInTheDocument();
  });

  it('explains when the Level 2 results are not published', async () => {
    vi.spyOn(level3AdminService, 'generateShortlist').mockRejectedValue(
      new ApiError('conflict', { status: 409, code: 'LEVEL2_NOT_PUBLISHED' }),
    );
    const user = userEvent.setup();
    await open();
    await user.click(await screen.findByRole('button', { name: 'Generate shortlist' }));
    expect(await screen.findByText('Level 2 results are not published')).toBeInTheDocument();
  });

  it('rejects an invalid cut-off before calling the server', async () => {
    const generate = vi.spyOn(level3AdminService, 'generateShortlist');
    const user = userEvent.setup();
    await open();
    const rank = await screen.findByLabelText('Maximum rank');
    await user.clear(rank);
    await user.type(rank, '0');
    await user.click(screen.getByRole('button', { name: 'Generate shortlist' }));
    expect(await screen.findByText('Enter a whole number of 1 or more.')).toBeInTheDocument();
    expect(generate).not.toHaveBeenCalled();
  });

  it('is view only without the permission to manage exams', async () => {
    store.dispatch(sessionCleared());
    signIn(['exams:read']);
    await open();
    await screen.findByText('Asha Rao');
    expect(screen.queryByRole('button', { name: 'Generate shortlist' })).not.toBeInTheDocument();
    expect(screen.getByText('View only')).toBeInTheDocument();
  });
});

describe('venues', () => {
  it('lists venues with capacity and allocated students', async () => {
    await open('Venues and slots');
    const row = (await screen.findByText('ABC Public School')).closest('tr') as HTMLElement;
    expect(row).toHaveTextContent('150');
    expect(row).toHaveTextContent('140');
    expect(row).toHaveTextContent('Active');
  });

  it('validates and then creates a venue', async () => {
    const create = vi.spyOn(level3AdminService, 'createVenue').mockResolvedValue(VENUE);
    const user = userEvent.setup();
    await open('Venues and slots');
    await user.click(await screen.findByRole('button', { name: 'Add venue' }));
    const dialog = within(await screen.findByRole('dialog'));
    await user.click(dialog.getByRole('button', { name: 'Create venue' }));
    expect(await dialog.findAllByText('Required.')).not.toHaveLength(0);
    expect(create).not.toHaveBeenCalled();

    await user.type(dialog.getByLabelText(/Venue name/), 'City Hall');
    await user.type(dialog.getByLabelText(/Address/), 'Station Road');
    await user.type(dialog.getByLabelText(/City/), 'Pune');
    await user.type(dialog.getByLabelText(/State/), 'Maharashtra');
    await user.type(dialog.getByLabelText(/PIN code/), '411001');
    await user.type(dialog.getByLabelText(/Total capacity/), '80');
    await user.click(dialog.getByRole('button', { name: 'Create venue' }));
    await waitFor(() => {
      expect(create).toHaveBeenCalledWith(
        EXAM_ID,
        expect.objectContaining({ name: 'City Hall', pincode: '411001', capacity: 80 }),
      );
    });
  });

  it('explains why a venue with students cannot be deleted', async () => {
    vi.spyOn(level3AdminService, 'deleteVenue').mockRejectedValue(
      new ApiError('conflict', { status: 409, code: 'VENUE_HAS_ALLOCATIONS' }),
    );
    const user = userEvent.setup();
    await open('Venues and slots');
    await screen.findByText('ABC Public School');
    await user.click(screen.getByRole('button', { name: /Actions for ABC Public School/ }));
    await user.click(await screen.findByRole('menuitem', { name: 'Delete venue' }));
    expect(await screen.findByText('The venue has students')).toBeInTheDocument();
  });
});

describe('allocations', () => {
  it('lists allocations with roll number, slot and attendance', async () => {
    await open('Allocations');
    const row = (await screen.findByText('L3-00125')).closest('tr') as HTMLElement;
    expect(row).toHaveTextContent('Asha Rao');
    expect(row).toHaveTextContent('15 Dec 2026');
    expect(row).toHaveTextContent('9:00 AM – 11:00 AM');
    expect(row).toHaveTextContent('Not confirmed');
    expect(screen.getByText('280')).toBeInTheDocument();
  });

  it('runs the automatic allocation and shows the result', async () => {
    const auto = vi
      .spyOn(level3AdminService, 'autoAllocate')
      .mockResolvedValue({ allocated: 280, pendingAllocation: 20, failed: 0, failures: [] });
    const user = userEvent.setup();
    await open('Allocations');
    await user.click(await screen.findByRole('button', { name: 'Allocate automatically' }));
    const dialog = within(await screen.findByRole('dialog'));
    await user.click(dialog.getByRole('button', { name: 'Allocate students' }));
    await waitFor(() => {
      expect(auto).toHaveBeenCalledWith({
        examId: EXAM_ID,
        allocationStrategy: 'LOCATION',
        studentIds: [],
        venueIds: [],
      });
    });
    expect(await dialog.findByText(/280 allocated, 20 still waiting/)).toBeInTheDocument();
  });

  it('asks for a reason before cancelling an allocation', async () => {
    const cancel = vi.spyOn(level3AdminService, 'cancelAllocation').mockResolvedValue();
    const user = userEvent.setup();
    await open('Allocations');
    await screen.findByText('L3-00125');
    await user.click(screen.getByRole('button', { name: /Actions for Asha Rao/ }));
    await user.click(await screen.findByRole('menuitem', { name: 'Cancel allocation' }));
    const dialog = within(await screen.findByRole('dialog'));
    await user.click(dialog.getByRole('button', { name: 'Cancel allocation' }));
    expect(await dialog.findByText('Enter at least 3 characters.')).toBeInTheDocument();
    expect(cancel).not.toHaveBeenCalled();
    await user.type(dialog.getByLabelText(/Reason/), 'Student withdrew');
    await user.click(dialog.getByRole('button', { name: 'Cancel allocation' }));
    await waitFor(() => {
      expect(cancel).toHaveBeenCalledWith('a1', 'Student withdrew');
    });
  });
});

describe('admit cards', () => {
  it('lists cards and generates them for every allocation', async () => {
    const generate = vi
      .spyOn(level3AdminService, 'generateAdmitCards')
      .mockResolvedValue({ generated: 280, alreadyExisting: 0, skipped: [] });
    const user = userEvent.setup();
    await open('Admit cards');
    const row = (await screen.findByText('AC-0001')).closest('tr') as HTMLElement;
    expect(row).toHaveTextContent('Generated');
    await user.click(screen.getByRole('button', { name: 'Generate admit cards' }));
    await waitFor(() => {
      expect(generate).toHaveBeenCalledWith(EXAM_ID, []);
    });
    expect(await screen.findByText(/280 admit cards generated/)).toBeInTheDocument();
  });

  it('publishes the cards', async () => {
    const publish = vi
      .spyOn(level3AdminService, 'publishAdmitCards')
      .mockResolvedValue({ published: 280, notified: 280, publishedAt: '2026-12-11T10:00:00Z' });
    const user = userEvent.setup();
    await open('Admit cards');
    await user.click(await screen.findByRole('button', { name: 'Publish admit cards' }));
    await waitFor(() => {
      expect(publish).toHaveBeenCalledWith(EXAM_ID);
    });
    expect(await screen.findByText(/280 admit cards published/)).toBeInTheDocument();
  });
});

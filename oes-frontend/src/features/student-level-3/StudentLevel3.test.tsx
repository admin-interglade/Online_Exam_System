import { MemoryRouter } from 'react-router';
import { QueryClientProvider } from '@tanstack/react-query';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { App } from '@/app/App';
import { queryClient } from '@/app/providers/app-services';
import { AppProviders } from '@/app/providers/AppProviders';
import { router } from '@/app/routes/router';
import { LevelThreeCard } from '@/features/dashboards/student/widgets/LevelThreeCard';
import { LEVEL_3_PATHS } from '@/features/level-3/access';
import { ApiError } from '@/services/api/api-error';
import {
  admitCardVerificationService,
  level3StudentService,
} from '@/services/level-3/level-3-service';
import { store } from '@/store';
import { sessionCleared, sessionEstablished } from '@/store/slices/auth-slice';
import { type AdmitCardVerification, type StudentLevel3 } from '@/types/level-3';

vi.setConfig({ testTimeout: 30_000 });

const ALLOCATED: StudentLevel3 = {
  eligible: true,
  shortlisted: true,
  reason: null,
  allocation: {
    allocationId: 'a1',
    examId: 'e3',
    examName: 'Level 3 2026',
    venueName: 'ABC Public School',
    address: 'Main Road',
    city: 'Pune',
    state: 'Maharashtra',
    pincode: '411001',
    examDate: '2026-12-15',
    reportingTime: '08:30',
    startTime: '09:00',
    endTime: '11:00',
    rollNumber: 'L3-00125',
  },
  attendanceStatus: 'PENDING',
  confirmation: { opensAt: null, closesAt: null, open: true },
  admitCardAvailable: false,
};

function signIn() {
  store.dispatch(
    sessionEstablished({
      id: 'student-1',
      displayName: 'Aniket',
      roles: ['STUDENT'],
      permissions: ['exams:read', 'attempts:take'],
      dashboard: 'STUDENT',
    }),
  );
}

async function open(path: string) {
  await act(() => router.navigate(path));
  render(
    <AppProviders>
      <App />
    </AppProviders>,
  );
}

beforeEach(() => {
  queryClient.clear();
  signIn();
  vi.spyOn(level3StudentService, 'fetchAllocation').mockResolvedValue(ALLOCATED);
});

afterEach(() => {
  vi.restoreAllMocks();
  store.dispatch(sessionCleared());
});

describe('student Level 3 page', () => {
  it('shows the venue, the slot and the roll number', async () => {
    await open(LEVEL_3_PATHS.student);
    expect(await screen.findByText('ABC Public School')).toBeInTheDocument();
    expect(screen.getByText(/Main Road, Pune, Maharashtra, 411001/)).toBeInTheDocument();
    expect(screen.getByText('15 Dec 2026')).toBeInTheDocument();
    expect(screen.getByText('8:30 AM')).toBeInTheDocument();
    expect(screen.getByText('9:00 AM – 11:00 AM')).toBeInTheDocument();
    expect(screen.getByText(/Your roll number is L3-00125/)).toBeInTheDocument();
  });

  it('confirms attendance for the allocation', async () => {
    const confirm = vi
      .spyOn(level3StudentService, 'confirmAttendance')
      .mockResolvedValue({ confirmed: true, confirmedAt: '2026-12-10T10:00:00.000Z' });
    const user = userEvent.setup();
    await open(LEVEL_3_PATHS.student);
    await user.click(await screen.findByRole('button', { name: 'Confirm attendance' }));
    await waitFor(() => {
      expect(confirm).toHaveBeenCalledWith('a1');
    });
  });

  it('keeps the admit card disabled until the server says it is available', async () => {
    await open(LEVEL_3_PATHS.student);
    expect(await screen.findByRole('button', { name: 'Download admit card' })).toBeDisabled();
    expect(screen.getByText(/Confirm your attendance/)).toBeInTheDocument();
  });

  it('downloads the admit card as a PDF when it is available', async () => {
    vi.spyOn(level3StudentService, 'fetchAllocation').mockResolvedValue({
      ...ALLOCATED,
      attendanceStatus: 'CONFIRMED',
      admitCardAvailable: true,
    });
    const download = vi
      .spyOn(level3StudentService, 'downloadAdmitCard')
      .mockResolvedValue(new Blob(['%PDF'], { type: 'application/pdf' }));
    const createUrl = vi.fn(() => 'blob:card');
    vi.stubGlobal(
      'URL',
      Object.assign(URL, { createObjectURL: createUrl, revokeObjectURL: vi.fn() }),
    );
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
    const user = userEvent.setup();
    await open(LEVEL_3_PATHS.student);
    const button = await screen.findByRole('button', { name: 'Download admit card' });
    await waitFor(() => {
      expect(button).toBeEnabled();
    });
    await user.click(button);
    await waitFor(() => {
      expect(download).toHaveBeenCalled();
    });
    expect(createUrl).toHaveBeenCalled();
  });

  it('explains a refused download', async () => {
    vi.spyOn(level3StudentService, 'fetchAllocation').mockResolvedValue({
      ...ALLOCATED,
      admitCardAvailable: true,
    });
    vi.spyOn(level3StudentService, 'downloadAdmitCard').mockRejectedValue(
      new ApiError('conflict', { status: 409 }),
    );
    const user = userEvent.setup();
    await open(LEVEL_3_PATHS.student);
    await user.click(await screen.findByRole('button', { name: 'Download admit card' }));
    expect(await screen.findByText('The admit card is not available yet')).toBeInTheDocument();
  });

  it('tells a student who was not shortlisted why', async () => {
    vi.spyOn(level3StudentService, 'fetchAllocation').mockResolvedValue({
      eligible: false,
      shortlisted: false,
      reason: 'NOT_SHORTLISTED',
      allocation: null,
      attendanceStatus: null,
      confirmation: null,
      admitCardAvailable: false,
    });
    await open(LEVEL_3_PATHS.student);
    expect(await screen.findByText('Level 3 is not available')).toBeInTheDocument();
    expect(screen.getByText(/not shortlisted/)).toBeInTheDocument();
  });
});

describe('dashboard card', () => {
  const renderCard = () =>
    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter>
          <LevelThreeCard />
        </MemoryRouter>
      </QueryClientProvider>,
    );

  it('shows the venue to an allocated student', async () => {
    renderCard();
    expect(await screen.findByText('You are shortlisted for Level 3')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /View venue and admit card/ })).toHaveAttribute(
      'href',
      LEVEL_3_PATHS.student,
    );
  });

  it('shows nothing to a student who is not eligible', async () => {
    const spy = vi.spyOn(level3StudentService, 'fetchAllocation').mockResolvedValue({
      ...ALLOCATED,
      eligible: false,
      allocation: null,
    });
    const { container } = renderCard();
    await waitFor(() => {
      expect(spy).toHaveBeenCalled();
    });
    expect(container).toBeEmptyDOMElement();
  });
});

describe('public admit card verification', () => {
  const verify = (result: AdmitCardVerification) =>
    vi.spyOn(admitCardVerificationService, 'verify').mockResolvedValue(result);

  beforeEach(() => {
    store.dispatch(sessionCleared());
  });

  it('shows the minimum details of a valid card, without a session', async () => {
    const spy = verify({
      valid: true,
      status: 'VALID',
      studentName: 'Asha Rao',
      rollNumber: 'L3-00125',
      examDate: '2026-12-15',
      venue: 'ABC Public School',
      slot: '09:00 - 11:00',
    });
    await open(LEVEL_3_PATHS.verify('token-1'));
    expect(await screen.findByText('Valid admit card')).toBeInTheDocument();
    expect(spy).toHaveBeenCalledWith('token-1', expect.anything());
    expect(screen.getByText('Asha Rao')).toBeInTheDocument();
    expect(screen.getByText('L3-00125')).toBeInTheDocument();
    expect(screen.getByText('09:00 - 11:00')).toBeInTheDocument();
  });

  it('rejects a cancelled card and a forged code', async () => {
    verify({
      valid: false,
      status: 'CANCELLED',
      studentName: null,
      rollNumber: null,
      examDate: null,
      venue: null,
      slot: null,
    });
    await open(LEVEL_3_PATHS.verify('token-2'));
    expect(await screen.findByText('Not a valid admit card')).toBeInTheDocument();
    expect(screen.getByText(/was cancelled/)).toBeInTheDocument();
  });
});

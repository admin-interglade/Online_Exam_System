import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, type MockInstance, vi } from 'vitest';

import { App } from '@/app/App';
import { queryClient } from '@/app/providers/app-services';
import { AppProviders } from '@/app/providers/AppProviders';
import { router } from '@/app/routes/router';
import { ApiError } from '@/services/api/api-error';
import { level3AdminService } from '@/services/level-3/level-3-service';
import {
  certificateVerificationService,
  level3ResultsService,
  studentLevel3ResultsService,
} from '@/services/level3-results/level3-results-service';
import { store } from '@/store';
import { sessionCleared, sessionEstablished } from '@/store/slices/auth-slice';
import {
  type AttendancePage,
  type AttendanceRow,
  type RankingPage,
  type ResultPage,
  type ResultRow,
} from '@/types/level3-results';

import { LEVEL_3_RESULTS_PATHS } from './access';
import { ScannerDialog } from './components/ScannerDialog';

vi.setConfig({ testTimeout: 30_000 });

const EXAM_ID = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const PAGE = { page: 1, pageSize: 10, totalItems: 1, totalPages: 1 };

const attendanceRow = (overrides: Partial<AttendanceRow> = {}): AttendanceRow => ({
  allocationId: 'al-1',
  studentId: 'st-1',
  rollNumber: 'L3-00125',
  studentName: 'Asha Rao',
  applicationNumber: null,
  schoolName: 'ABC School',
  venueName: 'ABC Public School',
  examDate: '2026-12-15',
  slotId: 'sl-1',
  startTime: '09:00',
  endTime: '11:00',
  attendanceStatus: 'PENDING',
  checkInTime: null,
  method: null,
  finalized: false,
  ...overrides,
});

const resultRow = (overrides: Partial<ResultRow> = {}): ResultRow => ({
  studentId: 'st-1',
  rollNumber: 'L3-00125',
  studentName: 'Asha Rao',
  schoolName: 'ABC School',
  attendanceStatus: 'PRESENT',
  maximumMarks: 100,
  score: null,
  percentage: null,
  resultStatus: 'PENDING',
  resultId: null,
  version: null,
  remarks: null,
  ...overrides,
});

const attendancePage = (items: AttendanceRow[]): AttendancePage => ({ items, page: PAGE });
const resultPage = (
  items: ResultRow[],
  rankingStatus: ResultPage['summary']['rankingStatus'] = 'NOT_CALCULATED',
): ResultPage => ({
  items,
  page: PAGE,
  summary: { eligible: 1, entered: 0, pending: 1, finalized: 0, published: 0, rankingStatus },
});
const rankingPage = (status: RankingPage['summary']['status']): RankingPage => ({
  items: [
    {
      rank: 1,
      categoryRank: 1,
      schoolRank: 1,
      studentId: 'st-1',
      studentName: 'Asha Rao',
      rollNumber: 'L3-00125',
      schoolName: 'ABC School',
      category: 'Junior',
      score: 92,
      maximumMarks: 100,
      percentage: 92,
      result: 'QUALIFIED',
      winnerType: 'FIRST',
    },
  ],
  page: PAGE,
  summary: {
    ranked: 1,
    qualified: 1,
    rankingVersion: 1,
    calculatedAt: '2026-12-20T10:00:00Z',
    status,
  },
});

let attendanceSpy: MockInstance<typeof level3ResultsService.attendanceStudents>;
let markSpy: MockInstance<typeof level3ResultsService.markAttendance>;
let resultsSpy: MockInstance<typeof level3ResultsService.fetchResults>;
let saveSpy: MockInstance<typeof level3ResultsService.saveResult>;
let finalizeSpy: MockInstance<typeof level3ResultsService.finalizeResults>;
let rankingsSpy: MockInstance<typeof level3ResultsService.fetchRankings>;
let publishSpy: MockInstance<typeof level3ResultsService.publishResults>;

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

function signInStudent() {
  store.dispatch(
    sessionEstablished({
      id: 'student-1',
      displayName: 'Asha Rao',
      roles: ['STUDENT'],
      permissions: ['exams:read'],
      dashboard: 'STUDENT',
    }),
  );
}

/** A row with no allowed actions may still render its (empty) menu button. */
async function expectNoRowActions(user: ReturnType<typeof userEvent.setup>, name: string) {
  const button = screen.queryByRole('button', { name: `Actions for ${name}` });
  if (button) await user.click(button);
  expect(screen.queryAllByRole('menuitem')).toHaveLength(0);
}

async function open(url: string, ready: string | RegExp) {
  await act(() => router.navigate(url));
  render(
    <AppProviders>
      <App />
    </AppProviders>,
  );
  await screen.findByText(ready);
}

beforeEach(() => {
  queryClient.clear();
  signIn();
  vi.spyOn(level3AdminService, 'fetchVenues').mockResolvedValue([]);
  vi.spyOn(level3AdminService, 'fetchSlots').mockResolvedValue([]);
  vi.spyOn(level3ResultsService, 'attendanceSummary').mockResolvedValue({
    totalAllocated: 150,
    present: 137,
    absent: 10,
    pending: 3,
    attendancePercentage: 91.33,
    finalized: false,
  });
  attendanceSpy = vi
    .spyOn(level3ResultsService, 'attendanceStudents')
    .mockResolvedValue(attendancePage([attendanceRow()]));
  markSpy = vi.spyOn(level3ResultsService, 'markAttendance').mockResolvedValue();
  vi.spyOn(level3ResultsService, 'fetchConfig').mockResolvedValue({
    examId: EXAM_ID,
    maximumMarks: 100,
    qualifyingPercentage: 40,
    resultEntryOpensAt: null,
    resultEntryClosesAt: null,
    tieBreaker: 'NONE',
    winnerCount: 3,
    runnerUpCount: 0,
    leaderboardVisibility: 'STUDENTS',
    allowPartialImport: false,
    certificateTypes: 'QUALIFIED',
    pendingAttendancePolicy: 'MARK_ABSENT',
  });
  resultsSpy = vi
    .spyOn(level3ResultsService, 'fetchResults')
    .mockResolvedValue(resultPage([resultRow()]));
  saveSpy = vi.spyOn(level3ResultsService, 'saveResult').mockResolvedValue({
    studentId: 'st-1',
    score: 82,
    percentage: 82,
    resultStatus: 'DRAFT',
  });
  finalizeSpy = vi
    .spyOn(level3ResultsService, 'finalizeResults')
    .mockResolvedValue({ unchanged: false, finalized: 1 });
  rankingsSpy = vi
    .spyOn(level3ResultsService, 'fetchRankings')
    .mockResolvedValue(rankingPage('CALCULATED'));
  publishSpy = vi
    .spyOn(level3ResultsService, 'publishResults')
    .mockResolvedValue({ unchanged: false, published: 1, certificates: 1 });
});

afterEach(() => {
  vi.restoreAllMocks();
  store.dispatch(sessionCleared());
});

describe('attendance tab', () => {
  const URL = LEVEL_3_RESULTS_PATHS.admin(EXAM_ID);

  it('shows the summary and the students', async () => {
    await open(URL, 'Asha Rao');
    expect(screen.getByText('137')).toBeInTheDocument();
    expect(screen.getByText('91.33%')).toBeInTheDocument();
    const row = screen.getByText('Asha Rao').closest('tr') as HTMLElement;
    expect(row).toHaveTextContent('L3-00125');
    expect(row).toHaveTextContent('Pending');
    expect(attendanceSpy.mock.lastCall?.[0]).toMatchObject({
      examId: EXAM_ID,
      search: '',
      page: 1,
    });
  });

  it('marks a student present only with a reason', async () => {
    const user = userEvent.setup();
    await open(URL, 'Asha Rao');
    await user.click(screen.getByRole('button', { name: 'Actions for Asha Rao' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Mark present' }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Mark present' }));
    expect(markSpy).not.toHaveBeenCalled();
    await user.type(within(dialog).getByLabelText(/Reason/), 'QR code unavailable');
    await user.click(within(dialog).getByRole('button', { name: 'Mark present' }));
    await waitFor(() => {
      expect(markSpy).toHaveBeenCalledWith(EXAM_ID, {
        allocationId: 'al-1',
        status: 'PRESENT',
        reason: 'QR code unavailable',
      });
    });
  });

  it('keeps finalized attendance locked without the correction permission', async () => {
    attendanceSpy.mockResolvedValue(
      attendancePage([attendanceRow({ attendanceStatus: 'PRESENT', finalized: true })]),
    );
    const user = userEvent.setup();
    await open(URL, 'Asha Rao');
    await expectNoRowActions(user, 'Asha Rao');
  });

  it('is view only without the permission to manage exams', async () => {
    signIn(['exams:read']);
    const user = userEvent.setup();
    await open(URL, 'Asha Rao');
    expect(screen.queryByRole('button', { name: 'Scan admit cards' })).not.toBeInTheDocument();
    await expectNoRowActions(user, 'Asha Rao');
  });

  it('only offers scanning once a slot is chosen', async () => {
    await open(URL, 'Asha Rao');
    expect(screen.getByRole('button', { name: 'Scan admit cards' })).toBeDisabled();
  });
});

describe('scanner', () => {
  function renderScanner() {
    render(
      <AppProviders>
        <ScannerDialog examId={EXAM_ID} slotId="sl-1" onClose={() => undefined} />
      </AppProviders>,
    );
  }

  it('sends the token of a pasted verification link and shows the student', async () => {
    const scan = vi.spyOn(level3ResultsService, 'scan').mockResolvedValue({
      studentId: 'st-1',
      studentName: 'Asha Rao',
      rollNumber: 'L3-00125',
      schoolName: 'ABC School',
      attendanceStatus: 'PRESENT',
      checkInTime: '2026-12-15T08:42:10Z',
      method: 'QR_SCAN',
    });
    const user = userEvent.setup();
    renderScanner();
    await user.type(
      screen.getByLabelText('Admit card code'),
      'https://exam.example.com/admit-card/verify/v1.abc.def',
    );
    await user.click(screen.getByRole('button', { name: 'Check in' }));
    await waitFor(() => {
      expect(scan).toHaveBeenCalledWith(EXAM_ID, 'sl-1', 'v1.abc.def');
    });
    expect(await screen.findByText('Checked in')).toBeInTheDocument();
    expect(screen.getByText('L3-00125')).toBeInTheDocument();
  });

  it('explains a duplicate scan', async () => {
    vi.spyOn(level3ResultsService, 'scan').mockRejectedValue(
      new ApiError('conflict', { status: 409, code: 'ATTENDANCE_ALREADY_MARKED' }),
    );
    const user = userEvent.setup();
    renderScanner();
    await user.type(screen.getByLabelText('Admit card code'), 'v1.abc.def');
    await user.click(screen.getByRole('button', { name: 'Check in' }));
    expect(await screen.findByText('Already checked in')).toBeInTheDocument();
  });

  it('offers only the paste field where the browser cannot read QR codes', () => {
    renderScanner();
    expect(screen.queryByRole('button', { name: 'Start camera' })).not.toBeInTheDocument();
    expect(screen.getByText(/cannot read QR codes/)).toBeInTheDocument();
  });
});

describe('results tab', () => {
  const URL = LEVEL_3_RESULTS_PATHS.admin(EXAM_ID);

  async function openResults() {
    const user = userEvent.setup();
    await open(URL, 'Asha Rao');
    await user.click(screen.getByRole('tab', { name: 'Results' }));
    await waitFor(() => {
      expect(resultsSpy).toHaveBeenCalled();
    });
    return user;
  }

  it('rejects a score above the maximum before sending it', async () => {
    const user = await openResults();
    await user.click(await screen.findByRole('button', { name: 'Actions for Asha Rao' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Enter result' }));
    const dialog = await screen.findByRole('dialog');
    await user.type(within(dialog).getByLabelText(/Score/), '110');
    await user.click(within(dialog).getByRole('button', { name: 'Save draft' }));
    expect(await within(dialog).findByText(/cannot be more than 100/)).toBeInTheDocument();
    expect(saveSpy).not.toHaveBeenCalled();
  });

  it('saves a valid score as a draft', async () => {
    const user = await openResults();
    await user.click(await screen.findByRole('button', { name: 'Actions for Asha Rao' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Enter result' }));
    const dialog = await screen.findByRole('dialog');
    await user.type(within(dialog).getByLabelText(/Score/), '82');
    await user.type(within(dialog).getByLabelText('Remarks'), 'Verified answer sheet');
    await user.click(within(dialog).getByRole('button', { name: 'Save draft' }));
    await waitFor(() => {
      expect(saveSpy).toHaveBeenCalledWith(EXAM_ID, {
        studentId: 'st-1',
        score: 82,
        remarks: 'Verified answer sheet',
      });
    });
    expect(await screen.findByText(/saved as a draft/)).toBeInTheDocument();
  });

  it('finalizes after confirmation and explains missing results', async () => {
    finalizeSpy.mockRejectedValueOnce(
      new ApiError('conflict', { status: 409, code: 'RESULTS_INCOMPLETE' }),
    );
    const user = await openResults();
    await user.click(screen.getByRole('button', { name: 'Finalize results' }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Finalize results' }));
    expect(await within(dialog).findByText('Some results are missing')).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Finalize results' }));
    await waitFor(() => {
      expect(finalizeSpy).toHaveBeenCalledTimes(2);
    });
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });
    expect(await screen.findByText(/Results finalized/)).toBeInTheDocument();
  });

  it('only lets the correction permission correct a finalized result', async () => {
    resultsSpy.mockResolvedValue(
      resultPage([
        resultRow({ resultStatus: 'FINALIZED', score: 80, percentage: 80, resultId: 'r1' }),
      ]),
    );
    const user = await openResults();
    await expectNoRowActions(user, 'Asha Rao');
  });
});

describe('rankings tab', () => {
  const URL = LEVEL_3_RESULTS_PATHS.admin(EXAM_ID);

  async function openRankings() {
    const user = userEvent.setup();
    await open(URL, 'Asha Rao');
    await user.click(screen.getByRole('tab', { name: 'Rankings' }));
    await screen.findByText('Junior');
    return user;
  }

  it('shows ranks and publishes after confirmation', async () => {
    const user = await openRankings();
    expect(screen.getByText('First place')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Publish results' }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Publish results' }));
    await waitFor(() => {
      expect(publishSpy).toHaveBeenCalledTimes(1);
    });
    expect(await screen.findByText(/1 certificates were issued/)).toBeInTheDocument();
  });

  it('blocks publishing while the ranking is out of date', async () => {
    rankingsSpy.mockResolvedValue(rankingPage('STALE'));
    await openRankings();
    expect(screen.getByRole('button', { name: 'Publish results' })).toBeDisabled();
    expect(screen.getByText(/Recalculate before publishing/)).toBeInTheDocument();
  });
});

describe('student result', () => {
  it('shows only the message before publication', async () => {
    signInStudent();
    vi.spyOn(studentLevel3ResultsService, 'fetchResult').mockResolvedValue({
      published: false,
      message: 'Results will be available after official publication.',
    });
    await open(LEVEL_3_RESULTS_PATHS.studentResult, 'Result not published yet');
    expect(screen.getByText(/after official publication/)).toBeInTheDocument();
    expect(screen.queryByText(/Download certificate/)).not.toBeInTheDocument();
  });

  it('shows the score and downloads the certificate', async () => {
    signInStudent();
    vi.spyOn(studentLevel3ResultsService, 'fetchResult').mockResolvedValue({
      published: true,
      examId: EXAM_ID,
      examName: 'Level 3 Final Exam',
      rollNumber: 'L3-00125',
      score: 92,
      maximumMarks: 100,
      percentage: 92,
      rank: 1,
      categoryRank: 1,
      result: 'QUALIFIED',
      winnerType: 'FIRST',
      certificateAvailable: true,
    });
    const download = vi
      .spyOn(studentLevel3ResultsService, 'downloadCertificate')
      .mockResolvedValue(new Blob(['pdf']));
    URL.createObjectURL = vi.fn(() => 'blob:x');
    URL.revokeObjectURL = vi.fn();
    const user = userEvent.setup();
    await open(LEVEL_3_RESULTS_PATHS.studentResult, 'Level 3 Final Exam');
    expect(screen.getByText('92 / 100')).toBeInTheDocument();
    expect(screen.getByText('First place')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Download certificate' }));
    await waitFor(() => {
      expect(download).toHaveBeenCalledTimes(1);
    });
  });
});

describe('public certificate verification', () => {
  const URL = LEVEL_3_RESULTS_PATHS.verify('L3-CERT-2026-000001');

  it('shows a valid certificate', async () => {
    store.dispatch(sessionCleared());
    const verify = vi.spyOn(certificateVerificationService, 'verify').mockResolvedValue({
      valid: true,
      status: 'ISSUED',
      certificateNumber: 'L3-CERT-2026-000001',
      studentName: 'Asha R.',
      examName: 'Level 3 Final Exam',
      level: 'Level 3',
      achievement: 'First place',
      rank: 1,
      issueDate: '2026-12-21',
    });
    await open(URL, 'Valid certificate');
    expect(screen.getByText('Asha R.')).toBeInTheDocument();
    expect(verify.mock.lastCall?.[0]).toBe('L3-CERT-2026-000001');
  });

  it('rejects an unknown or revoked certificate without details', async () => {
    store.dispatch(sessionCleared());
    vi.spyOn(certificateVerificationService, 'verify').mockResolvedValue({
      valid: false,
      status: 'INVALID',
      certificateNumber: null,
      studentName: null,
      examName: null,
      level: null,
      achievement: null,
      rank: null,
      issueDate: null,
    });
    await open(URL, 'Not a valid certificate');
    expect(screen.queryByText('Awarded to')).not.toBeInTheDocument();
  });
});

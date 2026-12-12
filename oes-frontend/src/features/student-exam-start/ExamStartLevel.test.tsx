import { act, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { App } from '@/app/App';
import { queryClient } from '@/app/providers/app-services';
import { AppProviders } from '@/app/providers/AppProviders';
import { router } from '@/app/routes/router';
import { parseInstructions } from '@/services/student-exam-start/student-exam-start-service';
import { studentExamStartService } from '@/services/student-exam-start/student-exam-start-service';
import { store } from '@/store';
import { sessionCleared, sessionEstablished } from '@/store/slices/auth-slice';

import { CheckList } from './components/CheckList';
import { InstructionsPanel } from './components/InstructionsPanel';
import { checkHint, checkLabel } from './exam-start-model';
import { STUDENT_EXAM_START_PATHS } from './paths';
import { systemCheckEnvironment } from './system-check/environment';
import {
  check,
  eligibility,
  EXAM_ID,
  fakeEnvironment,
  instructions,
  REQUIREMENTS,
} from './test-support';

vi.setConfig({ testTimeout: 30_000 });

const RAW = {
  examId: EXAM_ID,
  examName: 'Level 2 Advanced Examination',
  level: 'LEVEL_2',
  levelName: 'Level 2',
  mode: 'ONLINE',
  durationMinutes: 60,
  sections: 0,
  totalQuestions: null,
  sectionList: [],
  markingScheme: {
    totalMarks: 50,
    marksPerQuestion: null,
    negativeMarking: false,
    negativeMarksPerWrongAnswer: null,
  },
  passing: null,
  navigation: { mode: 'FREE', summary: 'Any order.' },
  submissionRules: [],
  instructions: [],
  technicalRequirements: REQUIREMENTS,
  proctoring: { enabled: true, summary: 'Stay on camera.', policy: { maxViolations: 5 } },
  fullscreenRequired: true,
  resumePolicy: { enabled: true, maxResumes: 3 },
  declaration: { version: '1.0', text: 'I agree.' },
  eligibility: {
    eligible: false,
    examId: EXAM_ID,
    examName: 'Level 2 Advanced Examination',
    level: 'LEVEL_2',
    levelName: 'Level 2',
    mode: 'ONLINE',
    consentVersion: '1.0',
    serverTime: '2026-12-10T09:00:00.000Z',
    attempt: { number: 1, used: 0, max: 1, existing: null },
    checks: {
      examFee: { passed: false, code: 'EXAM_FEE_UNPAID', message: 'The exam fee must be paid.' },
    },
  },
};

describe('instructions for a later level', () => {
  it('reads the resume policy, the violation limit and the fullscreen requirement', () => {
    const parsed = parseInstructions({ data: RAW });
    expect(parsed.resumePolicy).toEqual({
      enabled: true,
      maxResumes: 3,
      allowNewTabResume: true,
      allowBrowserRestart: true,
    });
    expect(parsed.proctoring.maxViolations).toBe(5);
    expect(parsed.fullscreenRequired).toBe(true);
    expect(parsed.eligibility.checks[0]).toMatchObject({ key: 'examFee', code: 'EXAM_FEE_UNPAID' });
  });

  it('tolerates an older backend that sends none of them', () => {
    const { resumePolicy: _resume, fullscreenRequired: _fullscreen, ...older } = RAW;
    const parsed = parseInstructions({
      data: { ...older, proctoring: { enabled: false, summary: '' } },
    });
    expect(parsed.resumePolicy).toBeNull();
    expect(parsed.proctoring.maxViolations).toBeNull();
    // Falls back to the requirement the system check already uses.
    expect(parsed.fullscreenRequired).toBe(REQUIREMENTS.fullscreen === 'REQUIRED');
  });

  it('rejects a broken resume policy', () => {
    expect(() =>
      parseInstructions({ data: { ...RAW, resumePolicy: { enabled: 'yes', maxResumes: 3 } } }),
    ).toThrow();
  });

  it('shows the resume rules, the violation limit and the fullscreen rule', () => {
    render(
      <InstructionsPanel
        data={instructions({
          fullscreenRequired: true,
          resumePolicy: {
            enabled: true,
            maxResumes: 3,
            allowNewTabResume: false,
            allowBrowserRestart: false,
          },
          proctoring: { enabled: true, summary: 'Stay on camera.', maxViolations: 5 },
        })}
      />,
    );
    expect(screen.getByText(/runs in full screen/)).toBeInTheDocument();
    expect(screen.getByText(/up to 3 times/)).toBeInTheDocument();
    expect(screen.getByText(/second window/)).toBeInTheDocument();
    expect(screen.getByText(/browser closes/)).toBeInTheDocument();
    expect(screen.getByText(/more than 5/)).toBeInTheDocument();
  });

  it('says plainly when the exam cannot be resumed', () => {
    render(
      <InstructionsPanel
        data={instructions({
          resumePolicy: {
            enabled: false,
            maxResumes: 0,
            allowNewTabResume: true,
            allowBrowserRestart: true,
          },
        })}
      />,
    );
    expect(screen.getByText(/cannot come back/)).toBeInTheDocument();
  });
});

describe('checks of a later level', () => {
  it('names the exam fee check and gives a next step for each new code', () => {
    expect(checkLabel('examFee')).toBe('Exam fee');
    expect(checkHint('EXAM_FEE_UNPAID')).toMatch(/Pay the exam fee/);
    expect(checkHint('LEVEL_NOT_QUALIFIED')).toMatch(/pass the previous level/);
    expect(checkHint('ELIGIBILITY_EXPIRED')).toMatch(/organizer/);
    expect(checkHint('ELIGIBILITY_REVOKED')).toMatch(/organizer/);
    expect(checkHint('SOMETHING_ELSE')).toBeNull();
    expect(checkHint(null)).toBeNull();
  });

  it('shows the message and the hint of a refused check, and only the message of a passed one', () => {
    render(
      <CheckList
        checks={[
          check('registrationFee'),
          check('examFee', false, 'The exam fee must be paid.', 'EXAM_FEE_UNPAID'),
          check('levelProgression', false, 'Not qualified.', 'LEVEL_NOT_QUALIFIED'),
        ]}
      />,
    );
    expect(screen.getByText('Exam fee')).toBeInTheDocument();
    expect(screen.getByText('The exam fee must be paid.')).toBeInTheDocument();
    expect(screen.getByText('Pay the exam fee, then come back to start.')).toBeInTheDocument();
    expect(screen.getByText(/Complete and pass the previous level/)).toBeInTheDocument();
    expect(screen.getAllByText(/Pay the exam fee|previous level/)).toHaveLength(2);
  });
});

describe('exam start page for a later level', () => {
  beforeEach(() => {
    queryClient.clear();
    store.dispatch(
      sessionEstablished({
        id: 'student-1',
        displayName: 'Aniket',
        roles: ['STUDENT'],
        permissions: ['exams:read', 'attempts:take'],
        dashboard: 'STUDENT',
      }),
    );
    vi.spyOn(systemCheckEnvironment, 'create').mockImplementation(() => fakeEnvironment());
  });

  afterEach(() => {
    vi.restoreAllMocks();
    store.dispatch(sessionCleared());
  });

  it('shows the refused check with its next step and does not offer Start', async () => {
    const refused = instructions({
      examName: 'Level 2 Advanced Examination',
      levelName: 'Level 2',
      eligibility: eligibility({
        examName: 'Level 2 Advanced Examination',
        levelName: 'Level 2',
        eligible: false,
        checks: [
          check('registrationFee'),
          check('examFee', false, 'The exam fee must be paid.', 'EXAM_FEE_UNPAID'),
          check(
            'levelProgression',
            false,
            'You must qualify Level 1 before starting Level 2.',
            'LEVEL_NOT_QUALIFIED',
          ),
        ],
      }),
    });
    vi.spyOn(studentExamStartService, 'fetchInstructions').mockResolvedValue(refused);
    await act(() => router.navigate(STUDENT_EXAM_START_PATHS.detail(EXAM_ID)));
    render(
      <AppProviders>
        <App />
      </AppProviders>,
    );
    expect(
      (await screen.findAllByText('You must qualify Level 1 before starting Level 2.')).length,
    ).toBeGreaterThan(0);
    expect(screen.getAllByText('The exam fee must be paid.').length).toBeGreaterThan(0);
    expect(
      screen.getAllByText('Pay the exam fee, then come back to start.').length,
    ).toBeGreaterThan(0);
    expect(screen.getAllByText(/Complete and pass the previous level/).length).toBeGreaterThan(0);
    const start = screen.queryByRole('button', { name: /^(Start Exam|Resume exam)$/ });
    if (start) expect(start).toBeDisabled();
  });
});

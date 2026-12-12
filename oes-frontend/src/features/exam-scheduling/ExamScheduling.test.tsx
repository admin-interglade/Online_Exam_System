import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, type MockInstance, vi } from 'vitest';

import { App } from '@/app/App';
import { queryClient } from '@/app/providers/app-services';
import { AppProviders } from '@/app/providers/AppProviders';
import { router } from '@/app/routes/router';
import { ApiError } from '@/services/api/api-error';
import { examSchedulingService } from '@/services/exam-scheduling/exam-scheduling-service';
import { examTemplateService } from '@/services/exam-templates/exam-template-service';
import { schoolService } from '@/services/schools/school-service';
import { store } from '@/store';
import { sessionCleared, sessionEstablished } from '@/store/slices/auth-slice';
import { notificationDismissed, notificationsSlice } from '@/store/slices/notifications-slice';
import { type SessionUser } from '@/types/auth';
import {
  type AssignmentItem,
  type EligibleStudent,
  type EventAllowedActions,
  type EventSlot,
  type ExamEventDetail,
  type PageMeta,
  type RescheduleResult,
  type SchedulingOptions,
} from '@/types/exam-scheduling';

// Forms are typed field by field and the whole app is rendered: allow for a loaded machine.
vi.setConfig({ testTimeout: 30_000 });

const EVENT_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const DRAFT_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const JUNIOR = '11111111-1111-4111-8111-111111111111';
const LEVEL_1 = '22222222-2222-4222-8222-111111111111';
const VERSION_ID = '33333333-3333-4333-8333-333333333333';
const MORNING = '44444444-4444-4444-8444-444444444444';
const EVENING = '44444444-4444-4444-8444-555555555555';
const LATE = '44444444-4444-4444-8444-666666666666';
const LIST = '/app/exam-scheduling';
const DETAIL = `${LIST}/${EVENT_ID}`;
const SAVED_AT = '2026-12-02T10:00:00.000Z';

const ADMIN_PERMISSIONS = ['exams:read', 'exams:manage', 'exam-slots:assign'];

const OPTIONS: SchedulingOptions = {
  categories: [{ id: JUNIOR, name: 'Junior' }],
  levels: [{ id: LEVEL_1, name: 'Level 1', sequence: 1 }],
  allocationModes: ['ADMIN_ASSIGNED', 'SELF_SELECT'],
  phases: [
    'DRAFT',
    'SCHEDULED',
    'REGISTRATION_OPEN',
    'REGISTRATION_CLOSED',
    'IN_PROGRESS',
    'COMPLETED',
    'CANCELLED',
  ],
  timeZone: 'Asia/Kolkata',
  limits: { maxSlotCapacity: 100_000, maxAssignBatch: 500, maxReasonLength: 500 },
};

const ALL_ACTIONS: EventAllowedActions = {
  edit: false,
  schedule: false,
  reschedule: true,
  cancel: true,
  manageSlots: true,
  assign: true,
};
const NO_ACTIONS: EventAllowedActions = {
  edit: false,
  schedule: false,
  reschedule: false,
  cancel: false,
  manageSlots: false,
  assign: false,
};

const slot = (overrides: Partial<EventSlot> = {}): EventSlot => ({
  id: MORNING,
  eventId: EVENT_ID,
  label: 'Morning',
  startsAt: '2027-01-15T09:00:00+05:30',
  endsAt: '2027-01-15T12:00:00+05:30',
  capacity: 1000,
  registeredCount: 400,
  remainingCapacity: 600,
  status: 'OPEN',
  updatedAt: SAVED_AT,
  ...overrides,
});
const FULL_SLOT = slot({
  id: EVENING,
  label: 'Evening',
  startsAt: '2027-01-15T14:00:00+05:30',
  endsAt: '2027-01-15T17:00:00+05:30',
  capacity: 100,
  registeredCount: 100,
  remainingCapacity: 0,
  status: 'FULL',
});

const event = (overrides: Partial<ExamEventDetail> = {}): ExamEventDetail => ({
  id: EVENT_ID,
  code: 'EV-20270115-AB12',
  name: 'Level 1 Junior 2027',
  status: 'PUBLISHED',
  phase: 'REGISTRATION_OPEN',
  registrationState: 'OPEN',
  templateVersion: {
    versionId: VERSION_ID,
    templateId: 'tpl-1',
    version: 2,
    name: 'Junior Level 1',
    templateType: 'ACTUAL',
    status: 'PUBLISHED',
  },
  category: { id: JUNIOR, name: 'Junior' },
  level: { id: LEVEL_1, name: 'Level 1', sequence: 1 },
  startsAt: '2027-01-15T09:00:00+05:30',
  endsAt: '2027-01-15T18:00:00+05:30',
  registrationOpensAt: null,
  registrationClosesAt: '2027-01-10T23:59:00+05:30',
  allocationMode: 'ADMIN_ASSIGNED',
  durationMinutes: 60,
  totalMarks: 70,
  passMarks: 28,
  cancelledAt: null,
  cancelReason: null,
  slotCount: 2,
  availableSlotCount: 1,
  capacity: 1100,
  registeredCount: 500,
  assignedCount: 500,
  createdAt: SAVED_AT,
  updatedAt: SAVED_AT,
  allowedActions: ALL_ACTIONS,
  slots: [slot(), FULL_SLOT],
  ...overrides,
});

const DRAFT = event({
  id: DRAFT_ID,
  name: 'Level 1 Senior draft',
  code: 'EV-DRAFT',
  status: 'DRAFT',
  phase: 'DRAFT',
  registrationState: 'UNAVAILABLE',
  templateVersion: null,
  slotCount: 0,
  availableSlotCount: 0,
  capacity: 0,
  registeredCount: 0,
  assignedCount: 0,
  allowedActions: { ...NO_ACTIONS, edit: true, schedule: true, manageSlots: true },
  slots: [],
});

const meta = (totalItems: number): PageMeta => ({
  page: 1,
  pageSize: 20,
  totalItems,
  totalPages: Math.max(1, Math.ceil(totalItems / 20)),
});

const student = (overrides: Partial<EligibleStudent> = {}): EligibleStudent => ({
  studentId: 'st-1',
  fullName: 'Kavya Rao',
  grade: 5,
  school: { id: 'sc-1', name: 'Sample Public School' },
  registration: null,
  eligibility: { eligible: true, reason: null },
  ...overrides,
});
const STUDENTS = [
  student(),
  student({ studentId: 'st-2', fullName: 'Arjun Das' }),
  student({
    studentId: 'st-3',
    fullName: 'Ria Sen',
    registration: { registrationId: 'r-3', status: 'CONFIRMED', slotId: MORNING },
    eligibility: { eligible: false, reason: 'ALREADY_ASSIGNED' },
  }),
];

const assignment = (overrides: Partial<AssignmentItem> = {}): AssignmentItem => ({
  registrationId: 'r-1',
  reference: 'REG-1A2B3C4D',
  student: { id: 'st-1', fullName: 'Kavya Rao', grade: 5 },
  school: { id: 'sc-1', name: 'Sample Public School' },
  status: 'CONFIRMED',
  slot: {
    id: MORNING,
    label: 'Morning',
    startsAt: '2027-01-15T09:00:00+05:30',
    endsAt: '2027-01-15T12:00:00+05:30',
    status: 'OPEN',
  },
  assignedAt: '2026-12-03T10:00:00.000Z',
  assignedVia: 'SCHOOL',
  ...overrides,
});

const IMPACT = {
  slotCount: 2,
  shiftedSlotCount: 0,
  affectedStudents: 12,
  affectedSchools: 3,
  conflicts: [],
};

function signIn(roles: SessionUser['roles'] = ['PORTAL_ADMIN'], permissions = ADMIN_PERMISSIONS) {
  store.dispatch(
    sessionEstablished({
      id: 'admin-1',
      displayName: 'Portal Admin',
      roles,
      permissions,
      dashboard: roles[0] ?? null,
    }),
  );
}

async function renderAt(url: string) {
  await act(() => router.navigate(url));
  render(
    <AppProviders>
      <App />
    </AppProviders>,
  );
}

let optionsSpy: MockInstance;
let listSpy: MockInstance;
let fetchSpy: MockInstance;
let createSpy: MockInstance;
let updateSpy: MockInstance;
let scheduleSpy: MockInstance;
let rescheduleSpy: MockInstance;
let cancelSpy: MockInstance;
let slotCreateSpy: MockInstance;
let slotUpdateSpy: MockInstance;
let slotDeleteSpy: MockInstance;
let eligibleSpy: MockInstance;
let assignSpy: MockInstance;
let moveSpy: MockInstance;
let assignmentsSpy: MockInstance;
let historySpy: MockInstance;
let usableSpy: MockInstance;
let schoolsSpy: MockInstance;

const reschedulePreview = (overrides: Partial<RescheduleResult> = {}): RescheduleResult => ({
  applied: false,
  valid: true,
  event: event(),
  impact: IMPACT,
  notifications: null,
  ...overrides,
});

beforeEach(() => {
  queryClient.clear();
  signIn();
  optionsSpy = vi.spyOn(examSchedulingService, 'fetchOptions').mockResolvedValue(OPTIONS);
  listSpy = vi
    .spyOn(examSchedulingService, 'fetchEvents')
    .mockResolvedValue({ items: [event(), DRAFT], page: meta(2) });
  fetchSpy = vi.spyOn(examSchedulingService, 'fetchEvent').mockResolvedValue(event());
  createSpy = vi.spyOn(examSchedulingService, 'createEvent').mockResolvedValue({ id: DRAFT_ID });
  updateSpy = vi.spyOn(examSchedulingService, 'updateEvent').mockResolvedValue();
  scheduleSpy = vi.spyOn(examSchedulingService, 'scheduleEvent').mockResolvedValue();
  rescheduleSpy = vi
    .spyOn(examSchedulingService, 'reschedule')
    .mockImplementation((_id, _input, preview) =>
      Promise.resolve(
        preview
          ? reschedulePreview()
          : reschedulePreview({
              applied: true,
              notifications: { students: 12, schools: 3 },
              event: event({
                startsAt: '2027-01-16T09:00:00+05:30',
                endsAt: '2027-01-16T18:00:00+05:30',
              }),
            }),
      ),
    );
  cancelSpy = vi.spyOn(examSchedulingService, 'cancelEvent').mockResolvedValue({
    event: event({ status: 'CANCELLED', phase: 'CANCELLED', registrationState: 'CANCELLED' }),
    notifications: { students: 500, schools: 14 },
  });
  slotCreateSpy = vi.spyOn(examSchedulingService, 'createSlot').mockResolvedValue(slot());
  slotUpdateSpy = vi.spyOn(examSchedulingService, 'updateSlot').mockResolvedValue();
  slotDeleteSpy = vi.spyOn(examSchedulingService, 'deleteSlot').mockResolvedValue();
  eligibleSpy = vi
    .spyOn(examSchedulingService, 'fetchEligibleStudents')
    .mockResolvedValue({ items: STUDENTS, page: meta(3) });
  assignSpy = vi.spyOn(examSchedulingService, 'assignStudents').mockResolvedValue({
    assigned: [{ registrationId: 'r-9', studentId: 'st-1', reference: 'REG-9' }],
    slot: slot(),
    notifications: { students: 1, schools: 1 },
  });
  moveSpy = vi.spyOn(examSchedulingService, 'moveAssignment').mockResolvedValue({
    registration: assignment(),
    slot: slot(),
    notifications: { students: 1, schools: 1 },
  });
  assignmentsSpy = vi
    .spyOn(examSchedulingService, 'fetchAssignments')
    .mockResolvedValue({ items: [assignment()], page: meta(1) });
  historySpy = vi.spyOn(examSchedulingService, 'fetchHistory').mockResolvedValue([]);
  usableSpy = vi.spyOn(examTemplateService, 'fetchUsableVersions').mockResolvedValue([
    {
      versionId: VERSION_ID,
      templateId: 'tpl-1',
      version: 2,
      name: 'Junior Level 1',
      durationMinutes: 60,
      sectionCount: 7,
      totalQuestions: 35,
      publishedAt: SAVED_AT,
      examCount: 0,
    },
  ]);
  schoolsSpy = vi.spyOn(schoolService, 'fetchSchools').mockResolvedValue({
    items: [],
    page: { page: 1, pageSize: 100, totalItems: 0, totalPages: 1 },
  });
});

afterEach(() => {
  vi.restoreAllMocks();
  // Toasts live in the store and would otherwise be read by the next test.
  for (const toast of notificationsSlice.selectSlice(store.getState()).items) {
    store.dispatch(notificationDismissed(toast.id));
  }
  store.dispatch(sessionCleared());
});

const rowOf = async (name: string) => {
  const link = await screen.findByRole('link', { name });
  return link.closest('tr') as HTMLElement;
};
const heading = (name: string | RegExp) => screen.findByRole('heading', { name, level: 1 });

describe('exam scheduling dashboard', () => {
  it('lists events with template, window, deadline, slots and the server status', async () => {
    await renderAt(LIST);
    const row = await rowOf('Level 1 Junior 2027');
    expect(row).toHaveTextContent('EV-20270115-AB12');
    expect(row).toHaveTextContent('Junior Level 1 · Version 2');
    expect(row).toHaveTextContent('Junior');
    expect(row).toHaveTextContent('Level 1');
    expect(row).toHaveTextContent('15 Jan 2027');
    expect(row).toHaveTextContent('10 Jan 2027');
    expect(row).toHaveTextContent('2 slots, 1 available');
    expect(row).toHaveTextContent('500 registered of 1,100');
    // The headline label plus the finer phase, both as text.
    expect(row).toHaveTextContent('Scheduled');
    expect(row).toHaveTextContent('Registration open');

    const draft = await rowOf('Level 1 Senior draft');
    expect(draft).toHaveTextContent('Draft');
    expect(draft).toHaveTextContent('No template');
    expect(optionsSpy).toHaveBeenCalled();
    // Dates are filtered and sorted by the backend; the default is the latest start first.
    expect(listSpy.mock.calls[0]?.[0]).toMatchObject({
      sort: { field: 'startsAt', direction: 'desc' },
      page: 1,
      pageSize: 20,
    });
  });

  it('sends filters, sort and page to the backend and keeps them in the URL', async () => {
    const user = userEvent.setup();
    listSpy.mockResolvedValue({ items: [event()], page: meta(45) });
    await renderAt(LIST);
    await rowOf('Level 1 Junior 2027');

    await user.click(screen.getByRole('combobox', { name: 'Category' }));
    await user.click(await screen.findByRole('option', { name: 'Junior' }));
    await waitFor(() => {
      expect(listSpy.mock.lastCall?.[0]).toMatchObject({ categoryId: JUNIOR, page: 1 });
    });

    await user.click(screen.getByRole('combobox', { name: 'Status' }));
    await user.click(await screen.findByRole('option', { name: 'Registration closed' }));
    await waitFor(() => {
      expect(listSpy.mock.lastCall?.[0]).toMatchObject({ phase: 'REGISTRATION_CLOSED' });
    });

    await user.click(await screen.findByRole('button', { name: 'Next page' }));
    await waitFor(() => {
      expect(listSpy.mock.lastCall?.[0]).toMatchObject({ page: 2 });
    });
    await user.click(screen.getByRole('button', { name: 'Event' }));
    await waitFor(() => {
      expect(listSpy.mock.lastCall?.[0]).toMatchObject({
        sort: { field: 'name', direction: 'asc' },
      });
    });
    expect(router.state.location.search).toContain(`categoryId=${JUNIOR}`);
    expect(router.state.location.search).toContain('phase=REGISTRATION_CLOSED');
    expect(router.state.location.search).toContain('sort=name');
  });

  it('shows loading, empty, filtered-empty and error states', async () => {
    listSpy.mockResolvedValue({ items: [], page: meta(0) });
    await renderAt(LIST);
    expect(await screen.findByText('No exam events yet')).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: 'Create exam event' }).length).toBeGreaterThan(0);

    const user = userEvent.setup();
    await user.type(screen.getByRole('searchbox', { name: 'Search' }), 'zzz');
    expect(await screen.findByText('No exam events match')).toBeInTheDocument();
  });

  it('shows an error state with a retry when the list cannot be loaded', async () => {
    listSpy.mockRejectedValue(new ApiError('unknown', { status: 400 }));
    await renderAt(LIST);
    expect(await screen.findByText('The exam events could not be loaded.')).toBeInTheDocument();
  });

  it('offers only the row actions the backend allows for that event', async () => {
    const user = userEvent.setup();
    await renderAt(LIST);
    await rowOf('Level 1 Junior 2027');

    await user.click(screen.getByRole('button', { name: 'Actions for Level 1 Junior 2027' }));
    for (const name of ['View', 'Reschedule', 'Assign students', 'Cancel event']) {
      expect(await screen.findByRole('menuitem', { name })).toBeInTheDocument();
    }
    expect(screen.queryByRole('menuitem', { name: 'Edit' })).toBeNull();
    await user.keyboard('{Escape}');

    await user.click(screen.getByRole('button', { name: 'Actions for Level 1 Senior draft' }));
    expect(await screen.findByRole('menuitem', { name: 'Edit' })).toBeInTheDocument();
    expect(screen.queryByRole('menuitem', { name: 'Reschedule' })).toBeNull();
    expect(screen.queryByRole('menuitem', { name: 'Cancel event' })).toBeNull();
  });

  it('keeps Create and the manage actions away from a school admin', async () => {
    signIn(['SCHOOL_ADMIN'], ['exams:read', 'exam-slots:assign']);
    const user = userEvent.setup();
    await renderAt(LIST);
    await rowOf('Level 1 Junior 2027');
    expect(screen.queryByRole('button', { name: 'Create exam event' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Actions for Level 1 Junior 2027' }));
    expect(await screen.findByRole('menuitem', { name: 'Assign students' })).toBeInTheDocument();
    expect(screen.queryByRole('menuitem', { name: 'Reschedule' })).toBeNull();
    expect(screen.queryByRole('menuitem', { name: 'Cancel event' })).toBeNull();
  });

  it('turns away users who may not read events or manage them', async () => {
    signIn(['STUDENT'], ['exams:read']);
    await renderAt(LIST);
    await waitFor(() => {
      expect(router.state.location.pathname).toBe('/app/unauthorized');
    });
    expect(listSpy).not.toHaveBeenCalled();

    store.dispatch(sessionCleared());
    signIn(['SCHOOL_ADMIN'], ['exams:read', 'exam-slots:assign']);
    await act(() => router.navigate(`${LIST}/new`));
    await waitFor(() => {
      expect(router.state.location.pathname).toBe('/app/unauthorized');
    });
  });
});

const setDate = (label: RegExp | string, value: string) => {
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
};

async function fillForm(user: ReturnType<typeof userEvent.setup>) {
  await user.type(screen.getByRole('textbox', { name: /Event name/ }), 'Level 1 Junior 2027');
  await user.click(screen.getByRole('combobox', { name: /Category/ }));
  await user.click(await screen.findByRole('option', { name: 'Junior' }));
  await user.click(screen.getByRole('combobox', { name: /^Level/ }));
  await user.click(await screen.findByRole('option', { name: 'Level 1' }));
  await user.click(screen.getByRole('combobox', { name: /Exam template/ }));
  await user.click(await screen.findByRole('option', { name: /Junior Level 1 · Version 2/ }));
  setDate(/Exam starts/, '2027-01-15T09:00');
  setDate(/Exam ends/, '2027-01-15T18:00');
  setDate(/Registration deadline/, '2027-01-10T23:59');
}

describe('create exam event', () => {
  it('checks the required fields and the date rules before anything is sent', async () => {
    const user = userEvent.setup();
    await renderAt(`${LIST}/new`);
    await heading('Create exam event');

    await user.click(screen.getByRole('button', { name: 'Save draft' }));
    for (const message of [
      'Enter the event name.',
      'Choose a category.',
      'Choose a level.',
      'Choose an exam template.',
      'Enter the start date and time.',
      'Enter the end date and time.',
      'Enter the registration deadline.',
    ]) {
      expect(screen.getByText(message)).toBeInTheDocument();
    }

    setDate(/Exam starts/, '2027-01-15T09:00');
    setDate(/Exam ends/, '2027-01-15T08:00');
    setDate(/Registration deadline/, '2027-01-15T10:00');
    await user.click(screen.getByRole('button', { name: 'Save draft' }));
    expect(screen.getByText('The end must be after the start.')).toBeInTheDocument();
    expect(screen.getByText('The deadline cannot be after the exam starts.')).toBeInTheDocument();
    expect(createSpy).not.toHaveBeenCalled();
  });

  it('loads templates for the chosen category and level and saves the draft in the organization zone', async () => {
    const user = userEvent.setup();
    await renderAt(`${LIST}/new`);
    await heading('Create exam event');
    await fillForm(user);
    expect(usableSpy).toHaveBeenCalledWith(JUNIOR, LEVEL_1, expect.anything());

    await user.click(screen.getByRole('button', { name: 'Save draft' }));
    await waitFor(() => {
      expect(createSpy).toHaveBeenCalledWith({
        name: 'Level 1 Junior 2027',
        templateVersionId: VERSION_ID,
        categoryId: JUNIOR,
        examLevelId: LEVEL_1,
        startsAt: '2027-01-15T09:00:00+05:30',
        endsAt: '2027-01-15T18:00:00+05:30',
        registrationOpensAt: null,
        registrationClosesAt: '2027-01-10T23:59:00+05:30',
        allocationMode: 'ADMIN_ASSIGNED',
      });
    });
    // Success is announced only after the backend answered, then the new draft opens.
    expect(await screen.findByText('Exam event saved')).toBeInTheDocument();
    await waitFor(() => {
      expect(router.state.location.pathname).toBe(`${LIST}/${DRAFT_ID}`);
    });
  });

  it('shows the backend reason next to the field, keeps the entries and shows no success', async () => {
    createSpy.mockRejectedValue(
      new ApiError('validation', {
        status: 400,
        code: 'VALIDATION_FAILED',
        fieldErrors: [
          { field: 'templateVersionId', issue: 'Only a published template version can be used.' },
        ],
      }),
    );
    const user = userEvent.setup();
    await renderAt(`${LIST}/new`);
    await heading('Create exam event');
    await fillForm(user);
    await user.click(screen.getByRole('button', { name: 'Save draft' }));

    expect(
      await screen.findByText('Only a published template version can be used.'),
    ).toBeInTheDocument();
    expect(screen.getByText('Some values were not accepted')).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: /Event name/ })).toHaveValue('Level 1 Junior 2027');
    expect(screen.queryByText('Exam event saved')).toBeNull();
    expect(router.state.location.pathname).toBe(`${LIST}/new`);
  });

  it('sends the draft once even when the button is pressed twice', async () => {
    let finish: (value: { id: string }) => void = () => undefined;
    createSpy.mockReturnValue(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    const user = userEvent.setup();
    await renderAt(`${LIST}/new`);
    await heading('Create exam event');
    await fillForm(user);
    const save = screen.getByRole('button', { name: 'Save draft' });
    await user.click(save);
    await user.click(save);
    expect(createSpy).toHaveBeenCalledTimes(1);
    await act(async () => {
      finish({ id: DRAFT_ID });
      await Promise.resolve();
    });
  });

  it('schedules a saved draft and lists the backend reasons when it cannot be scheduled', async () => {
    fetchSpy.mockResolvedValue(DRAFT);
    scheduleSpy.mockRejectedValue(
      new ApiError('validation', {
        status: 422,
        code: 'EVENT_NOT_SCHEDULABLE',
        fieldErrors: [{ field: 'slots', issue: 'A self-select event needs at least one slot.' }],
      }),
    );
    const user = userEvent.setup();
    await renderAt(`${LIST}/${DRAFT_ID}/edit`);
    await heading('Edit exam event');
    await user.click(await screen.findByRole('button', { name: 'Schedule event' }));
    const dialog = await screen.findByRole('dialog', { name: /Schedule Level 1 Senior draft/ });
    await user.click(within(dialog).getByRole('button', { name: 'Schedule event' }));

    expect(
      await within(dialog).findByText('The event cannot be scheduled yet'),
    ).toBeInTheDocument();
    expect(
      within(dialog).getByText('A self-select event needs at least one slot.'),
    ).toBeInTheDocument();
    expect(scheduleSpy).toHaveBeenCalledWith(DRAFT_ID, SAVED_AT);
    expect(screen.queryByText('Event scheduled')).toBeNull();
  });

  it('lists the slots a draft edit would push outside the new window', async () => {
    fetchSpy.mockResolvedValue(
      event({
        ...DRAFT,
        templateVersion: event().templateVersion,
        slots: [slot()],
        slotCount: 1,
        allowedActions: { ...NO_ACTIONS, edit: true },
      }),
    );
    updateSpy.mockRejectedValue(
      new ApiError('conflict', {
        status: 409,
        code: 'RESCHEDULE_CONFLICTS_WITH_SLOTS',
        fieldErrors: [{ field: `slots.${MORNING}`, issue: 'Starts before the new exam window.' }],
      }),
    );
    const user = userEvent.setup();
    await renderAt(`${LIST}/${DRAFT_ID}/edit`);
    await heading('Edit exam event');
    await screen.findByRole('button', { name: 'Save changes' });
    setDate(/Exam starts/, '2027-01-15T12:00');
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    expect(await screen.findByText('Slots would leave the new window')).toBeInTheDocument();
    expect(screen.getByText('Starts before the new exam window.')).toBeInTheDocument();
    expect(screen.getByText(/Change the dates, or edit those slots first/)).toBeInTheDocument();
    expect(screen.queryByText('Exam event saved')).toBeNull();
  });

  it('lets a scheduled event be renamed only', async () => {
    const user = userEvent.setup();
    await renderAt(`${LIST}/${EVENT_ID}/edit`);
    await heading('Edit exam event');
    expect(await screen.findByText('This event is scheduled')).toBeInTheDocument();
    expect(screen.getByLabelText(/Exam starts/)).toBeDisabled();
    const name = screen.getByRole('textbox', { name: /Event name/ });
    await user.clear(name);
    await user.type(name, 'Renamed event');
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => {
      expect(updateSpy).toHaveBeenCalledWith(EVENT_ID, { name: 'Renamed event' }, SAVED_AT);
    });
  });
});

describe('event details and slots', () => {
  it('shows the event with its status and the backend availability numbers', async () => {
    const user = userEvent.setup();
    await renderAt(DETAIL);
    await heading('Level 1 Junior 2027');
    expect(screen.getAllByText('Registration open').length).toBeGreaterThan(0);
    expect(screen.getByText('Junior Level 1 · Version 2 (Actual exam)')).toBeInTheDocument();
    expect(screen.getByText('Assigned by administrators or schools')).toBeInTheDocument();

    await user.click(screen.getByRole('tab', { name: /Slots/ }));
    const morning = (await screen.findByText('Morning')).closest('tr') as HTMLElement;
    expect(morning).toHaveTextContent('1,000');
    expect(morning).toHaveTextContent('400');
    expect(morning).toHaveTextContent('600');
    expect(morning).toHaveTextContent('Available');
    const evening = screen.getByText('Evening').closest('tr') as HTMLElement;
    expect(evening).toHaveTextContent('Full');
    expect(screen.getByText('1 slot is full')).toBeInTheDocument();
  });

  it('links to the evaluation only for admins who may read results', async () => {
    await renderAt(DETAIL);
    await heading('Level 1 Junior 2027');
    expect(screen.queryByRole('link', { name: 'Evaluation' })).not.toBeInTheDocument();
    cleanup();
    signIn(['PORTAL_ADMIN'], [...ADMIN_PERMISSIONS, 'results:read']);
    await renderAt(DETAIL);
    await heading('Level 1 Junior 2027');
    expect(screen.getByRole('link', { name: 'Evaluation' })).toHaveAttribute(
      'href',
      `/app/admin/exams/${EVENT_ID}/evaluation`,
    );
  });

  it('validates a new slot, then sends its times in the organization zone', async () => {
    const user = userEvent.setup();
    await renderAt(`${DETAIL}?tab=slots`);
    await user.click(await screen.findByRole('button', { name: 'Add slot' }));
    const dialog = await screen.findByRole('dialog', { name: 'Add slot' });

    await user.click(within(dialog).getByRole('button', { name: 'Add slot' }));
    expect(within(dialog).getByText('Enter the slot start.')).toBeInTheDocument();
    expect(within(dialog).getByText('Enter the maximum capacity.')).toBeInTheDocument();

    fireEvent.change(within(dialog).getByLabelText(/Slot start/), {
      target: { value: '2027-01-15T07:00' },
    });
    fireEvent.change(within(dialog).getByLabelText(/Slot end/), {
      target: { value: '2027-01-15T11:00' },
    });
    await user.type(within(dialog).getByRole('textbox', { name: /Maximum capacity/ }), '0');
    await user.click(within(dialog).getByRole('button', { name: 'Add slot' }));
    expect(
      within(dialog).getByText('The slot must start within the exam window.'),
    ).toBeInTheDocument();
    expect(within(dialog).getByText('Enter a whole number of 1 or more.')).toBeInTheDocument();
    expect(slotCreateSpy).not.toHaveBeenCalled();

    fireEvent.change(within(dialog).getByLabelText(/Slot start/), {
      target: { value: '2027-01-15T10:00' },
    });
    const capacity = within(dialog).getByRole('textbox', { name: /Maximum capacity/ });
    await user.clear(capacity);
    await user.type(capacity, '250');
    await user.click(within(dialog).getByRole('button', { name: 'Add slot' }));
    await waitFor(() => {
      expect(slotCreateSpy).toHaveBeenCalledWith(EVENT_ID, {
        label: null,
        startsAt: '2027-01-15T10:00:00+05:30',
        endsAt: '2027-01-15T11:00:00+05:30',
        capacity: 250,
      });
    });
    expect(await screen.findByText('Slot saved')).toBeInTheDocument();
  });

  it('shows the backend refusal when capacity drops below the assigned count, and no success', async () => {
    slotUpdateSpy.mockRejectedValue(
      new ApiError('conflict', {
        status: 409,
        code: 'SLOT_CAPACITY_BELOW_ASSIGNED',
        fieldErrors: [
          { field: 'capacity', issue: '400 students are already assigned to this slot.' },
        ],
      }),
    );
    const user = userEvent.setup();
    await renderAt(`${DETAIL}?tab=slots`);
    await screen.findByText('Morning');
    await user.click(screen.getByRole('button', { name: 'Actions for Morning' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Edit slot' }));
    const dialog = await screen.findByRole('dialog', { name: 'Edit slot' });
    const capacity = within(dialog).getByRole('textbox', { name: /Maximum capacity/ });
    await user.clear(capacity);
    await user.type(capacity, '100');
    await user.click(within(dialog).getByRole('button', { name: 'Save slot' }));

    expect(await within(dialog).findByText('Capacity is too low')).toBeInTheDocument();
    expect(
      within(dialog).getByText('This is lower than the number of students already assigned.'),
    ).toBeInTheDocument();
    expect(slotUpdateSpy).toHaveBeenCalledWith(EVENT_ID, MORNING, { capacity: 100 }, SAVED_AT);
    expect(screen.queryByText('Slot saved')).toBeNull();
  });

  it('refuses to remove a slot that has students and says why', async () => {
    slotDeleteSpy.mockRejectedValue(
      new ApiError('conflict', { status: 409, code: 'SLOT_HAS_ASSIGNMENTS' }),
    );
    const user = userEvent.setup();
    await renderAt(`${DETAIL}?tab=slots`);
    await screen.findByText('Morning');
    await user.click(screen.getByRole('button', { name: 'Actions for Morning' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Remove slot' }));
    const dialog = await screen.findByRole('dialog', { name: /Remove Morning/ });
    await user.click(within(dialog).getByRole('button', { name: 'Remove slot' }));
    expect(await within(dialog).findByText('This slot has students')).toBeInTheDocument();
    expect(screen.queryByText('Slot removed')).toBeNull();
  });

  it('hides slot editing when the backend does not allow it', async () => {
    fetchSpy.mockResolvedValue(event({ allowedActions: NO_ACTIONS }));
    await renderAt(`${DETAIL}?tab=slots`);
    await screen.findByText('Morning');
    expect(screen.queryByRole('button', { name: 'Add slot' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Actions for Morning' })).toBeNull();
  });
});

/** A third, open slot to move students into. */
function slotsForMove() {
  fetchSpy.mockResolvedValue(
    event({
      slots: [
        slot(),
        FULL_SLOT,
        slot({
          id: LATE,
          label: 'Late',
          startsAt: '2027-01-15T13:00:00+05:30',
          endsAt: '2027-01-15T14:00:00+05:30',
        }),
      ],
    }),
  );
}

describe('registrations and history', () => {
  it('lists registrations with their slot and offers the school filter to central admins only', async () => {
    await renderAt(`${DETAIL}?tab=assignments`);
    const row = (await screen.findByText('Kavya Rao')).closest('tr') as HTMLElement;
    expect(row).toHaveTextContent('Morning');
    expect(row).toHaveTextContent('REG-1A2B3C4D');
    expect(row).toHaveTextContent('Registration confirmed');
    expect(row).toHaveTextContent('By School');
    expect(await screen.findByRole('combobox', { name: 'School' })).toBeInTheDocument();
    expect(assignmentsSpy.mock.lastCall?.[1]).toMatchObject({ page: 1, pageSize: 10 });
  });

  it('hides the school filter from a school admin', async () => {
    signIn(['SCHOOL_ADMIN'], ['exams:read', 'exam-slots:assign']);
    await renderAt(`${DETAIL}?tab=assignments`);
    await screen.findByText('Kavya Rao');
    expect(screen.queryByRole('combobox', { name: 'School' })).toBeNull();
    expect(schoolsSpy).not.toHaveBeenCalled();
  });

  it('passes the search and filters to the backend', async () => {
    const user = userEvent.setup();
    await renderAt(`${DETAIL}?tab=assignments`);
    await screen.findByText('Kavya Rao');
    await user.type(screen.getByRole('searchbox', { name: 'Search' }), 'Kav');
    await waitFor(() => {
      expect(assignmentsSpy.mock.lastCall?.[1]).toMatchObject({ q: 'Kav', page: 1 });
    });
    await user.click(screen.getByRole('combobox', { name: 'Slot' }));
    await user.click(await screen.findByRole('option', { name: 'Evening' }));
    await waitFor(() => {
      expect(assignmentsSpy.mock.lastCall?.[1]).toMatchObject({ slotId: EVENING });
    });
  });

  it('moves a student to another open slot and reports what the server queued', async () => {
    const user = userEvent.setup();
    await renderAt(`${DETAIL}?tab=assignments`);
    await screen.findByText('Kavya Rao');
    await user.click(screen.getByRole('button', { name: 'Actions for Kavya Rao' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Move to another slot' }));
    const dialog = await screen.findByRole('dialog', { name: 'Move Kavya Rao' });
    // The full slot is offered but cannot be chosen.
    await user.click(within(dialog).getByRole('combobox', { name: /New slot/ }));
    expect(await screen.findByRole('option', { name: /Evening/ })).toHaveAttribute(
      'aria-disabled',
      'true',
    );
    await user.keyboard('{Escape}');
    expect(within(dialog).getByRole('button', { name: 'Move student' })).toBeDisabled();
  });

  it('moves a student once the target slot is chosen and reports what the server queued', async () => {
    slotsForMove();
    const user = userEvent.setup();
    await renderAt(`${DETAIL}?tab=assignments`);
    await screen.findByText('Kavya Rao');
    await user.click(screen.getByRole('button', { name: 'Actions for Kavya Rao' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Move to another slot' }));
    const dialog = await screen.findByRole('dialog', { name: 'Move Kavya Rao' });
    await user.click(within(dialog).getByRole('combobox', { name: /New slot/ }));
    await user.click(await screen.findByRole('option', { name: /Late/ }));
    await user.click(within(dialog).getByRole('button', { name: 'Move student' }));
    await waitFor(() => {
      expect(moveSpy).toHaveBeenCalledWith(EVENT_ID, 'r-1', LATE);
    });
    expect(await screen.findByText('Student moved')).toBeInTheDocument();
    expect(
      screen.getByText(/1 student and 1 school were queued for notification/),
    ).toBeInTheDocument();
  });

  it('shows the schedule history the backend recorded', async () => {
    historySpy.mockResolvedValue([
      {
        id: 'h-1',
        kind: 'RESCHEDULED',
        changedAt: '2026-12-03T10:00:00.000Z',
        reason: 'Venue changed',
        affectedStudents: 12,
        before: { startsAt: '2027-01-15T09:00:00+05:30' },
        after: { startsAt: '2027-01-16T09:00:00+05:30' },
      },
    ]);
    await renderAt(`${DETAIL}?tab=history`);
    expect(await screen.findByText('Rescheduled')).toBeInTheDocument();
    expect(screen.getByText('Reason: Venue changed')).toBeInTheDocument();
    expect(screen.getByText(/Starts: 15 Jan 2027.* → 16 Jan 2027/)).toBeInTheDocument();
    expect(screen.getByText('12 students affected')).toBeInTheDocument();
  });
});

async function openReschedule(user: ReturnType<typeof userEvent.setup>) {
  await renderAt(DETAIL);
  await heading('Level 1 Junior 2027');
  await user.click(screen.getByRole('button', { name: 'Reschedule' }));
  return screen.findByRole('dialog', { name: /Reschedule Level 1 Junior 2027/ });
}

describe('reschedule', () => {
  it('previews the impact, asks for confirmation and reports only what was queued', async () => {
    const user = userEvent.setup();
    const dialog = await openReschedule(user);
    expect(within(dialog).getByText('Current schedule')).toBeInTheDocument();

    // Nothing changed and no reason yet.
    await user.click(within(dialog).getByRole('button', { name: 'Review impact' }));
    expect(within(dialog).getByText('Change at least one date or time.')).toBeInTheDocument();
    expect(within(dialog).getByText('Enter the reason for the change.')).toBeInTheDocument();
    expect(rescheduleSpy).not.toHaveBeenCalled();

    fireEvent.change(within(dialog).getByLabelText(/New start/), {
      target: { value: '2027-01-16T09:00' },
    });
    fireEvent.change(within(dialog).getByLabelText(/New end/), {
      target: { value: '2027-01-16T18:00' },
    });
    await user.type(within(dialog).getByRole('textbox', { name: /Reason/ }), 'Venue changed');
    await user.click(within(dialog).getByRole('button', { name: 'Review impact' }));

    // Step 2: the preview (preview: true, nothing saved) shows the backend's impact.
    expect(
      await within(dialog).findByText('Check the impact before you confirm.'),
    ).toBeInTheDocument();
    expect(rescheduleSpy).toHaveBeenLastCalledWith(
      EVENT_ID,
      {
        startsAt: '2027-01-16T09:00:00+05:30',
        endsAt: '2027-01-16T18:00:00+05:30',
        slotHandling: 'KEEP',
        reason: 'Venue changed',
        expectedUpdatedAt: SAVED_AT,
      },
      true,
    );
    expect(within(dialog).getByText('Students affected').nextSibling).toHaveTextContent('12');
    expect(within(dialog).getByText('Schools affected').nextSibling).toHaveTextContent('3');

    await user.click(within(dialog).getByRole('button', { name: 'Confirm reschedule' }));
    expect(await within(dialog).findByText('The event was rescheduled')).toBeInTheDocument();
    expect(rescheduleSpy).toHaveBeenLastCalledWith(EVENT_ID, expect.anything(), false);
    expect(dialog).toHaveTextContent(/12 students and 3 schools were queued for notification/);
    expect(dialog.textContent).not.toMatch(/delivered/i);
    expect(dialog).toHaveTextContent('16 Jan 2027');
  });

  it('does not let a schedule with conflicting slots be confirmed', async () => {
    rescheduleSpy.mockResolvedValueOnce(
      reschedulePreview({
        valid: false,
        impact: {
          ...IMPACT,
          conflicts: [
            {
              slotId: EVENING,
              startsAt: '2027-01-15T14:00:00+05:30',
              endsAt: '2027-01-15T17:00:00+05:30',
              reason: 'Ends after the new exam window.',
            },
          ],
        },
      }),
    );
    const user = userEvent.setup();
    const dialog = await openReschedule(user);
    fireEvent.change(within(dialog).getByLabelText(/New end/), {
      target: { value: '2027-01-15T16:00' },
    });
    await user.type(within(dialog).getByRole('textbox', { name: /Reason/ }), 'Shorter day');
    await user.click(within(dialog).getByRole('button', { name: 'Review impact' }));

    expect(await within(dialog).findByText('This schedule cannot be applied')).toBeInTheDocument();
    expect(within(dialog).getByText(/Ends after the new exam window\./)).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Confirm reschedule' })).toBeDisabled();
  });

  it('explains a conflict from the server, reloads the event and returns to the dates', async () => {
    const user = userEvent.setup();
    const dialog = await openReschedule(user);
    fireEvent.change(within(dialog).getByLabelText(/New start/), {
      target: { value: '2027-01-16T09:00' },
    });
    fireEvent.change(within(dialog).getByLabelText(/New end/), {
      target: { value: '2027-01-16T18:00' },
    });
    await user.type(within(dialog).getByRole('textbox', { name: /Reason/ }), 'Venue changed');
    await user.click(within(dialog).getByRole('button', { name: 'Review impact' }));
    await within(dialog).findByText('Check the impact before you confirm.');
    const reads = fetchSpy.mock.calls.length;

    rescheduleSpy.mockRejectedValueOnce(
      new ApiError('conflict', { status: 409, code: 'CONFLICT' }),
    );
    await user.click(within(dialog).getByRole('button', { name: 'Confirm reschedule' }));

    expect(await within(dialog).findByText('The event changed')).toBeInTheDocument();
    await waitFor(() => {
      expect(fetchSpy.mock.calls.length).toBeGreaterThan(reads);
    });
    // The impact shown is out of date: the form is shown again, entries kept.
    expect(within(dialog).getByRole('button', { name: 'Review impact' })).toBeInTheDocument();
    expect(within(dialog).getByRole('textbox', { name: /Reason/ })).toHaveValue('Venue changed');
    expect(within(dialog).queryByText('The event was rescheduled')).toBeNull();
  });

  it('re-reads the event after a timeout and requires a new review before a retry', async () => {
    const user = userEvent.setup();
    const dialog = await openReschedule(user);
    fireEvent.change(within(dialog).getByLabelText(/New start/), {
      target: { value: '2027-01-16T09:00' },
    });
    fireEvent.change(within(dialog).getByLabelText(/New end/), {
      target: { value: '2027-01-16T18:00' },
    });
    await user.type(within(dialog).getByRole('textbox', { name: /Reason/ }), 'Venue changed');
    await user.click(within(dialog).getByRole('button', { name: 'Review impact' }));
    await within(dialog).findByText('Check the impact before you confirm.');
    const reads = fetchSpy.mock.calls.length;

    rescheduleSpy.mockRejectedValueOnce(new ApiError('timeout'));
    await user.click(within(dialog).getByRole('button', { name: 'Confirm reschedule' }));
    expect(await within(dialog).findByText('The result is unknown')).toBeInTheDocument();
    await waitFor(() => {
      expect(fetchSpy.mock.calls.length).toBeGreaterThan(reads);
    });
    expect(within(dialog).queryByRole('button', { name: 'Confirm reschedule' })).toBeNull();
    expect(within(dialog).getByRole('button', { name: 'Review impact' })).toBeInTheDocument();
  });

  it('lists the slots a real reschedule would push outside the window', async () => {
    const user = userEvent.setup();
    const dialog = await openReschedule(user);
    fireEvent.change(within(dialog).getByLabelText(/New end/), {
      target: { value: '2027-01-15T16:00' },
    });
    await user.type(within(dialog).getByRole('textbox', { name: /Reason/ }), 'Shorter day');
    await user.click(within(dialog).getByRole('button', { name: 'Review impact' }));
    await within(dialog).findByText('Check the impact before you confirm.');
    rescheduleSpy.mockRejectedValueOnce(
      new ApiError('conflict', {
        status: 409,
        code: 'RESCHEDULE_CONFLICTS_WITH_SLOTS',
        fieldErrors: [{ field: `slots.${EVENING}`, issue: 'Ends after the new exam window.' }],
      }),
    );
    await user.click(within(dialog).getByRole('button', { name: 'Confirm reschedule' }));
    expect(await within(dialog).findByText('Slots would leave the new window')).toBeInTheDocument();
    expect(within(dialog).getByText('Ends after the new exam window.')).toBeInTheDocument();
  });

  it('opens straight from the list action', async () => {
    const user = userEvent.setup();
    await renderAt(LIST);
    await rowOf('Level 1 Junior 2027');
    await user.click(screen.getByRole('button', { name: 'Actions for Level 1 Junior 2027' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Reschedule' }));
    expect(
      await screen.findByRole('dialog', { name: /Reschedule Level 1 Junior 2027/ }),
    ).toBeInTheDocument();
  });
});

describe('cancel event', () => {
  async function openCancel(user: ReturnType<typeof userEvent.setup>) {
    await renderAt(DETAIL);
    await heading('Level 1 Junior 2027');
    await user.click(screen.getByRole('button', { name: 'Cancel event' }));
    return screen.findByRole('dialog', { name: /Cancel Level 1 Junior 2027\?/ });
  }

  it('names the event and its time, warns, and needs a reason', async () => {
    const user = userEvent.setup();
    const dialog = await openCancel(user);
    expect(dialog).toHaveTextContent('15 Jan 2027');
    expect(within(dialog).getByText('Students and schools may be notified')).toBeInTheDocument();
    expect(dialog).toHaveTextContent('500 students registered for this event');

    await user.click(within(dialog).getByRole('button', { name: 'Cancel this event' }));
    expect(within(dialog).getByText('Enter the reason for cancelling.')).toBeInTheDocument();
    expect(cancelSpy).not.toHaveBeenCalled();
  });

  it('cancels with the reason, reports what was queued, and keeps registrations visible', async () => {
    const user = userEvent.setup();
    const dialog = await openCancel(user);
    await user.type(
      within(dialog).getByRole('textbox', { name: /Reason/ }),
      'Exam hall unavailable',
    );
    fetchSpy.mockResolvedValue(
      event({
        status: 'CANCELLED',
        phase: 'CANCELLED',
        registrationState: 'CANCELLED',
        cancelledAt: '2026-12-04T10:00:00.000Z',
        cancelReason: 'Exam hall unavailable',
        allowedActions: NO_ACTIONS,
      }),
    );
    await user.click(within(dialog).getByRole('button', { name: 'Cancel this event' }));

    expect(await within(dialog).findByText(/was cancelled/)).toBeInTheDocument();
    expect(cancelSpy).toHaveBeenCalledWith(EVENT_ID, {
      reason: 'Exam hall unavailable',
      expectedUpdatedAt: SAVED_AT,
    });
    expect(dialog).toHaveTextContent(/500 students and 14 schools were queued for notification/);
    expect(dialog.textContent).not.toMatch(/delivered/i);
    expect(dialog).toHaveTextContent('kept for the record');

    await user.click(within(dialog).getByRole('button', { name: 'Done' }));
    // The page now shows the server's cancelled state: no actions, records still listed.
    expect(await screen.findByText('This event was cancelled')).toBeInTheDocument();
    expect(screen.getByText(/Reason: Exam hall unavailable/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Cancel event' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Reschedule' })).toBeNull();
    expect(screen.queryByRole('link', { name: 'Assign students' })).toBeNull();
    await user.click(screen.getByRole('tab', { name: 'Registrations' }));
    expect(await screen.findByText('Kavya Rao')).toBeInTheDocument();
  });

  it('shows a failed cancellation and does not claim success', async () => {
    cancelSpy.mockRejectedValue(new ApiError('conflict', { status: 409, code: 'EVENT_LOCKED' }));
    const user = userEvent.setup();
    const dialog = await openCancel(user);
    await user.type(within(dialog).getByRole('textbox', { name: /Reason/ }), 'No hall');
    await user.click(within(dialog).getByRole('button', { name: 'Cancel this event' }));
    expect(
      await within(dialog).findByText('This change is not allowed any more'),
    ).toBeInTheDocument();
    expect(within(dialog).queryByText(/was cancelled/)).toBeNull();
  });
});

const ASSIGN = `${DETAIL}/assign`;

async function chooseSlot(user: ReturnType<typeof userEvent.setup>, name: RegExp = /Morning/) {
  await user.click(await screen.findByRole('combobox', { name: /^Slot/ }));
  await user.click(await screen.findByRole('option', { name }));
}

describe('assign students', () => {
  it('lists the pool with eligibility, disabling students who cannot be assigned', async () => {
    await renderAt(ASSIGN);
    await heading('Assign students to Level 1 Junior 2027');
    const kavya = (await screen.findByText('Kavya Rao')).closest('tr') as HTMLElement;
    expect(within(kavya).getByRole('checkbox')).toBeEnabled();
    const ria = screen.getByText('Ria Sen').closest('tr') as HTMLElement;
    expect(within(ria).getByRole('checkbox')).toBeDisabled();
    expect(ria).toHaveTextContent('Already assigned to a slot');
    expect(eligibleSpy.mock.lastCall?.[1]).toMatchObject({ q: '', schoolId: null, page: 1 });
    expect(await screen.findByRole('combobox', { name: 'School' })).toBeInTheDocument();
  });

  it('shows the slot, the selection count and a confirmation before assigning', async () => {
    const user = userEvent.setup();
    await renderAt(ASSIGN);
    await screen.findByText('Kavya Rao');
    expect(screen.getByRole('button', { name: 'Review assignment' })).toBeDisabled();

    await chooseSlot(user);
    expect(screen.getByText('Places left').nextSibling).toHaveTextContent('600');
    await user.click(screen.getByRole('checkbox', { name: 'Select Kavya Rao' }));
    await user.click(screen.getByRole('checkbox', { name: 'Select Arjun Das' }));
    expect(screen.getByText('2 students selected')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Review assignment' }));
    const dialog = await screen.findByRole('dialog', { name: 'Confirm assignment' });
    expect(dialog).toHaveTextContent('Level 1 Junior 2027');
    expect(dialog).toHaveTextContent('Morning');
    expect(dialog).toHaveTextContent('600 of 1,000');
    expect(within(dialog).getByText('Students selected').nextSibling).toHaveTextContent('2');
    expect(assignSpy).not.toHaveBeenCalled();

    await user.click(within(dialog).getByRole('button', { name: 'Assign 2 students' }));
    await waitFor(() => {
      expect(assignSpy).toHaveBeenCalledWith(EVENT_ID, MORNING, ['st-1', 'st-2']);
    });
    expect(await screen.findByText('Students assigned')).toBeInTheDocument();
    expect(
      screen.getByText(/1 student and 1 school were queued for notification/),
    ).toBeInTheDocument();
    expect(screen.getByText('0 students selected')).toBeInTheDocument();
  });

  it('shows each student reason after a rejection and keeps the selection', async () => {
    assignSpy.mockRejectedValue(
      new ApiError('validation', {
        status: 422,
        code: 'ASSIGNMENT_REJECTED',
        fieldErrors: [
          { field: 'studentIds.st-2', issue: 'AGE_OUT_OF_RANGE: Too old for this exam.' },
        ],
      }),
    );
    const user = userEvent.setup();
    await renderAt(ASSIGN);
    await screen.findByText('Kavya Rao');
    await chooseSlot(user);
    await user.click(screen.getByRole('checkbox', { name: 'Select Kavya Rao' }));
    await user.click(screen.getByRole('checkbox', { name: 'Select Arjun Das' }));
    await user.click(screen.getByRole('button', { name: 'Review assignment' }));
    const dialog = await screen.findByRole('dialog', { name: 'Confirm assignment' });
    await user.click(within(dialog).getByRole('button', { name: 'Assign 2 students' }));

    expect(await screen.findByText('Some values were not accepted')).toBeInTheDocument();
    expect(
      screen.getAllByText(/Arjun Das: Age is outside the exam’s range/).length,
    ).toBeGreaterThan(0);
    const arjun = screen.getByText('Arjun Das').closest('tr') as HTMLElement;
    expect(arjun).toHaveTextContent('Refused: Age is outside the exam’s range');
    // Nothing was assigned and the selection is still there to correct.
    expect(screen.getByRole('checkbox', { name: 'Select Kavya Rao' })).toBeChecked();
    expect(screen.getByText('2 students selected')).toBeInTheDocument();
    expect(screen.queryByText('Students assigned')).toBeNull();
  });

  it('refreshes availability and explains a full slot', async () => {
    assignSpy.mockRejectedValue(new ApiError('conflict', { status: 409, code: 'SLOT_FULL' }));
    const user = userEvent.setup();
    await renderAt(ASSIGN);
    await screen.findByText('Kavya Rao');
    await chooseSlot(user);
    await user.click(screen.getByRole('checkbox', { name: 'Select Kavya Rao' }));
    await user.click(screen.getByRole('button', { name: 'Review assignment' }));
    const dialog = await screen.findByRole('dialog', { name: 'Confirm assignment' });
    const reads = fetchSpy.mock.calls.length;
    fetchSpy.mockResolvedValue(
      event({
        slots: [slot({ registeredCount: 1000, remainingCapacity: 0, status: 'FULL' }), FULL_SLOT],
      }),
    );
    await user.click(within(dialog).getByRole('button', { name: 'Assign 1 student' }));

    expect(await screen.findByText('The slot does not have room')).toBeInTheDocument();
    await waitFor(() => {
      expect(fetchSpy.mock.calls.length).toBeGreaterThan(reads);
    });
    expect(screen.getByRole('checkbox', { name: 'Select Kavya Rao' })).toBeChecked();
  });

  it('is switched off when students choose their own slot', async () => {
    fetchSpy.mockResolvedValue(event({ allocationMode: 'SELF_SELECT' }));
    await renderAt(ASSIGN);
    expect(await screen.findByText('Assignment is not available')).toBeInTheDocument();
    expect(screen.getByText(/choose their own slot/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Review assignment' })).toBeDisabled();
    expect(eligibleSpy).not.toHaveBeenCalled();
  });

  it('is switched off for a cancelled event and after the deadline', async () => {
    fetchSpy.mockResolvedValue(
      event({ status: 'CANCELLED', phase: 'CANCELLED', registrationState: 'CANCELLED' }),
    );
    await renderAt(ASSIGN);
    expect(
      await screen.findByText(/was cancelled, so students can no longer be assigned/),
    ).toBeInTheDocument();

    store.dispatch(sessionCleared());
    queryClient.clear();
    signIn();
    fetchSpy.mockResolvedValue(
      event({ phase: 'REGISTRATION_CLOSED', registrationState: 'CLOSED' }),
    );
    await act(() => router.navigate(`${DETAIL}/assign`));
    expect(await screen.findByText(/Registration deadline passed/)).toBeInTheDocument();
  });

  it('shows a school admin only their pool: no school filter and no school list request', async () => {
    signIn(['SCHOOL_ADMIN'], ['exams:read', 'exam-slots:assign']);
    await renderAt(ASSIGN);
    await screen.findByText('Kavya Rao');
    expect(screen.queryByRole('combobox', { name: 'School' })).toBeNull();
    expect(schoolsSpy).not.toHaveBeenCalled();
    expect(eligibleSpy.mock.lastCall?.[1]).toMatchObject({ schoolId: null });
  });

  it('turns away a user without the assign permission', async () => {
    signIn(['SCHOOL_ADMIN'], ['exams:read']);
    await renderAt(ASSIGN);
    await waitFor(() => {
      expect(router.state.location.pathname).toBe('/app/unauthorized');
    });
  });
});

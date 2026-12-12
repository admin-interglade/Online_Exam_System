import { matchRoutes } from 'react-router';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, type MockInstance, vi } from 'vitest';

import { App } from '@/app/App';
import { queryClient } from '@/app/providers/app-services';
import { AppProviders } from '@/app/providers/AppProviders';
import { router, routes } from '@/app/routes/router';
import { safeNotificationLink } from '@/features/notifications/notification-model';
import { ApiError } from '@/services/api/api-error';
import { studentExamEventService } from '@/services/exam-scheduling/exam-scheduling-service';
import { store } from '@/store';
import { sessionCleared, sessionEstablished } from '@/store/slices/auth-slice';
import { notificationDismissed, notificationsSlice } from '@/store/slices/notifications-slice';
import { type SessionUser } from '@/types/auth';
import {
  type EventSlot,
  type MyRegistration,
  type StudentExamEvent,
  type StudentExamEventDetail,
} from '@/types/exam-scheduling';

import {
  canChooseSlot,
  formatStudentDateTime,
  type StudentState,
  studentState,
} from './student-event-model';

vi.setConfig({ testTimeout: 30_000 });

const EVENT_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const LIST = '/app/student/exam-events';
const DETAIL = `${LIST}/${EVENT_ID}`;
const MORNING = '44444444-4444-4444-8444-444444444444';
const EVENING = '44444444-4444-4444-8444-555555555555';
const SAVED_AT = '2026-12-02T10:00:00.000Z';

const slot = (overrides: Partial<EventSlot> = {}): EventSlot => ({
  id: MORNING,
  eventId: EVENT_ID,
  label: 'Morning',
  startsAt: '2027-01-15T09:00:00+05:30',
  endsAt: '2027-01-15T12:00:00+05:30',
  capacity: 1000,
  registeredCount: null,
  remainingCapacity: 12,
  status: 'OPEN',
  updatedAt: null,
  ...overrides,
});
const FULL = slot({
  id: EVENING,
  label: 'Evening',
  startsAt: '2027-01-15T14:00:00+05:30',
  endsAt: '2027-01-15T17:00:00+05:30',
  remainingCapacity: 0,
  status: 'FULL',
});

const mine = (overrides: Partial<MyRegistration> = {}): MyRegistration => ({
  registrationId: 'r-1',
  reference: 'REG-1A2B3C4D',
  status: 'CONFIRMED',
  slot: {
    id: MORNING,
    label: 'Morning',
    startsAt: '2027-01-15T09:00:00+05:30',
    endsAt: '2027-01-15T12:00:00+05:30',
    status: 'OPEN',
  },
  assignedAt: '2026-12-03T10:00:00.000Z',
  ...overrides,
});

const event = (overrides: Partial<StudentExamEvent> = {}): StudentExamEvent => ({
  id: EVENT_ID,
  code: 'EV-20270115-AB12',
  name: 'Level 1 Junior 2027',
  status: 'PUBLISHED',
  phase: 'REGISTRATION_OPEN',
  registrationState: 'OPEN',
  templateVersion: null,
  category: { id: 'cat-1', name: 'Junior' },
  level: { id: 'lvl-1', name: 'Level 1', sequence: 1 },
  startsAt: '2027-01-15T09:00:00+05:30',
  endsAt: '2027-01-15T18:00:00+05:30',
  registrationOpensAt: null,
  registrationClosesAt: '2027-01-10T23:59:00+05:30',
  allocationMode: 'SELF_SELECT',
  durationMinutes: 60,
  totalMarks: 70,
  passMarks: 28,
  cancelledAt: null,
  cancelReason: null,
  slotCount: 2,
  availableSlotCount: 1,
  capacity: null,
  registeredCount: null,
  assignedCount: null,
  createdAt: SAVED_AT,
  updatedAt: SAVED_AT,
  allowedActions: null,
  eligibility: { eligible: true, reason: null },
  myRegistration: null,
  ...overrides,
});

const detail = (overrides: Partial<StudentExamEvent> = {}): StudentExamEventDetail => ({
  ...event(overrides),
  slots: [slot(), FULL],
});

function signIn(
  permissions = ['exams:read', 'exam-slots:select'],
  roles: SessionUser['roles'] = ['STUDENT'],
) {
  store.dispatch(
    sessionEstablished({
      id: 'student-1',
      displayName: 'Kavya Rao',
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

let listSpy: MockInstance;
let fetchSpy: MockInstance;
let registerSpy: MockInstance;

beforeEach(() => {
  queryClient.clear();
  signIn();
  listSpy = vi
    .spyOn(studentExamEventService, 'fetchEvents')
    .mockResolvedValue({ items: [event()], page: null });
  fetchSpy = vi.spyOn(studentExamEventService, 'fetchEvent').mockResolvedValue(detail());
  registerSpy = vi.spyOn(studentExamEventService, 'register').mockResolvedValue({
    registrationId: 'r-9',
    reference: 'REG-9Z8Y7X6W',
    status: 'CONFIRMED',
    confirmedAt: '2026-12-04T10:00:00.000Z',
    eventName: 'Level 1 Junior 2027',
    slot: slot(),
  });
});

afterEach(() => {
  vi.restoreAllMocks();
  for (const toast of notificationsSlice.selectSlice(store.getState()).items) {
    store.dispatch(notificationDismissed(toast.id));
  }
  store.dispatch(sessionCleared());
});

describe('student dates', () => {
  it('shows an instant with the name of the zone it is shown in', () => {
    const text = formatStudentDateTime('2027-01-15T09:00:00+05:30');
    expect(text).toMatch(/15 Jan 2027/);
    expect(text).toMatch(/GMT|UTC|IST|[+-]\d/);
    expect(formatStudentDateTime(null)).toBe('—');
    expect(formatStudentDateTime('nonsense')).toBe('—');
  });
});

describe('the student state of an event', () => {
  const label = (overrides: Partial<StudentExamEvent>): StudentState['label'] =>
    studentState(event(overrides)).label;

  it('reads the server fields instead of computing from dates', () => {
    expect(label({})).toBe('Registration open');
    expect(label({ registrationState: 'CLOSED', phase: 'REGISTRATION_CLOSED' })).toBe(
      'Registration deadline passed',
    );
    expect(label({ registrationState: 'NOT_YET_OPEN', phase: 'SCHEDULED' })).toBe(
      'Not yet open for registration',
    );
    expect(label({ registrationState: 'CANCELLED', phase: 'CANCELLED' })).toBe('Event cancelled');
    expect(label({ registrationState: 'UNAVAILABLE' })).toBe('Event unavailable');
    expect(label({ eligibility: { eligible: false, reason: 'AGE_OUT_OF_RANGE' } })).toBe(
      'Not eligible',
    );
    expect(label({ myRegistration: mine() })).toBe('Registration confirmed');
    expect(label({ myRegistration: mine({ status: 'PENDING_PAYMENT' }) })).toBe(
      'Slot chosen, payment pending',
    );
    expect(label({ myRegistration: mine({ slot: null }) })).toBe('Registered, no slot yet');
    expect(label({ phase: 'COMPLETED', registrationState: 'CLOSED' })).toBe('Completed');
    expect(label({ phase: 'COMPLETED', registrationState: 'CLOSED', myRegistration: mine() })).toBe(
      'Completed',
    );
  });

  it('keeps a cancelled event cancelled even for a registered student', () => {
    const state = studentState(
      event({ phase: 'CANCELLED', registrationState: 'CANCELLED', myRegistration: mine() }),
    );
    expect(state.label).toBe('Event cancelled');
    expect(state.detail).toMatch(/kept for the record/);
  });

  it('offers slot choice only for an open, eligible, self-select event without a slot yet', () => {
    expect(canChooseSlot(event())).toBe(true);
    expect(canChooseSlot(event({ allocationMode: 'ADMIN_ASSIGNED' }))).toBe(false);
    expect(canChooseSlot(event({ registrationState: 'CLOSED' }))).toBe(false);
    expect(canChooseSlot(event({ phase: 'CANCELLED', registrationState: 'CANCELLED' }))).toBe(
      false,
    );
    expect(
      canChooseSlot(event({ eligibility: { eligible: false, reason: 'ACCOUNT_INACTIVE' } })),
    ).toBe(false);
    expect(canChooseSlot(event({ myRegistration: mine() }))).toBe(false);
    expect(canChooseSlot(event({ myRegistration: mine({ slot: null }) }))).toBe(true);
  });
});

describe('student exam schedule', () => {
  it('lists the events with where the student stands', async () => {
    listSpy.mockResolvedValue({
      items: [
        event(),
        event({
          id: 'ev-2',
          name: 'Level 2 Junior 2027',
          phase: 'CANCELLED',
          registrationState: 'CANCELLED',
        }),
        event({
          id: 'ev-3',
          name: 'Level 1 Winter',
          registrationState: 'CLOSED',
          phase: 'REGISTRATION_CLOSED',
        }),
        event({
          id: 'ev-4',
          name: 'Level 1 Spring',
          registrationState: 'NOT_YET_OPEN',
          phase: 'SCHEDULED',
        }),
        event({ id: 'ev-5', name: 'Level 1 Mock', myRegistration: mine() }),
      ],
      page: { page: 1, pageSize: 20, totalItems: 5, totalPages: 1 },
    });
    await renderAt(LIST);
    await screen.findByRole('heading', { name: 'Exam schedule', level: 1 });
    const card = async (name: string) =>
      (await screen.findByRole('link', { name })).closest('article') as HTMLElement;
    expect(await card('Level 1 Junior 2027')).toHaveTextContent('Registration open');
    expect(await card('Level 2 Junior 2027')).toHaveTextContent('Event cancelled');
    expect(await card('Level 1 Winter')).toHaveTextContent('Registration deadline passed');
    expect(await card('Level 1 Spring')).toHaveTextContent('Not yet open for registration');
    const registered = await card('Level 1 Mock');
    expect(registered).toHaveTextContent('Registration confirmed');
    expect(registered).toHaveTextContent('Your slot:');
    expect(await card('Level 1 Junior 2027')).toHaveTextContent('Registration deadline:');
  });

  it('asks for the first page and offers more when the server has more events', async () => {
    listSpy.mockResolvedValue({
      items: [event()],
      page: { page: 1, pageSize: 20, totalItems: 45, totalPages: 3 },
    });
    const user = userEvent.setup();
    await renderAt(LIST);
    await screen.findByRole('link', { name: 'Level 1 Junior 2027' });
    expect(listSpy.mock.calls[0]?.[0]).toEqual({ page: 1, pageSize: 20 });
    await user.click(await screen.findByRole('button', { name: 'Next page' }));
    await waitFor(() => {
      expect(listSpy.mock.lastCall?.[0]).toEqual({ page: 2, pageSize: 20 });
    });
  });

  it('shows an empty state when nothing is scheduled', async () => {
    listSpy.mockResolvedValue({ items: [], page: null });
    await renderAt(LIST);
    expect(await screen.findByText('No exams scheduled yet')).toBeInTheDocument();
  });

  it('shows an error state when the schedule cannot be loaded', async () => {
    listSpy.mockRejectedValue(new ApiError('unknown', { status: 400 }));
    await renderAt(LIST);
    expect(await screen.findByText("We couldn't load the exam schedule")).toBeInTheDocument();
  });

  it('turns away users who are not students', async () => {
    store.dispatch(sessionCleared());
    signIn(['exams:read'], ['SCHOOL_ADMIN']);
    await renderAt(LIST);
    await waitFor(() => {
      expect(router.state.location.pathname).toBe('/app/unauthorized');
    });
    expect(listSpy).not.toHaveBeenCalled();
  });

  it('is a link target for in-app notifications about the event', () => {
    const known = (path: string) => {
      const last = matchRoutes(routes, path)?.at(-1);
      return last !== undefined && last.route.path !== '*';
    };
    expect(safeNotificationLink(DETAIL, known)).toBe(DETAIL);
    expect(safeNotificationLink(`/app/exam-scheduling/${EVENT_ID}`, known)).toBe(
      `/app/exam-scheduling/${EVENT_ID}`,
    );
  });
});

describe('student exam event', () => {
  it('shows each slot with its availability, and says that looking reserves nothing', async () => {
    await renderAt(DETAIL);
    await screen.findByRole('heading', { name: 'Level 1 Junior 2027', level: 1 });
    expect(screen.getByText(/Looking at a slot does not reserve a place/)).toBeInTheDocument();
    const slots = await screen.findByRole('list', { name: 'Slots' });
    const morning = within(slots).getByText('Morning').closest('li') as HTMLElement;
    expect(morning).toHaveTextContent('Available');
    expect(morning).toHaveTextContent('12 places left');
    const evening = within(slots).getByText('Evening').closest('li') as HTMLElement;
    expect(evening).toHaveTextContent('Full');
    expect(within(evening).getByRole('button', { name: 'Not available' })).toBeDisabled();
    expect(registerSpy).not.toHaveBeenCalled();
  });

  it('confirms before booking and then shows the event, slot and reference', async () => {
    const user = userEvent.setup();
    await renderAt(DETAIL);
    await user.click(await screen.findByRole('button', { name: 'Choose Morning' }));
    const dialog = await screen.findByRole('dialog', { name: 'Confirm your slot' });
    expect(dialog).toHaveTextContent('Level 1 Junior 2027');
    expect(dialog).toHaveTextContent('Morning');
    expect(registerSpy).not.toHaveBeenCalled();

    fetchSpy.mockResolvedValue(detail({ myRegistration: mine({ reference: 'REG-9Z8Y7X6W' }) }));
    await user.click(within(dialog).getByRole('button', { name: 'Confirm this slot' }));
    await waitFor(() => {
      expect(registerSpy).toHaveBeenCalledWith(EVENT_ID, MORNING);
    });
    const done = await screen.findByText('Your slot is booked');
    const alert = done.closest('[role="alert"], [role="status"], div') as HTMLElement;
    expect(alert.parentElement).toHaveTextContent('Level 1 Junior 2027');
    expect(alert.parentElement).toHaveTextContent('REG-9Z8Y7X6W');
    // The page re-read the event: the slot is now the student's own.
    expect((await screen.findAllByText('Your slot')).length).toBeGreaterThan(0);
    expect(screen.queryByRole('button', { name: 'Choose Morning' })).toBeNull();
  });

  it('refreshes availability and invites another choice when the slot filled up', async () => {
    registerSpy.mockRejectedValue(new ApiError('conflict', { status: 409, code: 'SLOT_FULL' }));
    const user = userEvent.setup();
    await renderAt(DETAIL);
    await user.click(await screen.findByRole('button', { name: 'Choose Morning' }));
    const dialog = await screen.findByRole('dialog', { name: 'Confirm your slot' });
    const reads = fetchSpy.mock.calls.length;
    fetchSpy.mockResolvedValue({
      ...detail(),
      slots: [
        slot({ remainingCapacity: 0, status: 'FULL' }),
        FULL,
        slot({ id: 'late', label: 'Late' }),
      ],
    });
    await user.click(within(dialog).getByRole('button', { name: 'Confirm this slot' }));

    expect(await screen.findByText('That slot just filled up')).toBeInTheDocument();
    expect(screen.getByText(/choose another slot/)).toBeInTheDocument();
    await waitFor(() => {
      expect(fetchSpy.mock.calls.length).toBeGreaterThan(reads);
    });
    // The dialog is closed, the refreshed slot is Full and another one can be chosen.
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(await screen.findByRole('button', { name: 'Choose Late' })).toBeEnabled();
    expect(screen.queryByText('Your slot is booked')).toBeNull();
  });

  it('books once even when the confirm button is pressed twice', async () => {
    let finish: () => void = () => undefined;
    registerSpy.mockReturnValue(
      new Promise((resolve) => {
        finish = () => {
          resolve({
            registrationId: 'r-9',
            reference: 'REG-9Z8Y7X6W',
            status: 'CONFIRMED',
            confirmedAt: null,
            eventName: 'Level 1 Junior 2027',
            slot: slot(),
          });
        };
      }),
    );
    const user = userEvent.setup();
    await renderAt(DETAIL);
    await user.click(await screen.findByRole('button', { name: 'Choose Morning' }));
    const dialog = await screen.findByRole('dialog', { name: 'Confirm your slot' });
    const confirm = within(dialog).getByRole('button', { name: 'Confirm this slot' });
    await user.click(confirm);
    await user.click(confirm);
    expect(registerSpy).toHaveBeenCalledTimes(1);
    await act(async () => {
      finish();
      await Promise.resolve();
    });
  });

  it.each([
    ['the deadline passed', { registrationState: 'CLOSED', phase: 'REGISTRATION_CLOSED' } as const],
    ['the event was cancelled', { registrationState: 'CANCELLED', phase: 'CANCELLED' } as const],
    [
      'registration is not open yet',
      { registrationState: 'NOT_YET_OPEN', phase: 'SCHEDULED' } as const,
    ],
    [
      'the student is not eligible',
      { eligibility: { eligible: false, reason: 'AGE_OUT_OF_RANGE' } } as const,
    ],
  ])('offers no slot to choose when %s', async (_name, overrides) => {
    fetchSpy.mockResolvedValue(detail(overrides));
    await renderAt(DETAIL);
    await screen.findByRole('list', { name: 'Slots' });
    expect(screen.queryByRole('button', { name: /^Choose / })).toBeNull();
  });

  it('shows the assigned slot when administrators or the school assign slots', async () => {
    fetchSpy.mockResolvedValue(
      detail({ allocationMode: 'ADMIN_ASSIGNED', myRegistration: mine() }),
    );
    await renderAt(DETAIL);
    expect(
      await screen.findByText('Registration confirmed', { selector: 'span, div, h3' }),
    ).toBeInTheDocument();
    expect(screen.getAllByText('Your slot').length).toBeGreaterThan(0);
    expect(screen.getByText('REG-1A2B3C4D')).toBeInTheDocument();
    expect(screen.queryByRole('list', { name: 'Slots' })).toBeNull();
    expect(screen.queryByRole('button', { name: /^Choose / })).toBeNull();
  });

  it('says that slots are assigned by others when the student has none yet', async () => {
    fetchSpy.mockResolvedValue(detail({ allocationMode: 'ADMIN_ASSIGNED' }));
    await renderAt(DETAIL);
    expect(
      await screen.findByText(/assigned by your school or the administrators/),
    ).toBeInTheDocument();
  });

  it('does not offer slot choice without the select permission', async () => {
    store.dispatch(sessionCleared());
    signIn(['exams:read']);
    await renderAt(DETAIL);
    await screen.findByRole('list', { name: 'Slots' });
    expect(screen.queryByRole('button', { name: /^Choose / })).toBeNull();
  });

  it('keeps the cancelled state and the registration record visible', async () => {
    fetchSpy.mockResolvedValue(
      detail({
        phase: 'CANCELLED',
        registrationState: 'CANCELLED',
        myRegistration: mine(),
      }),
    );
    await renderAt(DETAIL);
    expect((await screen.findAllByText('Event cancelled')).length).toBeGreaterThan(0);
    expect(screen.getByText('REG-1A2B3C4D')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Choose / })).toBeNull();
  });

  it('explains a missing event', async () => {
    fetchSpy.mockRejectedValue(new ApiError('notFound', { status: 404 }));
    await renderAt(DETAIL);
    expect(await screen.findByText('Exam not found')).toBeInTheDocument();
  });
});

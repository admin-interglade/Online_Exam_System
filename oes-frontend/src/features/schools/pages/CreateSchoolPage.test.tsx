import { createMemoryRouter, RouterProvider } from 'react-router';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, within } from '@testing-library/react';
import userEvent, { type UserEvent } from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ApiError } from '@/services/api/api-error';
import { schoolService } from '@/services/schools/school-service';
import { type School, type SchoolAdmin, type SchoolOptions } from '@/types/schools';

import { CreateSchoolPage } from './CreateSchoolPage';

const OPTIONS: SchoolOptions = {
  boards: [
    { code: 'CBSE', name: 'CBSE' },
    { code: 'STATE_BOARD', name: 'State board' },
  ],
  states: ['Karnataka', 'Maharashtra'],
  grades: [1, 2, 3, 4, 5, 6],
  statuses: ['ACTIVE', 'DEACTIVATED'],
  code: { minLength: 3, maxLength: 20, pattern: '^[A-Z0-9][A-Z0-9-]{2,19}$' },
  logo: { contentTypes: ['image/png', 'image/jpeg', 'image/webp'], maxBytes: 1_048_576 },
  export: { maxRows: 10_000 },
};

const SCHOOL: School = {
  id: 'school-1',
  code: 'SCH-ABC234',
  name: 'Green Valley School',
  board: 'CBSE',
  address: '12 Lake Road',
  city: 'Mysuru',
  state: 'Karnataka',
  contactPerson: 'Asha Rao',
  email: 'office@greenvalley.example',
  phone: '+918212345678',
  logo: null,
  grades: [5, 6],
  status: 'ACTIVE',
  createdAt: '2026-12-03T06:00:00.000Z',
  updatedAt: '2026-12-03T06:00:00.000Z',
};

function admin(status: 'SENT' | 'FAILED'): SchoolAdmin {
  return {
    id: 'admin-1',
    role: 'SCHOOL_ADMIN',
    schoolId: SCHOOL.id,
    name: 'Head Teacher',
    email: 'head@greenvalley.example',
    mobile: '+919876543210',
    username: null,
    accountStatus: 'ACTIVE',
    createdAt: '2026-12-03T06:00:00.000Z',
    lastLoginAt: null,
    invitation: {
      status,
      expiresAt: '2026-12-06T06:00:00.000Z',
      sendCount: status === 'SENT' ? 2 : 1,
      lastSentAt: status === 'SENT' ? '2026-12-03T06:01:00.000Z' : null,
      lastFailureAt: status === 'FAILED' ? '2026-12-03T06:00:00.000Z' : null,
      acceptedAt: null,
      canResend: status === 'FAILED',
      resendAvailableAt: null,
    },
  };
}

function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const router = createMemoryRouter(
    [
      { path: '/app/schools/new', element: <CreateSchoolPage /> },
      { path: '/app/schools/:id', element: <p>School page</p> },
    ],
    { initialEntries: ['/app/schools/new'] },
  );
  render(
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
}

async function choose(user: UserEvent, label: RegExp, option: string) {
  const combobox = screen.getByRole('combobox', { name: label });
  if (combobox.getAttribute('aria-expanded') !== 'true') await user.click(combobox);
  await user.click(await screen.findByRole('option', { name: option }));
}

async function fillForm(user: UserEvent) {
  await user.type(screen.getByLabelText(/School name/), SCHOOL.name);
  await choose(user, /Board \/ affiliation/, 'CBSE');
  await choose(user, /Grades offered/, 'Grade 5');
  await choose(user, /Grades offered/, 'Grade 6');
  await user.keyboard('{Escape}');
  await user.type(screen.getByLabelText(/^Address/), SCHOOL.address ?? '');
  await user.type(screen.getByLabelText(/^City/), 'Mysuru');
  await choose(user, /^State/, 'Karnataka');
  await user.type(screen.getByLabelText(/Contact person/), 'Asha Rao');
  const contact = screen.getByRole('group', { name: 'Contact' });
  await user.type(within(contact).getByLabelText(/Email/), 'office@greenvalley.example');
  await user.type(within(contact).getByLabelText(/Phone/), '+91 821 234 5678');
  await user.click(screen.getByRole('button', { name: 'Generate code' }));
  expect(await screen.findByDisplayValue('SCH-ABC234')).toBeInTheDocument();
  const adminFields = screen.getByRole('group', { name: /First School Admin/ });
  await user.type(within(adminFields).getByLabelText(/Full name/), 'Head Teacher');
  await user.type(within(adminFields).getByLabelText(/Email/), 'head@greenvalley.example');
  await user.type(within(adminFields).getByLabelText(/Mobile number/), '+91 98765 43210');
}

describe('Onboard a school', () => {
  beforeEach(() => {
    vi.spyOn(schoolService, 'fetchOptions').mockResolvedValue(OPTIONS);
    vi.spyOn(schoolService, 'suggestCode').mockResolvedValue('SCH-ABC234');
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('blocks submission and marks every missing required field', async () => {
    const create = vi.spyOn(schoolService, 'createSchool');
    const user = userEvent.setup();
    renderPage();
    await user.click(await screen.findByRole('button', { name: 'Create school and invite admin' }));
    expect(create).not.toHaveBeenCalled();
    expect(screen.getByText('Enter the school name.')).toBeInTheDocument();
    expect(screen.getByText('Select at least one grade.')).toBeInTheDocument();
    expect(screen.getByText('Generate a code first.')).toBeInTheDocument();
    expect(screen.getByText("Enter the School Admin's email address.")).toBeInTheDocument();
  });

  it('keeps the input on a taken code, then reports each onboarding step separately', async () => {
    const create = vi
      .spyOn(schoolService, 'createSchool')
      .mockRejectedValueOnce(new ApiError('conflict', { status: 409, code: 'SCHOOL_CODE_TAKEN' }))
      .mockResolvedValueOnce(SCHOOL);
    const createAdmin = vi
      .spyOn(schoolService, 'createAdmin')
      .mockResolvedValue({ admin: admin('FAILED'), replayed: false });
    const resend = vi.spyOn(schoolService, 'resendInvitation').mockResolvedValue(admin('SENT'));
    const user = userEvent.setup();
    renderPage();
    await screen.findByRole('form', { name: 'Onboard a school' });
    await fillForm(user);

    // 1. The code was taken meanwhile: field error, nothing lost, no admin created.
    await user.click(screen.getByRole('button', { name: 'Create school and invite admin' }));
    expect(await screen.findAllByText(/Another school already uses this code/)).not.toHaveLength(0);
    expect(screen.getByLabelText(/School name/)).toHaveValue(SCHOOL.name);
    expect(createAdmin).not.toHaveBeenCalled();

    // 2. Retried with the same request id: school created, admin created, email failed.
    await user.click(screen.getByRole('button', { name: 'Create school and invite admin' }));
    expect(
      await screen.findByText('The school was created, but onboarding needs attention'),
    ).toBeInTheDocument();
    const [first, second] = create.mock.calls.map(([request]) => request);
    expect(second?.requestId).toBe(first?.requestId);
    expect(second).toMatchObject({
      codeSource: 'GENERATED',
      code: 'SCH-ABC234',
      grades: [5, 6],
      state: 'Karnataka',
      status: 'ACTIVE',
      logoId: null,
    });
    expect(createAdmin).toHaveBeenCalledWith(SCHOOL.id, {
      name: 'Head Teacher',
      email: 'head@greenvalley.example',
      mobile: '+91 98765 43210',
      username: null,
    });
    const progress = screen.getByRole('region', { name: 'Onboarding progress' });
    expect(within(progress).getByText(/Saved with code SCH-ABC234/)).toBeInTheDocument();
    const invitationStep = within(progress).getByText('Send the invitation').closest('li');
    expect(invitationStep).toHaveTextContent('Needs attention');
    expect(screen.queryByText('School onboarded')).not.toBeInTheDocument();

    // 3. Retry only the invitation.
    await user.click(within(progress).getByRole('button', { name: 'Send invitation again' }));
    expect(resend).toHaveBeenCalledWith(SCHOOL.id, 'admin-1');
    expect(await screen.findByText('School onboarded')).toBeInTheDocument();
    expect(create).toHaveBeenCalledTimes(2);
    expect(createAdmin).toHaveBeenCalledTimes(1);
  });

  it('rejects an unsupported logo before uploading it', async () => {
    const upload = vi.spyOn(schoolService, 'uploadLogo');
    const user = userEvent.setup({ applyAccept: false });
    renderPage();
    await screen.findByRole('form', { name: 'Onboard a school' });
    const input = document.querySelector<HTMLInputElement>('input[type="file"]');
    if (!input) throw new Error('file input missing');
    await user.upload(input, new File(['<svg/>'], 'logo.svg', { type: 'image/svg+xml' }));
    expect(screen.getByText('Choose a PNG, JPEG, WebP image.')).toBeInTheDocument();
    expect(upload).not.toHaveBeenCalled();
  });
});

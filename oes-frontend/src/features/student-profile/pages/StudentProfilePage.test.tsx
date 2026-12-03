import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { App } from '@/app/App';
import { queryClient } from '@/app/providers/app-services';
import { AppProviders } from '@/app/providers/AppProviders';
import { router } from '@/app/routes/router';
import { http } from '@/services/api/api-client';
import { ApiError } from '@/services/api/api-error';
import { parseStudentProfile } from '@/services/student-profile/student-profile-parser';
import { studentProfileService } from '@/services/student-profile/student-profile-service';
import { store } from '@/store';
import { sessionCleared, sessionEstablished } from '@/store/slices/auth-slice';
import { type StudentProfile } from '@/types/student-profile';

import {
  PASSWORD_MESSAGES,
  PROFILE_MESSAGES,
  safePhotoSrc,
  toContactUpdate,
} from '../profile-model';

const PROFILE: StudentProfile = {
  id: 'u1',
  photo: { url: 'https://cdn.example.org/photos/u1.jpg', updatedAt: null },
  personal: {
    name: 'Kavya Rao',
    dateOfBirth: '2014-03-10',
    grade: { value: 6, label: 'Grade 6' },
    gender: 'Female',
    school: { name: 'Demo Public School', listed: true },
  },
  contact: {
    email: 'kavya@example.com',
    mobile: '9111122222',
    emailVerified: true,
    mobileVerified: true,
    parentGuardianName: 'Ravi Rao',
  },
  address: '3 Park Lane, Pune',
  policy: {
    photo: { maxBytes: 512_000, allowedTypes: ['image/jpeg', 'image/png', 'image/webp'] },
    password: { minLength: 12, maxLength: 128 },
  },
};

const NEW_PASSWORD = 'a fresh long passphrase';

/** Form-heavy tests do a lot of typing; allow for a busy CI machine. */
const HEAVY_TEST_TIMEOUT_MS = 20_000;

beforeAll(() => {
  // jsdom has no object URLs; the preview only needs a string.
  URL.createObjectURL = vi.fn(() => 'blob:preview');
  URL.revokeObjectURL = vi.fn();
});

async function renderProfile() {
  await act(() => router.navigate('/app/student/profile'));
  render(
    <AppProviders>
      <App />
    </AppProviders>,
  );
  return screen.findByRole('heading', { name: 'My profile' });
}

const region = (name: string) => screen.findByRole('region', { name });

describe('Student profile page', () => {
  beforeEach(() => {
    queryClient.clear();
    store.dispatch(
      sessionEstablished({
        id: 'u1',
        displayName: 'Kavya Rao',
        roles: ['STUDENT'],
        permissions: ['student-dashboard:view', 'students:read', 'student-profile:update'],
        dashboard: 'STUDENT',
      }),
    );
  });

  afterEach(() => {
    vi.restoreAllMocks();
    store.dispatch(sessionCleared());
  });

  it('loads the profile from R8 without sending a student id', async () => {
    const get = vi
      .spyOn(http, 'get')
      .mockImplementation((url: string) =>
        url === '/student/profile'
          ? Promise.resolve({ data: PROFILE })
          : Promise.reject(new ApiError('unauthorized', { status: 401 })),
      );
    await renderProfile();
    expect(await screen.findByText('Demo Public School')).toBeInTheDocument();
    const calls = get.mock.calls.filter(([url]) => url === '/student/profile');
    expect(calls).toHaveLength(1);
    expect(JSON.stringify(calls[0]?.[1] ?? {})).not.toMatch(/u1|student.?id/i);
  });

  it('shows name, date of birth, grade and school read-only with correction guidance', async () => {
    vi.spyOn(studentProfileService, 'fetchProfile').mockResolvedValue(PROFILE);
    await renderProfile();
    const personal = await region('Personal information');
    expect(within(personal).getByText('Kavya Rao')).toBeInTheDocument();
    expect(within(personal).getByText('Grade 6')).toBeInTheDocument();
    expect(within(personal).queryByRole('textbox')).not.toBeInTheDocument();
    expect(within(personal).queryByRole('combobox')).not.toBeInTheDocument();
    expect(within(personal).queryByRole('button')).not.toBeInTheDocument();
    expect(within(personal).getAllByText('(locked)')).toHaveLength(4);
    expect(
      within(personal).getByRole('link', { name: 'contact the Portal Admin' }),
    ).toBeInTheDocument();
  });

  it('saves only changed contact fields and shows the profile the backend returns', async () => {
    vi.spyOn(studentProfileService, 'fetchProfile').mockResolvedValue(PROFILE);
    const update = vi
      .spyOn(studentProfileService, 'updateProfile')
      .mockResolvedValue({ ...PROFILE, address: '9 Lake Road, Pune' });
    const user = userEvent.setup();
    await renderProfile();
    const contact = await region('Contact details and address');
    expect(within(contact).getByRole('button', { name: 'Save changes' })).toBeDisabled();

    const address = within(contact).getByLabelText(/^Address/);
    await user.clear(address);
    await user.type(address, '  9 Lake Road, Pune ');
    await user.click(within(contact).getByRole('button', { name: 'Save changes' }));

    expect(update).toHaveBeenCalledWith({ address: '9 Lake Road, Pune' });
    expect(await within(contact).findByText(/were updated/)).toBeInTheDocument();
    expect(within(contact).getByLabelText(/^Address/)).toHaveValue('9 Lake Road, Pune');
  });

  it('validates contact details before sending and maps a duplicate email to its field', async () => {
    vi.spyOn(studentProfileService, 'fetchProfile').mockResolvedValue(PROFILE);
    const update = vi.spyOn(studentProfileService, 'updateProfile').mockRejectedValue(
      new ApiError('conflict', {
        status: 409,
        code: 'CONFLICT',
        fieldErrors: [{ field: 'email', issue: 'raw backend text' }],
      }),
    );
    const user = userEvent.setup();
    await renderProfile();
    const contact = await region('Contact details and address');
    const emailInput = within(contact).getByLabelText(/^Email address/);

    await user.clear(emailInput);
    await user.type(emailInput, 'not-an-email');
    await user.click(within(contact).getByRole('button', { name: 'Save changes' }));
    expect(await within(contact).findByText(PROFILE_MESSAGES.emailInvalid)).toBeInTheDocument();
    expect(update).not.toHaveBeenCalled();

    await user.clear(emailInput);
    await user.type(emailInput, 'taken@example.com');
    await user.click(within(contact).getByRole('button', { name: 'Save changes' }));
    expect(await within(contact).findByText(PROFILE_MESSAGES.emailTaken)).toBeInTheDocument();
    expect(within(contact).queryByText('raw backend text')).not.toBeInTheDocument();
  });

  it('previews a chosen photo, rejects unsupported files, and saves through R9', async () => {
    vi.spyOn(studentProfileService, 'fetchProfile').mockResolvedValue(PROFILE);
    const update = vi.spyOn(studentProfileService, 'updateProfile').mockResolvedValue({
      ...PROFILE,
      photo: { url: 'https://cdn.example.org/photos/u1-v2.jpg', updatedAt: null },
    });
    const user = userEvent.setup({ applyAccept: false });
    await renderProfile();
    const photo = await region('Profile photo');
    expect(within(photo).getByAltText('Your profile photo')).toHaveAttribute(
      'src',
      'https://cdn.example.org/photos/u1.jpg',
    );
    const input = photo.querySelector<HTMLInputElement>('input[type="file"]');
    if (!input) throw new Error('file input missing');

    await user.upload(input, new File(['%PDF'], 'cv.pdf', { type: 'application/pdf' }));
    expect(await within(photo).findByText(/Choose a JPEG, PNG, WebP image/)).toBeInTheDocument();
    expect(update).not.toHaveBeenCalled();

    await user.upload(input, new File(['png-bytes'], 'me.png', { type: 'image/png' }));
    expect(within(photo).getByAltText('Preview of your new profile photo')).toHaveAttribute(
      'src',
      'blob:preview',
    );
    await user.click(within(photo).getByRole('button', { name: 'Save photo' }));
    // Saving reads the file first (FileReader is asynchronous).
    await waitFor(() => {
      expect(update).toHaveBeenCalledWith({
        photo: { contentType: 'image/png', data: btoa('png-bytes') },
      });
    });
    expect(await within(photo).findByText('Your profile photo was updated.')).toBeInTheDocument();
    expect(within(photo).getByAltText('Your profile photo')).toHaveAttribute(
      'src',
      'https://cdn.example.org/photos/u1-v2.jpg',
    );
  });

  it('keeps the current photo and explains when the backend rejects the image', async () => {
    vi.spyOn(studentProfileService, 'fetchProfile').mockResolvedValue(PROFILE);
    vi.spyOn(studentProfileService, 'updateProfile').mockRejectedValue(
      new ApiError('validation', { status: 400, code: 'VALIDATION_FAILED' }),
    );
    const user = userEvent.setup();
    await renderProfile();
    const photo = await region('Profile photo');
    const input = photo.querySelector<HTMLInputElement>('input[type="file"]');
    if (!input) throw new Error('file input missing');
    await user.upload(input, new File(['jpg'], 'me.jpg', { type: 'image/jpeg' }));
    await user.click(within(photo).getByRole('button', { name: 'Save photo' }));
    expect(await within(photo).findByText('Photo not saved')).toBeInTheDocument();
    expect(within(photo).queryByText('Your profile photo was updated.')).not.toBeInTheDocument();
  });

  it(
    'changes the password through R5, maps a wrong current password, and clears inputs',
    async () => {
      vi.spyOn(studentProfileService, 'fetchProfile').mockResolvedValue(PROFILE);
      const change = vi
        .spyOn(studentProfileService, 'changePassword')
        .mockRejectedValueOnce(
          new ApiError('validation', { status: 400, code: 'CURRENT_PASSWORD_INCORRECT' }),
        )
        .mockResolvedValue({ otherSessionsRevoked: 2, signInRequired: false });
      const user = userEvent.setup();
      await renderProfile();
      const section = await region('Change password');
      const current = within(section).getByLabelText(/^Current password/);
      const next = within(section).getByLabelText(/^New password/);
      const confirm = within(section).getByLabelText(/^Confirm new password/);
      const submit = () =>
        user.click(within(section).getByRole('button', { name: 'Change password' }));

      await user.click(current);
      await user.paste('old password value');
      await user.click(next);
      await user.paste(NEW_PASSWORD);
      await user.click(confirm);
      await user.paste('something else entirely');
      await submit();
      expect(
        await within(section).findByText(PASSWORD_MESSAGES.confirmMismatch),
      ).toBeInTheDocument();
      expect(change).not.toHaveBeenCalled();

      await user.clear(confirm);
      await user.click(confirm);
      await user.paste(NEW_PASSWORD);
      await submit();
      expect(
        await within(section).findByText(PASSWORD_MESSAGES.currentIncorrect),
      ).toBeInTheDocument();

      await submit();
      expect(change).toHaveBeenLastCalledWith({
        currentPassword: 'old password value',
        newPassword: NEW_PASSWORD,
        confirmPassword: NEW_PASSWORD,
      });
      expect(await within(section).findByText(/signed out on 2 other devices/)).toBeInTheDocument();
      expect(current).toHaveValue('');
      expect(next).toHaveValue('');
      expect(confirm).toHaveValue('');
    },
    HEAVY_TEST_TIMEOUT_MS,
  );

  it('shows an error with a working retry when the profile cannot load', async () => {
    queryClient.setDefaultOptions({ queries: { retry: false } });
    const fetch = vi
      .spyOn(studentProfileService, 'fetchProfile')
      .mockRejectedValueOnce(new ApiError('server', { status: 500 }))
      .mockResolvedValue(PROFILE);
    const user = userEvent.setup();
    await renderProfile();
    expect(await screen.findByText("We couldn't load your profile")).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('Demo Public School')).toBeInTheDocument();
    expect(fetch).toHaveBeenCalledTimes(2);
    queryClient.setDefaultOptions({ queries: { retry: undefined } });
  });
  it('shows details read-only without the student-profile:update permission', async () => {
    store.dispatch(sessionCleared());
    store.dispatch(
      sessionEstablished({
        id: 'u1',
        displayName: 'Kavya Rao',
        roles: ['STUDENT'],
        permissions: ['student-dashboard:view', 'students:read'],
        dashboard: 'STUDENT',
      }),
    );
    vi.spyOn(studentProfileService, 'fetchProfile').mockResolvedValue(PROFILE);
    await renderProfile();
    const contact = await region('Contact details and address');
    expect(within(contact).getByLabelText(/^Address/)).toHaveAttribute('readonly');
    expect(within(contact).queryByRole('button', { name: 'Save changes' })).not.toBeInTheDocument();
    const photo = await region('Profile photo');
    expect(within(photo).queryByRole('button', { name: /Choose/ })).not.toBeInTheDocument();
  });
});

describe('profile model and parser', () => {
  it('loads an API photo path from the API server, not the frontend origin', () => {
    expect(safePhotoSrc('/api/v1/student/profile/photo?v=17', 'http://localhost:8080/api/v1')).toBe(
      'http://localhost:8080/api/v1/student/profile/photo?v=17',
    );
    expect(safePhotoSrc('https://cdn.example.org/p.jpg')).toBe('https://cdn.example.org/p.jpg');
    expect(safePhotoSrc('//evil.example/p.jpg')).toBeUndefined();
    expect(safePhotoSrc('javascript:alert(1)')).toBeUndefined();
  });

  it('drops sensitive or unknown fields from the profile response', () => {
    const parsed = parseStudentProfile({
      data: { ...PROFILE, passwordHash: '$scrypt$…', sessionToken: 'abc' },
    });
    expect(JSON.stringify(parsed)).not.toMatch(/scrypt|sessionToken/);
    expect(() => parseStudentProfile({ data: { id: 'u1' } })).toThrow();
  });

  it('never puts locked fields in an update request', () => {
    const request = toContactUpdate(
      {
        email: ' New@Example.com ',
        mobile: '+91 91111 22222',
        parentGuardianName: 'Ravi Rao',
        address: '3 Park Lane, Pune',
      },
      PROFILE,
    );
    expect(request).toEqual({ email: 'New@Example.com', mobile: '+919111122222' });
    expect(Object.keys(request ?? {})).not.toEqual(
      expect.arrayContaining(['name', 'dateOfBirth', 'grade', 'school']),
    );
  });
});

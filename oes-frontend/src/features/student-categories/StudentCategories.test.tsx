import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { App } from '@/app/App';
import { queryClient } from '@/app/providers/app-services';
import { AppProviders } from '@/app/providers/AppProviders';
import { router } from '@/app/routes/router';
import { ApiError } from '@/services/api/api-error';
import { examTemplateService } from '@/services/exam-templates/exam-template-service';
import { publicSiteService } from '@/services/public-site/public-site-service';
import {
  examConfigurationService,
  parseExamConfiguration,
} from '@/services/student-categories/exam-configuration-service';
import { store } from '@/store';
import { sessionCleared, sessionEstablished } from '@/store/slices/auth-slice';
import { type SessionUser } from '@/types/auth';
import { type ExamEligibilityConfig } from '@/types/student-categories';

import { type FieldSupport } from './access';
import {
  type EligibilityForm,
  examAgeInputFrom,
  fieldErrorsFrom,
  isCalendarDate,
  practiceFieldErrorsFrom,
  practiceLimitInputFrom,
  validateEligibilityForm,
  validatePracticeLimit,
} from './category-model';

const ADMIN: SessionUser = {
  id: 'portal-1',
  displayName: 'Portal Admin',
  roles: ['PORTAL_ADMIN'],
  permissions: [
    'student-categories:read',
    'student-categories:manage',
    'exams:read',
    'exams:manage',
  ],
  dashboard: 'PORTAL_ADMIN',
};

const EXAM: ExamEligibilityConfig = {
  id: 'EXAM-1',
  title: 'Level 1 Junior',
  publicationStatus: 'DRAFT',
  minAge: 9,
  maxAge: 12,
  practiceDailyLimit: null,
  practiceLimitEnabled: false,
  categoryId: 'CAT-1',
  examLevelId: 'LEVEL-1',
  mobileExamAllowed: true,
  templateVersion: null,
};

const AGES_ONLY: FieldSupport = {
  name: false,
  grades: false,
  ageCutoffDate: false,
  activeStatus: false,
};
const ALL_FIELDS: FieldSupport = {
  name: true,
  grades: true,
  ageCutoffDate: true,
  activeStatus: true,
};
const GRADES = [
  { value: 'G5', label: 'Grade 5' },
  { value: 'G6', label: 'Grade 6' },
];

function form(overrides: Partial<EligibilityForm> = {}): EligibilityForm {
  return {
    name: 'Junior',
    minAge: '9',
    maxAge: '12',
    gradeIds: ['G5'],
    ageCutoffDate: '2026-12-31',
    active: true,
    ...overrides,
  };
}

async function renderAt(url: string) {
  await act(() => router.navigate(url));
  render(
    <AppProviders>
      <App />
    </AppProviders>,
  );
  return screen.findByRole('heading', { name: 'Student categories', level: 1 });
}

beforeEach(() => {
  queryClient.clear();
  store.dispatch(sessionEstablished(ADMIN));
  vi.spyOn(publicSiteService, 'fetchCategories').mockResolvedValue([
    { id: 'CAT-01', name: 'Junior', appliesTo: 'Grades 3–4, ages 7–10' },
    { id: 'CAT-02', name: 'Senior', appliesTo: 'Grades 5–6, ages 9–12' },
  ]);
});

afterEach(() => {
  vi.restoreAllMocks();
  store.dispatch(sessionCleared());
});

describe('eligibility form model', () => {
  it('requires both ages as whole numbers of 0 or more', () => {
    expect(validateEligibilityForm(form({ minAge: '', maxAge: ' ' }), AGES_ONLY, [])).toEqual({
      minAge: 'Enter the minimum age.',
      maxAge: 'Enter the maximum age.',
    });
    const invalid = validateEligibilityForm(form({ minAge: '-3', maxAge: '9.5' }), AGES_ONLY, []);
    expect(invalid.minAge).toMatch(/whole number/);
    expect(invalid.maxAge).toMatch(/whole number/);
  });

  it('rejects a minimum age above the maximum and accepts equal ages', () => {
    expect(validateEligibilityForm(form({ minAge: '13', maxAge: '12' }), AGES_ONLY, [])).toEqual({
      minAge: 'The minimum age cannot be higher than the maximum age.',
    });
    expect(validateEligibilityForm(form({ minAge: '12', maxAge: '12' }), AGES_ONLY, [])).toEqual(
      {},
    );
  });

  it('ignores fields the contract does not support', () => {
    const empty = form({ name: '', gradeIds: [], ageCutoffDate: 'nonsense' });
    expect(validateEligibilityForm(empty, AGES_ONLY, [])).toEqual({});
  });

  it('checks name, grades and cut-off date once they are supported', () => {
    expect(
      validateEligibilityForm(form({ name: ' ', gradeIds: [] }), ALL_FIELDS, GRADES),
    ).toMatchObject({ name: 'Enter a category name.', gradeIds: 'Choose at least one grade.' });
    expect(
      validateEligibilityForm(form({ gradeIds: ['G5', 'G5'] }), ALL_FIELDS, GRADES).gradeIds,
    ).toMatch(/more than once/);
    expect(
      validateEligibilityForm(form({ gradeIds: ['G9'] }), ALL_FIELDS, GRADES).gradeIds,
    ).toMatch(/from the list/);
    expect(
      validateEligibilityForm(form({ ageCutoffDate: '2026-02-30' }), ALL_FIELDS, GRADES),
    ).toEqual({ ageCutoffDate: 'Enter a valid date.' });
    expect(validateEligibilityForm(form(), ALL_FIELDS, GRADES)).toEqual({});
  });

  it('recognises real calendar dates only', () => {
    expect(isCalendarDate('2028-02-29')).toBe(true);
    expect(isCalendarDate('2027-02-29')).toBe(false);
    expect(isCalendarDate('31/12/2026')).toBe(false);
  });

  it('builds a request with the confirmed age fields only', () => {
    expect(examAgeInputFrom(form({ minAge: ' 9 ', maxAge: '12' }))).toEqual({
      minAge: 9,
      maxAge: 12,
    });
  });

  it('shows the backend explanation for a rejected field', () => {
    const error = new ApiError('validation', {
      status: 422,
      fieldErrors: [
        { field: 'minAge', issue: 'Overlaps the Senior category (ages 9–12).' },
        { field: 'maxAge', issue: '' },
        { field: 'somethingElse', issue: 'ignored' },
      ],
    });
    expect(fieldErrorsFrom(error)).toEqual({
      minAge: 'Overlaps the Senior category (ages 9–12).',
      maxAge: 'The server did not accept this value. Check it and try again.',
    });
  });
});

describe('daily practice limit (category override)', () => {
  it('requires a whole number from 0 to 1000 only while the override is on', () => {
    expect(validatePracticeLimit({ enabled: false, limit: 'abc' })).toEqual({});
    expect(validatePracticeLimit({ enabled: true, limit: '' }).practiceDailyLimit).toMatch(/Enter/);
    expect(validatePracticeLimit({ enabled: true, limit: '-1' }).practiceDailyLimit).toMatch(
      /0 to 1000/,
    );
    expect(validatePracticeLimit({ enabled: true, limit: '1001' }).practiceDailyLimit).toMatch(
      /0 to 1000/,
    );
    expect(validatePracticeLimit({ enabled: true, limit: '2.5' }).practiceDailyLimit).toMatch(
      /whole number/,
    );
    expect(validatePracticeLimit({ enabled: true, limit: '0' })).toEqual({});
    expect(validatePracticeLimit({ enabled: true, limit: '1000' })).toEqual({});
  });

  it('sends only what changed, and the limit together with turning the override on', () => {
    expect(practiceLimitInputFrom({ enabled: false, limit: '' }, EXAM)).toEqual({});
    expect(practiceLimitInputFrom({ enabled: true, limit: '5' }, EXAM)).toEqual({
      practiceDailyLimit: 5,
      practiceLimitEnabled: true,
    });
    const on = { ...EXAM, practiceDailyLimit: 5, practiceLimitEnabled: true };
    expect(practiceLimitInputFrom({ enabled: true, limit: '5' }, on)).toEqual({});
    expect(practiceLimitInputFrom({ enabled: true, limit: '7' }, on)).toEqual({
      practiceDailyLimit: 7,
    });
    expect(practiceLimitInputFrom({ enabled: false, limit: '5' }, on)).toEqual({
      practiceLimitEnabled: false,
    });
  });

  it('shows the backend explanation for a rejected practice-limit field', () => {
    const error = new ApiError('validation', {
      status: 400,
      fieldErrors: [
        { field: 'practiceDailyLimit', issue: 'must be at most 1000' },
        { field: 'minAge', issue: 'ignored here' },
      ],
    });
    expect(practiceFieldErrorsFrom(error)).toEqual({ practiceDailyLimit: 'must be at most 1000' });
  });

  it('reads the override from the exam configuration', () => {
    const parsed = parseExamConfiguration({
      data: {
        id: 'EXAM-1',
        minAge: 9,
        maxAge: 12,
        practiceDailyLimit: 5,
        practiceLimitEnabled: true,
      },
    });
    expect(parsed).toMatchObject({ practiceDailyLimit: 5, practiceLimitEnabled: true });
    expect(parseExamConfiguration({ data: { id: 'EXAM-1' } })).toMatchObject({
      practiceDailyLimit: null,
      practiceLimitEnabled: false,
      categoryId: null,
      examLevelId: null,
      templateVersion: null,
    });
  });
});

describe('exam configuration parser', () => {
  it('reads the envelope and keeps publication status separate', () => {
    expect(
      parseExamConfiguration({
        data: { id: 7, title: 'Level 1', status: 'PUBLISHED', minAge: 9, maxAge: 12, extra: 1 },
      }),
    ).toEqual({
      id: '7',
      title: 'Level 1',
      publicationStatus: 'PUBLISHED',
      minAge: 9,
      maxAge: 12,
      practiceDailyLimit: null,
      practiceLimitEnabled: false,
      categoryId: null,
      examLevelId: null,
      templateVersion: null,
      mobileExamAllowed: true,
    });
  });

  it('reads the mobile access policy: only an explicit false blocks phones', () => {
    expect(parseExamConfiguration({ id: 'E', mobileExamAllowed: false }).mobileExamAllowed).toBe(
      false,
    );
    expect(parseExamConfiguration({ id: 'E', mobileExamAllowed: true }).mobileExamAllowed).toBe(
      true,
    );
    expect(parseExamConfiguration({ id: 'E' }).mobileExamAllowed).toBe(true);
  });

  it('treats missing ages and unknown statuses as not provided', () => {
    expect(parseExamConfiguration({ id: 'EXAM-1', status: 'ARCHIVED', minAge: '9' })).toEqual({
      id: 'EXAM-1',
      title: null,
      publicationStatus: null,
      minAge: null,
      maxAge: null,
      practiceDailyLimit: null,
      practiceLimitEnabled: false,
      categoryId: null,
      examLevelId: null,
      templateVersion: null,
      mobileExamAllowed: true,
    });
  });

  it('reads the template version an exam follows and its category and level', () => {
    expect(
      parseExamConfiguration({
        data: {
          id: 'EXAM-1',
          categoryId: 'CAT-1',
          examLevelId: 'LEVEL-1',
          templateVersion: {
            versionId: 'ver-2',
            templateId: 'tpl-1',
            version: 2,
            name: 'Junior Level 1',
            templateType: 'ACTUAL',
            status: 'PUBLISHED',
          },
        },
      }),
    ).toMatchObject({
      categoryId: 'CAT-1',
      examLevelId: 'LEVEL-1',
      templateVersion: {
        versionId: 'ver-2',
        templateId: 'tpl-1',
        version: 2,
        name: 'Junior Level 1',
        templateType: 'ACTUAL',
        status: 'PUBLISHED',
      },
    });
  });

  it('treats an incomplete template version as none instead of guessing', () => {
    const exam = parseExamConfiguration({
      id: 'EXAM-1',
      templateVersion: { versionId: 'ver-2', name: 'Junior Level 1', version: 2 },
    });
    expect(exam.templateVersion).toBeNull();
  });

  it('rejects a response without an exam id', () => {
    expect(() => parseExamConfiguration({ data: { minAge: 9 } })).toThrow(ApiError);
  });
});

describe('Student categories page', () => {
  it('lists the offered categories and keeps unsupported actions off', async () => {
    const fetchExam = vi.spyOn(examConfigurationService, 'fetchExam');
    const user = userEvent.setup();
    await renderAt('/app/student-categories');

    const row = (await screen.findByText('Junior')).closest('tr') as HTMLElement;
    expect(row).toHaveTextContent('Grades 3–4, ages 7–10');
    expect(screen.getByRole('button', { name: 'Create category' })).toBeDisabled();
    expect(screen.getByText('Category changes are not available yet')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /deactivate|delete/i })).not.toBeInTheDocument();
    expect(fetchExam).not.toHaveBeenCalled();

    await user.type(screen.getByRole('searchbox', { name: 'Search by category name' }), 'sen');
    expect(screen.queryByText('Junior')).not.toBeInTheDocument();
    expect(screen.getByText('Senior')).toBeInTheDocument();
  });

  it('shows a permission message when the category list is refused', async () => {
    vi.spyOn(publicSiteService, 'fetchCategories').mockRejectedValue(
      new ApiError('forbidden', { status: 403 }),
    );
    await renderAt('/app/student-categories');
    expect(
      await screen.findByText('You do not have permission to view student categories.'),
    ).toBeInTheDocument();
  });

  it('opens an exam, validates, confirms, saves ages only and shows the re-read values', async () => {
    const fetchExam = vi
      .spyOn(examConfigurationService, 'fetchExam')
      .mockResolvedValueOnce(EXAM)
      .mockResolvedValue({ ...EXAM, minAge: 8 });
    const update = vi.spyOn(examConfigurationService, 'updateExam').mockResolvedValue();
    const user = userEvent.setup();
    await renderAt('/app/student-categories');

    await user.type(screen.getByRole('textbox', { name: /Exam ID/ }), 'EXAM-1');
    await user.click(screen.getByRole('button', { name: 'Open exam' }));
    expect(await screen.findByText('Level 1 Junior')).toBeInTheDocument();
    expect(screen.getByText('Draft')).toBeInTheDocument();
    expect(screen.getByText('9 years')).toBeInTheDocument();
    expect(fetchExam).toHaveBeenCalledWith('EXAM-1', expect.anything());

    await user.click(screen.getByRole('button', { name: 'Edit age range' }));
    const dialog = await screen.findByRole('dialog', { name: 'Edit age eligibility' });
    const minAge = within(dialog).getByRole('textbox', { name: /Minimum age/ });
    expect(minAge).toHaveValue('9');
    expect(within(dialog).queryByRole('textbox', { name: /Category name/ })).toBeNull();

    await user.clear(minAge);
    await user.type(minAge, '13');
    await user.click(within(dialog).getByRole('button', { name: 'Review changes' }));
    expect(
      within(dialog).getByText('The minimum age cannot be higher than the maximum age.'),
    ).toBeInTheDocument();
    expect(update).not.toHaveBeenCalled();

    await user.clear(minAge);
    await user.type(minAge, '8');
    await user.click(within(dialog).getByRole('button', { name: 'Review changes' }));
    const review = await screen.findByRole('dialog', { name: 'Review and save' });
    await user.click(within(review).getByRole('button', { name: 'Save changes' }));

    await waitFor(() => {
      expect(update).toHaveBeenCalledWith('EXAM-1', { minAge: 8, maxAge: 12 });
    });
    expect(update).toHaveBeenCalledTimes(1);
    expect(await screen.findByText('8 years')).toBeInTheDocument();
    expect(screen.getByText(/The server confirmed the new age range/)).toBeInTheDocument();
  });

  it('saves a practice limit override without touching ages the admin left alone', async () => {
    vi.spyOn(examConfigurationService, 'fetchExam').mockResolvedValue({
      ...EXAM,
      minAge: null,
      maxAge: null,
    });
    const update = vi.spyOn(examConfigurationService, 'updateExam').mockResolvedValue();
    const user = userEvent.setup();
    await renderAt('/app/student-categories?exam=EXAM-1');

    await user.click(await screen.findByRole('button', { name: 'Edit age range' }));
    const dialog = await screen.findByRole('dialog', { name: 'Edit age eligibility' });
    expect(
      within(dialog).queryByRole('textbox', { name: /Practice tests per student/ }),
    ).toBeNull();
    await user.click(
      within(dialog).getByRole('switch', { name: /Override the daily practice limit/ }),
    );
    await user.type(
      within(dialog).getByRole('textbox', { name: /Practice tests per student per day/ }),
      '5',
    );
    await user.click(within(dialog).getByRole('button', { name: 'Review changes' }));
    const review = await screen.findByRole('dialog', { name: 'Review and save' });
    expect(within(review).getByText('5 per student per day')).toBeInTheDocument();
    await user.click(within(review).getByRole('button', { name: 'Save changes' }));

    await waitFor(() => {
      expect(update).toHaveBeenCalledWith('EXAM-1', {
        practiceDailyLimit: 5,
        practiceLimitEnabled: true,
      });
    });
  });

  it('rejects an out-of-range practice limit before sending anything', async () => {
    vi.spyOn(examConfigurationService, 'fetchExam').mockResolvedValue(EXAM);
    const update = vi.spyOn(examConfigurationService, 'updateExam').mockResolvedValue();
    const user = userEvent.setup();
    await renderAt('/app/student-categories?exam=EXAM-1');

    await user.click(await screen.findByRole('button', { name: 'Edit age range' }));
    const dialog = await screen.findByRole('dialog', { name: 'Edit age eligibility' });
    await user.click(
      within(dialog).getByRole('switch', { name: /Override the daily practice limit/ }),
    );
    await user.type(
      within(dialog).getByRole('textbox', { name: /Practice tests per student per day/ }),
      '5000',
    );
    await user.click(within(dialog).getByRole('button', { name: 'Review changes' }));
    expect(within(dialog).getByText('Enter a whole number from 0 to 1000.')).toBeInTheDocument();
    expect(update).not.toHaveBeenCalled();
  });

  it('keeps the entered values and shows the backend message when a save is rejected', async () => {
    vi.spyOn(examConfigurationService, 'fetchExam').mockResolvedValue(EXAM);
    vi.spyOn(examConfigurationService, 'updateExam').mockRejectedValue(
      new ApiError('validation', {
        status: 422,
        fieldErrors: [{ field: 'maxAge', issue: 'Overlaps the Senior category.' }],
      }),
    );
    const user = userEvent.setup();
    await renderAt('/app/student-categories?exam=EXAM-1');

    await user.click(await screen.findByRole('button', { name: 'Edit age range' }));
    const dialog = await screen.findByRole('dialog', { name: 'Edit age eligibility' });
    const maxAge = within(dialog).getByRole('textbox', { name: /Maximum age/ });
    await user.clear(maxAge);
    await user.type(maxAge, '14');
    await user.click(within(dialog).getByRole('button', { name: 'Review changes' }));
    await user.click(await screen.findByRole('button', { name: 'Save changes' }));

    const back = await screen.findByRole('dialog', { name: 'Edit age eligibility' });
    expect(within(back).getByText('Overlaps the Senior category.')).toBeInTheDocument();
    expect(within(back).getByRole('textbox', { name: /Maximum age/ })).toHaveValue('14');
    expect(within(back).getByText(/Some values were not accepted/)).toBeInTheDocument();
  });

  it('explains a missing exam and a refused exam', async () => {
    const fetchExam = vi
      .spyOn(examConfigurationService, 'fetchExam')
      .mockRejectedValue(new ApiError('notFound', { status: 404 }));
    await renderAt('/app/student-categories?exam=NOPE');
    expect(await screen.findByText('Exam not found')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Edit age range' })).not.toBeInTheDocument();

    fetchExam.mockRejectedValue(new ApiError('forbidden', { status: 403 }));
    await act(() => router.navigate('/app/student-categories?exam=SECRET'));
    expect(await screen.findByText('Permission denied')).toBeInTheDocument();
  });

  it('hides editing from admins without exams:manage', async () => {
    store.dispatch(
      sessionEstablished({ ...ADMIN, permissions: ['student-categories:read', 'exams:read'] }),
    );
    vi.spyOn(examConfigurationService, 'fetchExam').mockResolvedValue(EXAM);
    await renderAt('/app/student-categories?exam=EXAM-1');
    expect(await screen.findByText('Level 1 Junior')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Edit age range' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Create category' })).not.toBeInTheDocument();
  });

  describe('exam template version', () => {
    const VERSIONS = [
      {
        versionId: 'ver-1',
        templateId: 'tpl-1',
        version: 1,
        name: 'Junior Level 1',
        durationMinutes: 60,
        sectionCount: 7,
        totalQuestions: 35,
        publishedAt: '2026-12-01T10:10:00.000Z',
        examCount: 3,
      },
    ];

    async function openExam() {
      const user = userEvent.setup();
      await renderAt('/app/student-categories?exam=EXAM-1');
      expect(await screen.findByText('Level 1 Junior')).toBeInTheDocument();
      return user;
    }

    it('shows the followed version and the exam it belongs to', async () => {
      vi.spyOn(examConfigurationService, 'fetchExam').mockResolvedValue({
        ...EXAM,
        templateVersion: {
          versionId: 'ver-1',
          templateId: 'tpl-1',
          version: 1,
          name: 'Junior Level 1',
          templateType: 'ACTUAL',
          status: 'PUBLISHED',
        },
      });
      await openExam();
      expect(screen.getByText('Junior Level 1 · Version 1 (Published)')).toBeInTheDocument();
    });

    it('links a draft exam to a published version and shows what the server stored', async () => {
      const linked = {
        ...EXAM,
        templateVersion: {
          versionId: 'ver-1',
          templateId: 'tpl-1',
          version: 1,
          name: 'Junior Level 1',
          templateType: 'ACTUAL' as const,
          status: 'PUBLISHED',
        },
      };
      vi.spyOn(examConfigurationService, 'fetchExam')
        .mockResolvedValueOnce(EXAM)
        .mockResolvedValue(linked);
      const usable = vi
        .spyOn(examTemplateService, 'fetchUsableVersions')
        .mockResolvedValue(VERSIONS);
      const update = vi.spyOn(examConfigurationService, 'updateExam').mockResolvedValue();
      const user = await openExam();

      expect(screen.getByText('None')).toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: 'Choose exam template' }));
      const dialog = await screen.findByRole('dialog', { name: 'Exam template' });
      // The options come from the backend, for the exam's own category and level.
      await waitFor(() => {
        expect(usable).toHaveBeenCalledWith('CAT-1', 'LEVEL-1', expect.anything());
      });
      expect(within(dialog).getByRole('button', { name: 'Save template' })).toBeDisabled();

      await user.click(within(dialog).getByRole('combobox', { name: /Template version/ }));
      await user.click(await screen.findByRole('option', { name: /Junior Level 1 · Version 1/ }));
      expect(within(dialog).getByText('35')).toBeInTheDocument();
      await user.click(within(dialog).getByRole('button', { name: 'Save template' }));

      await waitFor(() => {
        expect(update).toHaveBeenCalledWith('EXAM-1', { templateVersionId: 'ver-1' });
      });
      expect(update).toHaveBeenCalledTimes(1);
      expect(await screen.findByText('Junior Level 1 · Version 1 (Published)')).toBeInTheDocument();
      expect(
        screen.getByText(/The server confirmed the exam's template version/),
      ).toBeInTheDocument();
    });

    it('keeps the choice and shows the backend reason when it refuses the version', async () => {
      vi.spyOn(examConfigurationService, 'fetchExam').mockResolvedValue(EXAM);
      vi.spyOn(examTemplateService, 'fetchUsableVersions').mockResolvedValue(VERSIONS);
      vi.spyOn(examConfigurationService, 'updateExam').mockRejectedValue(
        new ApiError('validation', {
          status: 400,
          fieldErrors: [
            {
              field: 'templateVersionId',
              issue: "The template's category and level must match the exam's.",
            },
          ],
        }),
      );
      const user = await openExam();
      await user.click(screen.getByRole('button', { name: 'Choose exam template' }));
      const dialog = await screen.findByRole('dialog', { name: 'Exam template' });
      await user.click(within(dialog).getByRole('combobox', { name: /Template version/ }));
      await user.click(await screen.findByRole('option', { name: /Junior Level 1 · Version 1/ }));
      await user.click(within(dialog).getByRole('button', { name: 'Save template' }));

      expect(
        await within(dialog).findByText("The template's category and level must match the exam's."),
      ).toBeInTheDocument();
      expect(within(dialog).getByText('Not saved')).toBeInTheDocument();
      expect(within(dialog).getByRole('button', { name: 'Save template' })).toBeEnabled();
    });

    it('locks the template once the exam is no longer a draft', async () => {
      vi.spyOn(examConfigurationService, 'fetchExam').mockResolvedValue({
        ...EXAM,
        publicationStatus: 'PUBLISHED',
      });
      await openExam();
      expect(screen.queryByRole('button', { name: 'Choose exam template' })).toBeNull();
      expect(screen.getByText(/template version is locked/)).toBeInTheDocument();
    });

    it('says so when no published template fits the exam', async () => {
      vi.spyOn(examConfigurationService, 'fetchExam').mockResolvedValue(EXAM);
      vi.spyOn(examTemplateService, 'fetchUsableVersions').mockResolvedValue([]);
      const user = await openExam();
      await user.click(screen.getByRole('button', { name: 'Choose exam template' }));
      const dialog = await screen.findByRole('dialog', { name: 'Exam template' });
      expect(
        await within(dialog).findByText(/No published actual template exists/),
      ).toBeInTheDocument();
    });
  });
});

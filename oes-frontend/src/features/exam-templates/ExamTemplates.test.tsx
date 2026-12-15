import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, type MockInstance, vi } from 'vitest';

import { App } from '@/app/App';
import { queryClient } from '@/app/providers/app-services';
import { AppProviders } from '@/app/providers/AppProviders';
import { router } from '@/app/routes/router';
import { ApiError } from '@/services/api/api-error';
import { examTemplateService } from '@/services/exam-templates/exam-template-service';
import { questionBankService } from '@/services/question-bank/question-bank-service';
import { store } from '@/store';
import { sessionCleared, sessionEstablished } from '@/store/slices/auth-slice';
import { notificationDismissed, notificationsSlice } from '@/store/slices/notifications-slice';
import {
  type ExamTemplate,
  type ExamTemplateOptions,
  type ExamTemplatePage,
  type ExamTemplateSummary,
  type TemplateConfiguration,
  type TemplateValidation,
} from '@/types/exam-templates';

import type * as AccessModule from './access';
import { type ExamTemplateContract } from './access';
import { FALLBACK_LIMITS } from './template-model';

/** The contract the screens read. Tests switch capabilities off to cover "Not available yet". */
const contract = vi.hoisted(() => ({
  browse: true,
  create: true,
  saveDraft: true,
  validate: true,
  publish: true,
  createVersion: true,
}));
vi.mock('./access', async (original) => ({
  ...(await original<typeof AccessModule>()),
  EXAM_TEMPLATE_CONTRACT: contract,
}));

// Long forms typed key by key: allow for a loaded machine when the whole suite runs.
vi.setConfig({ testTimeout: 30_000 });

const LIST = '/app/exam-templates';
const NEW = '/app/exam-templates/new';
const ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const DETAIL = `/app/exam-templates/${ID}`;
const JUNIOR = '11111111-1111-4111-8111-111111111111';
const SENIOR = '11111111-1111-4111-8111-222222222222';
const LEVEL_1 = '22222222-2222-4222-8222-111111111111';
const LEVEL_2 = '22222222-2222-4222-8222-222222222222';
const SAVED_AT = '2026-12-01T10:00:00.000Z';

const OPTIONS: ExamTemplateOptions = {
  categories: [
    { id: JUNIOR, name: 'Junior' },
    { id: SENIOR, name: 'Senior' },
  ],
  levels: [
    { id: LEVEL_1, name: 'Level 1', code: 'L1', sequence: 1 },
    { id: LEVEL_2, name: 'Level 2', code: 'L2', sequence: 2 },
  ],
  templateTypes: ['PRACTICE', 'ACTUAL'],
  navigationModes: ['FREE', 'LOCKED_SEQUENTIAL'],
  statuses: ['DRAFT', 'PUBLISHED'],
  progressionTypes: ['NONE', 'RANK', 'PERCENTILE'],
  topics: ['Addition', 'Fractions'],
  defaults: [{ examLevelId: LEVEL_1, sectionCount: 7, questionsPerSection: 5 }],
  limits: FALLBACK_LIMITS,
};

const DRAFT_ACTIONS = { edit: true, validate: true, publish: true, createVersion: false };
const PUBLISHED_ACTIONS = { edit: false, validate: false, publish: false, createVersion: true };

const template = (overrides: Partial<ExamTemplate> = {}): ExamTemplate => ({
  id: ID,
  versionId: 'ver-1',
  version: 1,
  status: 'DRAFT',
  latestVersion: 1,
  publishedVersion: null,
  name: 'Junior Level 1',
  categoryId: JUNIOR,
  category: { id: JUNIOR, name: 'Junior', active: true },
  examLevelId: LEVEL_1,
  level: { id: LEVEL_1, name: 'Level 1', active: true, sequence: 1 },
  templateType: 'ACTUAL',
  durationMinutes: 60,
  navigationMode: 'FREE',
  negativeMarking: { enabled: false, marksPerWrongAnswer: null },
  passing: { overallPercentage: 40 },
  progression: { type: 'NONE', value: null },
  resumePolicy: null,
  proctoringPolicy: null,
  violationRules: null,
  scoringConfig: null,
  sections: [
    {
      id: 's1',
      position: 1,
      name: 'Arithmetic',
      questionCount: 5,
      topics: ['Addition'],
      difficultyMix: null,
      marksPerQuestion: 2,
      durationMinutes: null,
      minimumScore: null,
    },
    {
      id: 's2',
      position: 2,
      name: 'Logic',
      questionCount: 3,
      topics: [],
      difficultyMix: { easy: 1, medium: 1, hard: 1 },
      marksPerQuestion: 4,
      durationMinutes: 20,
      minimumScore: 4,
    },
  ],
  totalQuestions: 8,
  totalMarks: 22,
  validation: null,
  publishedAt: null,
  createdAt: SAVED_AT,
  updatedAt: SAVED_AT,
  versions: [
    {
      versionId: 'ver-1',
      version: 1,
      status: 'DRAFT',
      publishedAt: null,
      createdAt: SAVED_AT,
      updatedAt: SAVED_AT,
      examCount: 0,
    },
  ],
  allowedActions: DRAFT_ACTIONS,
  ...overrides,
});

const PASSED: TemplateValidation = {
  status: 'PASSED',
  publishable: true,
  validatedAt: '2026-12-01T10:05:00.000Z',
  sections: [
    {
      position: 1,
      name: 'Arithmetic',
      requiredCount: 5,
      availableCount: 12,
      missingCount: 0,
      shortfalls: [],
    },
    {
      position: 2,
      name: 'Logic',
      requiredCount: 3,
      availableCount: 9,
      missingCount: 0,
      shortfalls: [],
    },
  ],
  errors: [],
};

const FAILED: TemplateValidation = {
  status: 'FAILED',
  publishable: false,
  validatedAt: '2026-12-01T10:05:00.000Z',
  sections: [
    PASSED.sections[0]!,
    {
      position: 2,
      name: 'Logic',
      requiredCount: 3,
      availableCount: 1,
      missingCount: 2,
      shortfalls: [{ difficulty: 'HARD', topics: [], required: 1, available: 0, missing: 1 }],
    },
  ],
  errors: [
    { field: 'sections.1.difficultyMix', message: 'Section 2 needs 2 more approved questions.' },
  ],
};

const PUBLISHED = template({
  status: 'PUBLISHED',
  publishedVersion: 1,
  publishedAt: '2026-12-01T10:10:00.000Z',
  validation: PASSED,
  versions: [
    {
      versionId: 'ver-1',
      version: 1,
      status: 'PUBLISHED',
      publishedAt: '2026-12-01T10:10:00.000Z',
      createdAt: SAVED_AT,
      updatedAt: SAVED_AT,
      examCount: 2,
    },
  ],
  allowedActions: PUBLISHED_ACTIONS,
});

const summary = (overrides: Partial<ExamTemplateSummary> = {}): ExamTemplateSummary => ({
  id: ID,
  name: 'Junior Level 1',
  category: { id: JUNIOR, name: 'Junior', active: true },
  level: { id: LEVEL_1, name: 'Level 1', active: true, sequence: 1 },
  templateType: 'ACTUAL',
  version: 1,
  status: 'DRAFT',
  publishedVersion: null,
  sectionCount: 2,
  totalQuestions: 8,
  durationMinutes: 60,
  createdAt: SAVED_AT,
  updatedAt: SAVED_AT,
  allowedActions: DRAFT_ACTIONS,
  ...overrides,
});

const PUBLISHED_ROW = summary({
  id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
  name: 'Senior practice',
  category: { id: SENIOR, name: 'Senior', active: true },
  level: { id: LEVEL_2, name: 'Level 2', active: true, sequence: 2 },
  templateType: 'PRACTICE',
  version: 2,
  status: 'PUBLISHED',
  publishedVersion: 2,
  allowedActions: PUBLISHED_ACTIONS,
});

const page = (items: ExamTemplateSummary[]): ExamTemplatePage => ({
  items,
  page: { page: 1, pageSize: 20, totalItems: items.length, totalPages: 1 },
});

/** A promise the test settles itself, to observe the screen while a request is pending. */
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

async function renderAt(url: string) {
  await act(() => router.navigate(url));
  render(
    <AppProviders>
      <App />
    </AppProviders>,
  );
}

const signIn = (permissions = ['exams:read', 'exams:manage']) =>
  store.dispatch(
    sessionEstablished({
      id: 'u1',
      displayName: 'Portal Admin',
      roles: ['PORTAL_ADMIN'],
      permissions,
      dashboard: 'PORTAL_ADMIN',
    }),
  );

const region = (name: string) => screen.getByRole('region', { name });
const sectionGroup = (number: number) =>
  screen.getByRole('group', { name: `Section ${String(number)}` });
const field = (scope: HTMLElement, name: RegExp) => within(scope).getByRole('textbox', { name });
const sectionNames = () =>
  screen
    .getAllByRole('group', { name: /^Section \d+$/ })
    .map((group) => (field(group, /^Section name/) as HTMLInputElement).value);
const publication = () => within(region('Publication'));
const button = (name: string | RegExp) => screen.getByRole('button', { name });
const openDraft = async (shown: ExamTemplate = template()) => {
  fetchSpy.mockResolvedValue(shown);
  await renderAt(DETAIL);
  await screen.findByRole('heading', { name: shown.name, level: 1 });
};

type User = ReturnType<typeof userEvent.setup>;
const choose = async (user: User, label: RegExp, option: string) => {
  await user.click(screen.getByRole('combobox', { name: label }));
  await user.click(await screen.findByRole('option', { name: option }));
};
/** Fills every required field of a new template with one section. */
const fillNew = async (user: User) => {
  await user.type(field(region('Basic information'), /^Template name/), 'Senior mock');
  await choose(user, /^Exam category/, 'Senior');
  await choose(user, /^Exam level/, 'Level 2');
  await user.click(screen.getByRole('radio', { name: 'Practice' }));
  await user.type(field(sectionGroup(1), /^Section name/), 'Reasoning');
  await user.type(field(sectionGroup(1), /^Question count/), '10');
  await user.type(field(sectionGroup(1), /^Marks per question/), '1');
  await user.type(screen.getByRole('textbox', { name: /^Exam duration/ }), '30');
  await user.click(screen.getByRole('radio', { name: 'Locked sequential navigation' }));
};

let optionsSpy: MockInstance<typeof examTemplateService.fetchOptions>;
let listSpy: MockInstance<typeof examTemplateService.fetchTemplates>;
let fetchSpy: MockInstance<typeof examTemplateService.fetchTemplate>;
let createSpy: MockInstance<typeof examTemplateService.createTemplate>;
let updateSpy: MockInstance<typeof examTemplateService.updateTemplate>;
let validateSpy: MockInstance<typeof examTemplateService.validateTemplate>;
let publishSpy: MockInstance<typeof examTemplateService.publishTemplate>;
let versionSpy: MockInstance<typeof examTemplateService.createVersion>;
let pendingSpy: MockInstance<typeof questionBankService.fetchQuestions>;
const pendingPage = (totalItems: number) => ({
  items: [],
  page: { page: 1, pageSize: 1, totalItems, totalPages: totalItems === 0 ? 0 : totalItems },
});

beforeEach(() => {
  queryClient.clear();
  signIn();
  optionsSpy = vi.spyOn(examTemplateService, 'fetchOptions').mockResolvedValue(OPTIONS);
  listSpy = vi
    .spyOn(examTemplateService, 'fetchTemplates')
    .mockResolvedValue(page([summary(), PUBLISHED_ROW]));
  fetchSpy = vi.spyOn(examTemplateService, 'fetchTemplate').mockResolvedValue(template());
  createSpy = vi.spyOn(examTemplateService, 'createTemplate').mockResolvedValue(template());
  updateSpy = vi.spyOn(examTemplateService, 'updateTemplate').mockResolvedValue(template());
  validateSpy = vi
    .spyOn(examTemplateService, 'validateTemplate')
    .mockResolvedValue(template({ validation: PASSED }));
  publishSpy = vi.spyOn(examTemplateService, 'publishTemplate').mockResolvedValue(PUBLISHED);
  versionSpy = vi.spyOn(examTemplateService, 'createVersion').mockResolvedValue(template());
  pendingSpy = vi.spyOn(questionBankService, 'fetchQuestions').mockResolvedValue(pendingPage(0));
});

afterEach(() => {
  vi.restoreAllMocks();
  Object.assign(contract, {
    browse: true,
    create: true,
    saveDraft: true,
    validate: true,
    publish: true,
    createVersion: true,
  } satisfies ExamTemplateContract);
  // Toasts live in the store and would otherwise be read by the next test.
  for (const toast of notificationsSlice.selectSlice(store.getState()).items) {
    store.dispatch(notificationDismissed(toast.id));
  }
  store.dispatch(sessionCleared());
});

describe('exam template list', () => {
  it('lists templates with category, level, type, version and status from the backend', async () => {
    await renderAt(LIST);
    const row = (await screen.findByRole('link', { name: 'Junior Level 1' })).closest(
      'tr',
    ) as HTMLElement;
    expect(row).toHaveTextContent('Junior');
    expect(row).toHaveTextContent('Level 1');
    expect(row).toHaveTextContent('Actual exam');
    expect(row).toHaveTextContent('Version 1');
    expect(row).toHaveTextContent('Draft');
    expect(row).toHaveTextContent('2 sections, 8 questions');
    const published = screen.getByRole('link', { name: 'Senior practice' }).closest('tr');
    expect(published).toHaveTextContent('Practice');
    expect(published).toHaveTextContent('Version 2');
    expect(published).toHaveTextContent('Published');
    for (const name of ['Created', 'Last updated']) {
      expect(screen.getByRole('columnheader', { name: new RegExp(name) })).toBeInTheDocument();
    }
    expect(listSpy).toHaveBeenCalledWith(
      expect.objectContaining({ q: '', categoryId: null, status: null, page: 1 }),
      expect.anything(),
    );
  });

  it('searches and filters with the categories, levels and statuses the backend returned', async () => {
    const user = userEvent.setup();
    await renderAt(LIST);
    await screen.findByRole('link', { name: 'Junior Level 1' });

    await choose(user, /^Category/, 'Senior');
    await choose(user, /^Level/, 'Level 2');
    await choose(user, /^Type/, 'Practice');
    await choose(user, /^Status/, 'Published');
    await user.type(screen.getByRole('searchbox', { name: 'Search' }), 'senior');
    await waitFor(() => {
      expect(listSpy).toHaveBeenLastCalledWith(
        expect.objectContaining({
          q: 'senior',
          categoryId: SENIOR,
          examLevelId: LEVEL_2,
          templateType: 'PRACTICE',
          status: 'PUBLISHED',
          page: 1,
        }),
        expect.anything(),
      );
    });
  });

  it('offers each row only the actions the backend allows', async () => {
    const user = userEvent.setup();
    await renderAt(LIST);
    await user.click(await screen.findByRole('button', { name: 'Actions for Junior Level 1' }));
    expect((await screen.findAllByRole('menuitem')).map((item) => item.textContent)).toEqual([
      'Edit draft',
      'Validate',
      'Publish',
    ]);
    await user.keyboard('{Escape}');

    await user.click(screen.getByRole('button', { name: 'Actions for Senior practice' }));
    expect((await screen.findAllByRole('menuitem')).map((item) => item.textContent)).toEqual([
      'View',
      'Create new version',
    ]);
  });

  it('creates a new version from the list after confirmation and opens the returned draft', async () => {
    const user = userEvent.setup();
    versionSpy.mockResolvedValue(
      template({ id: PUBLISHED_ROW.id, name: 'Senior practice', version: 3, latestVersion: 3 }),
    );
    await renderAt(LIST);
    await user.click(await screen.findByRole('button', { name: 'Actions for Senior practice' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Create new version' }));
    expect(versionSpy).not.toHaveBeenCalled();
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent('Version 2 stays published and unchanged');
    await user.click(within(dialog).getByRole('button', { name: 'Create new version' }));
    await waitFor(() => {
      expect(router.state.location.pathname).toBe(`/app/exam-templates/${PUBLISHED_ROW.id}`);
    });
    expect(versionSpy).toHaveBeenCalledTimes(1);
    expect(versionSpy).toHaveBeenCalledWith(PUBLISHED_ROW.id);
  });

  it('shows an empty state before any template exists', async () => {
    listSpy.mockResolvedValue(page([]));
    await renderAt(LIST);
    expect(await screen.findByText('No exam templates yet')).toBeInTheDocument();
  });

  it('explains a 403 instead of showing an empty list', async () => {
    listSpy.mockRejectedValue(new ApiError('forbidden', { status: 403 }));
    await renderAt(LIST);
    expect(
      await screen.findByText('You do not have permission to view exam templates.'),
    ).toBeInTheDocument();
  });

  it('turns away users who cannot manage exams', async () => {
    signIn(['exams:read']);
    await renderAt(LIST);
    await waitFor(() => {
      expect(router.state.location.pathname).toBe('/app/unauthorized');
    });
    expect(listSpy).not.toHaveBeenCalled();
  });
});

describe('new exam template', () => {
  it('groups the fields and fills the choices from the backend options', async () => {
    const user = userEvent.setup();
    await renderAt(NEW);
    await screen.findByRole('heading', { name: 'New exam template', level: 1 });
    for (const name of [
      'Basic information',
      'Sections',
      'Duration and navigation',
      'Marking',
      'Passing criteria',
      'Publication',
    ]) {
      expect(region(name)).toBeInTheDocument();
    }
    expect(screen.getByRole('radio', { name: 'Practice' })).not.toBeChecked();
    expect(screen.getByRole('radio', { name: 'Actual exam' })).not.toBeChecked();
    expect(screen.getByRole('radio', { name: 'Free navigation' })).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: /^Overall passing percentage/ })).toHaveValue('');
    expect(screen.getByRole('radio', { name: 'Qualifying rank' })).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: 'Qualifying percentile' })).toBeInTheDocument();

    await user.click(screen.getByRole('combobox', { name: /^Exam category/ }));
    expect((await screen.findAllByRole('option')).map((item) => item.textContent)).toEqual([
      'Junior',
      'Senior',
    ]);
    await user.keyboard('{Escape}');

    // Nothing is saved yet, so there is nothing to validate or publish.
    expect(publication().getByRole('button', { name: 'Validate template' })).toBeDisabled();
    expect(publication().getByRole('button', { name: 'Publish template' })).toBeDisabled();
    expect(publication().getAllByText('Save the draft first.')).toHaveLength(2);
  });

  it('explains the navigation mode and shows the penalty only with negative marking on', async () => {
    const user = userEvent.setup();
    await renderAt(NEW);
    await screen.findByRole('heading', { name: 'New exam template', level: 1 });

    await user.click(screen.getByRole('radio', { name: 'Free navigation' }));
    expect(region('Duration and navigation')).toHaveTextContent(/sections in any order/);
    await user.click(screen.getByRole('radio', { name: 'Locked sequential navigation' }));
    expect(region('Duration and navigation')).toHaveTextContent(/cannot return to it/);

    const penalty = /^Marks deducted for each wrong answer/;
    expect(screen.queryByRole('textbox', { name: penalty })).not.toBeInTheDocument();
    await user.click(screen.getByRole('switch', { name: /Negative marking/ }));
    expect(screen.getByRole('textbox', { name: penalty })).toBeInTheDocument();

    await user.click(screen.getByRole('radio', { name: 'Qualifying rank' }));
    expect(screen.getByRole('textbox', { name: /^Qualifying rank/ })).toBeInTheDocument();
  });

  it('starts Level 1 from 7 sections of 5 questions and keeps them editable', async () => {
    const user = userEvent.setup();
    await renderAt(NEW);
    await screen.findByRole('heading', { name: 'New exam template', level: 1 });
    await choose(user, /^Exam level/, 'Level 1');

    expect(screen.getAllByRole('group', { name: /^Section \d+$/ })).toHaveLength(7);
    for (let number = 1; number <= 7; number += 1) {
      expect(field(sectionGroup(number), /^Question count/)).toHaveValue('5');
    }
    expect(region('Sections')).toHaveTextContent('Total: 35 questions in 7 sections');
    expect(
      screen.getByText(/Level default: 7 sections of 5 questions \(35 questions\)/),
    ).toBeInTheDocument();

    // Editing one count changes that section only.
    await user.clear(field(sectionGroup(3), /^Question count/));
    await user.type(field(sectionGroup(3), /^Question count/), '8');
    expect(region('Sections')).toHaveTextContent('Total: 38 questions in 7 sections');
    expect(field(sectionGroup(2), /^Question count/)).toHaveValue('5');
    await user.click(button('Remove Section 7'));
    expect(region('Sections')).toHaveTextContent('Total: 33 questions in 6 sections');
  });

  it('never replaces sections the administrator already entered', async () => {
    const user = userEvent.setup();
    await renderAt(NEW);
    await screen.findByRole('heading', { name: 'New exam template', level: 1 });
    await user.type(field(sectionGroup(1), /^Section name/), 'My section');
    await user.type(field(sectionGroup(1), /^Question count/), '12');
    await choose(user, /^Exam level/, 'Level 1');

    expect(sectionNames()).toEqual(['My section']);
    expect(field(sectionGroup(1), /^Question count/)).toHaveValue('12');
    // The default is offered, and applied only on request.
    await user.click(button('Replace the sections with this default'));
    expect(screen.getAllByRole('group', { name: /^Section \d+$/ })).toHaveLength(7);
  });

  it('adds, edits, reorders and removes sections', async () => {
    const user = userEvent.setup();
    await renderAt(NEW);
    await screen.findByRole('heading', { name: 'New exam template', level: 1 });

    expect(button('Remove Section 1')).toBeDisabled();
    await user.type(field(sectionGroup(1), /^Section name/), 'Alpha');
    await user.click(button('Add section'));
    await user.type(field(sectionGroup(2), /^Section name/), 'Beta');
    await user.click(button('Add section'));
    await user.type(field(sectionGroup(3), /^Section name/), 'Gamma');
    await user.type(field(sectionGroup(3), /^Question count/), '4');
    expect(sectionNames()).toEqual(['Alpha', 'Beta', 'Gamma']);

    expect(button('Move Section 1 up')).toBeDisabled();
    expect(button('Move Section 3 down')).toBeDisabled();
    await user.click(button('Move Section 3 up'));
    expect(sectionNames()).toEqual(['Alpha', 'Gamma', 'Beta']);
    // The moved section keeps its own values.
    expect(field(sectionGroup(2), /^Question count/)).toHaveValue('4');
    await user.click(button('Move Section 1 down'));
    expect(sectionNames()).toEqual(['Gamma', 'Alpha', 'Beta']);

    await user.click(button('Remove Section 2'));
    expect(sectionNames()).toEqual(['Gamma', 'Beta']);
    expect(region('Sections')).toHaveTextContent('Total: 4 questions in 2 sections');
  });

  it('lists every invalid field, links to it, and sends nothing', async () => {
    const user = userEvent.setup();
    await renderAt(NEW);
    await screen.findByRole('heading', { name: 'New exam template', level: 1 });
    await user.type(field(sectionGroup(1), /^Question count/), '0');
    await user.type(field(sectionGroup(1), /^Easy/), '2');
    await user.type(field(sectionGroup(1), /^Topics/), 'Addition, addition');
    await user.type(screen.getByRole('textbox', { name: /^Exam duration/ }), '0');
    await user.type(screen.getByRole('textbox', { name: /^Overall passing percentage/ }), '120');
    await user.click(screen.getByRole('switch', { name: /Negative marking/ }));
    await user.click(button('Create draft'));

    const list = await screen.findByRole('list', { name: 'Fields that need attention' });
    for (const text of [
      'Template name: Enter a template name.',
      'Exam category: Choose an exam category.',
      'Template type: Choose practice or actual exam.',
      'Section 1: Question count: Enter a whole number of 1 or more.',
      'Section 1: Topics: The topic "addition" is listed twice.',
      'Section 1: Difficulty mix: Enter all three difficulty counts',
      'Exam duration: Enter whole minutes of 1 or more.',
      'Negative marking penalty: Enter the marks deducted for each wrong answer.',
      'Overall passing percentage: Enter a percentage from 0 to 100',
    ]) {
      expect(list).toHaveTextContent(text);
    }
    expect(createSpy).not.toHaveBeenCalled();

    await user.click(within(list).getByRole('button', { name: 'Exam duration' }));
    expect(screen.getByRole('textbox', { name: /^Exam duration/ })).toHaveFocus();
    // The entries are still there.
    expect(field(sectionGroup(1), /^Topics/)).toHaveValue('Addition, addition');
  });

  it('creates a practice template once, and reports success only after the server answers', async () => {
    const user = userEvent.setup();
    const request = deferred<ExamTemplate>();
    createSpy.mockReturnValue(request.promise);
    await renderAt(NEW);
    await screen.findByRole('heading', { name: 'New exam template', level: 1 });
    await fillNew(user);

    await user.dblClick(button('Create draft'));
    expect(await screen.findByRole('button', { name: 'Saving…' })).toHaveAttribute(
      'aria-disabled',
      'true',
    );
    expect(screen.queryByText('Template created')).not.toBeInTheDocument();
    expect(createSpy).toHaveBeenCalledTimes(1);
    expect(createSpy).toHaveBeenCalledWith({
      name: 'Senior mock',
      categoryId: SENIOR,
      examLevelId: LEVEL_2,
      templateType: 'PRACTICE',
      durationMinutes: 30,
      navigationMode: 'LOCKED_SEQUENTIAL',
      negativeMarking: { enabled: false, marksPerWrongAnswer: null },
      passing: { overallPercentage: null },
      progression: { type: 'NONE', value: null },
      resumePolicy: {
        enabled: true,
        maxResumes: 5,
        allowNewTabResume: true,
        allowBrowserRestart: true,
        timerContinuesWhileOffline: true,
      },
      proctoringPolicy: {
        enabled: true,
        maxViolations: 5,
        flagAfter: 3,
        action: 'FLAG_FOR_REVIEW',
      },
      violationRules: null,
      scoringConfig: {
        scorePrecision: 2,
        percentagePrecision: 2,
        allowNegativeScores: false,
        multipleChoice: null,
        sectionMinimumPercentage: null,
        tieBreakers: [],
        qualification: { nextLevel: null },
        sections: [],
      },
      sections: [
        {
          name: 'Reasoning',
          questionCount: 10,
          topics: [],
          difficultyMix: null,
          marksPerQuestion: 1,
          durationMinutes: null,
          minimumScore: null,
        },
      ],
    });

    const created = template({ name: 'Senior mock', templateType: 'PRACTICE' });
    fetchSpy.mockResolvedValue(created);
    await act(async () => {
      request.resolve(created);
      await request.promise;
    });
    expect(await screen.findByText('Template created')).toBeInTheDocument();
    await waitFor(() => {
      expect(router.state.location.pathname).toBe(DETAIL);
    });
  });

  it('sends an actual exam template with its marking and passing rules', async () => {
    const user = userEvent.setup();
    await renderAt(NEW);
    await screen.findByRole('heading', { name: 'New exam template', level: 1 });
    await fillNew(user);
    await user.click(screen.getByRole('radio', { name: 'Actual exam' }));
    await user.click(screen.getByRole('switch', { name: /Negative marking/ }));
    await user.type(
      screen.getByRole('textbox', { name: /^Marks deducted for each wrong answer/ }),
      '0.25',
    );
    await user.type(screen.getByRole('textbox', { name: /^Overall passing percentage/ }), '45');
    await user.click(screen.getByRole('radio', { name: 'Qualifying percentile' }));
    await user.type(screen.getByRole('textbox', { name: /^Qualifying percentile/ }), '90');
    await user.click(button('Create draft'));

    await waitFor(() => {
      expect(createSpy).toHaveBeenCalledTimes(1);
    });
    expect(createSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        templateType: 'ACTUAL',
        negativeMarking: { enabled: true, marksPerWrongAnswer: 0.25 },
        passing: { overallPercentage: 45 },
        progression: { type: 'PERCENTILE', value: 90 },
      }),
    );
  });

  it.each([
    ['unauthorized', 401, /session has ended/],
    ['forbidden', 403, /do not have permission to change exam templates/],
    ['network', undefined, /Unable to reach the server/],
    ['timeout', undefined, /took too long/],
  ] as const)('keeps the form after a %s failure', async (kind, status, message) => {
    const user = userEvent.setup();
    createSpy.mockRejectedValue(new ApiError(kind, { status }));
    await renderAt(NEW);
    await screen.findByRole('heading', { name: 'New exam template', level: 1 });
    await fillNew(user);
    await user.click(button('Create draft'));

    const alert = (await screen.findByText('Draft not saved')).closest('[role]') as HTMLElement;
    expect(alert).toHaveTextContent(message);
    expect(screen.queryByText('Template created')).not.toBeInTheDocument();
    expect(field(region('Basic information'), /^Template name/)).toHaveValue('Senior mock');
    expect(field(sectionGroup(1), /^Section name/)).toHaveValue('Reasoning');
    expect(button('Create draft')).toBeEnabled();
    expect(router.state.location.pathname).toBe(NEW);
  });

  it('shows backend field errors on their fields and clears one when it is edited', async () => {
    const user = userEvent.setup();
    createSpy.mockRejectedValue(
      new ApiError('validation', {
        status: 422,
        fieldErrors: [
          { field: 'sections.0.topics', issue: 'No approved question has the topic "Sets".' },
          { field: 'name', issue: 'A template with this name already exists.' },
        ],
      }),
    );
    await renderAt(NEW);
    await screen.findByRole('heading', { name: 'New exam template', level: 1 });
    await fillNew(user);
    await user.type(field(sectionGroup(1), /^Topics/), 'Sets');
    await user.click(button('Create draft'));

    const list = await screen.findByRole('list', { name: 'Fields that need attention' });
    expect(list).toHaveTextContent('Section 1: Topics: No approved question has the topic "Sets".');
    expect(list).toHaveTextContent('Template name: A template with this name already exists.');
    expect(field(sectionGroup(1), /^Topics/)).toHaveValue('Sets');
    expect(field(sectionGroup(1), /^Topics/)).toBeInvalid();

    await user.type(field(region('Basic information'), /^Template name/), ' 2');
    expect(screen.queryByText(/A template with this name already exists/)).not.toBeInTheDocument();
    expect(screen.getAllByText(/No approved question has the topic/).length).toBeGreaterThan(0);
  });
});

describe('draft exam template', () => {
  it('fills the form from the saved version', async () => {
    await openDraft();
    expect(field(region('Basic information'), /^Template name/)).toHaveValue('Junior Level 1');
    expect(screen.getByRole('radio', { name: 'Actual exam' })).toBeChecked();
    expect(sectionNames()).toEqual(['Arithmetic', 'Logic']);
    expect(field(sectionGroup(1), /^Topics/)).toHaveValue('Addition');
    expect(field(sectionGroup(2), /^Hard/)).toHaveValue('1');
    expect(field(sectionGroup(2), /^Minimum score/)).toHaveValue('4');
    expect(screen.getByRole('textbox', { name: /^Overall passing percentage/ })).toHaveValue('40');
    expect(publication().getByText('Draft')).toBeInTheDocument();
    expect(publication().getByText(/has not been validated/)).toBeInTheDocument();
    expect(fetchSpy).toHaveBeenCalledWith(ID, null, expect.anything());
    // Nothing changed yet, so there is nothing to save.
    expect(button('Save draft')).toBeDisabled();
  });

  it('saves the whole configuration with the version it was read at', async () => {
    const user = userEvent.setup();
    const saved = template({
      name: 'Junior Level 1 (2027)',
      updatedAt: '2026-12-02T09:00:00.000Z',
    });
    updateSpy.mockResolvedValue(saved);
    await openDraft();
    await user.type(field(region('Basic information'), /^Template name/), ' (2027)');
    await user.dblClick(button('Save draft'));

    expect(await screen.findByText('Draft saved')).toBeInTheDocument();
    expect(updateSpy).toHaveBeenCalledTimes(1);
    expect(updateSpy).toHaveBeenCalledWith(
      ID,
      expect.objectContaining({
        name: 'Junior Level 1 (2027)',
        sections: [
          expect.objectContaining({ name: 'Arithmetic', questionCount: 5, topics: ['Addition'] }),
          expect.objectContaining({
            name: 'Logic',
            difficultyMix: { easy: 1, medium: 1, hard: 1 },
            durationMinutes: 20,
            minimumScore: 4,
          }),
        ],
      }),
      SAVED_AT,
    );
    expect(
      await screen.findByRole('heading', { name: 'Junior Level 1 (2027)', level: 1 }),
    ).toBeInTheDocument();
    expect(button('Save draft')).toBeDisabled();
  });

  it('shows the default resume policy and saves a changed limit with the configuration', async () => {
    const user = userEvent.setup();
    updateSpy.mockResolvedValue(template({ updatedAt: '2026-12-02T09:00:00.000Z' }));
    await openDraft();
    const policy = region('Resume policy');
    const limit = within(policy).getByRole('textbox', { name: /Maximum number of resumes/ });
    expect(limit).toHaveValue('5');
    expect(within(policy).getByRole('switch', { name: /new tab or window/ })).toBeChecked();
    expect(
      within(policy).getByText(/timer keeps running while a student is offline/),
    ).toBeInTheDocument();
    await user.clear(limit);
    await user.type(limit, '2');
    await user.click(within(policy).getByRole('switch', { name: /browser was closed or crashed/ }));
    await user.click(button('Save draft'));
    await waitFor(() => {
      expect(updateSpy).toHaveBeenCalledTimes(1);
    });
    expect(updateSpy).toHaveBeenCalledWith(
      ID,
      expect.objectContaining({
        resumePolicy: {
          enabled: true,
          maxResumes: 2,
          allowNewTabResume: true,
          allowBrowserRestart: false,
          timerContinuesWhileOffline: true,
        },
      }),
      SAVED_AT,
    );
  });

  it('refuses a resume limit above 20 and sends nothing', async () => {
    const user = userEvent.setup();
    await openDraft();
    const policy = region('Resume policy');
    const limit = within(policy).getByRole('textbox', { name: /Maximum number of resumes/ });
    await user.clear(limit);
    await user.type(limit, '21');
    await user.click(button('Save draft'));
    expect(await screen.findAllByText(/from 0 to 20/i)).not.toHaveLength(0);
    expect(updateSpy).not.toHaveBeenCalled();
  });

  it('shows the default proctoring policy and saves a changed one with the configuration', async () => {
    const user = userEvent.setup();
    updateSpy.mockResolvedValue(template({ updatedAt: '2026-12-02T09:00:00.000Z' }));
    await openDraft();
    const policy = region('Proctoring policy');
    const limit = within(policy).getByRole('textbox', { name: /Violation limit/ });
    const flag = within(policy).getByRole('textbox', { name: /Flag for review after/ });
    expect(limit).toHaveValue('5');
    expect(flag).toHaveValue('3');
    expect(
      within(policy).getByRole('radio', { name: /Flag the attempt for review/ }),
    ).toBeChecked();
    await user.clear(limit);
    await user.type(limit, '4');
    await user.click(within(policy).getByRole('radio', { name: /Submit the exam automatically/ }));
    await user.click(button('Save draft'));
    await waitFor(() => {
      expect(updateSpy).toHaveBeenCalledTimes(1);
    });
    expect(updateSpy).toHaveBeenCalledWith(
      ID,
      expect.objectContaining({
        proctoringPolicy: { enabled: true, maxViolations: 4, flagAfter: 3, action: 'FORCE_SUBMIT' },
      }),
      SAVED_AT,
    );
  });

  it('shows the default scoring and saves tie-breakers in the order chosen', async () => {
    const user = userEvent.setup();
    updateSpy.mockResolvedValue(template({ updatedAt: '2026-12-02T09:00:00.000Z' }));
    await openDraft();
    const scoring = region('Scoring configuration');
    expect(
      within(scoring).getByRole('textbox', { name: /Decimals kept in the score/ }),
    ).toHaveValue('2');
    expect(
      within(scoring).getByText(/Students with the same score share the same rank/),
    ).toBeInTheDocument();
    await user.click(within(scoring).getByRole('button', { name: /Earlier submission/ }));
    await user.click(within(scoring).getByRole('button', { name: /More correct answers/ }));
    await user.click(
      within(scoring).getByRole('button', { name: /Move "More correct answers" up/ }),
    );
    await user.type(within(scoring).getByRole('textbox', { name: /Next level/ }), 'level 2');
    await user.click(within(scoring).getByRole('radio', { name: /Partial marking/ }));
    await user.click(button('Save draft'));
    await waitFor(() => {
      expect(updateSpy).toHaveBeenCalledTimes(1);
    });
    const [id, sent, readAt] = updateSpy.mock.calls[0] as [string, TemplateConfiguration, string];
    expect(id).toBe(ID);
    expect(readAt).toBe(SAVED_AT);
    expect(sent.scoringConfig).toMatchObject({
      tieBreakers: ['MORE_CORRECT', 'EARLIER_SUBMISSION'],
      multipleChoice: 'PARTIAL_MARKING',
      qualification: { nextLevel: 'LEVEL_2' },
    });
  });

  it('refuses a score precision above 4 and sends nothing', async () => {
    const user = userEvent.setup();
    await openDraft();
    const scoring = region('Scoring configuration');
    const precision = within(scoring).getByRole('textbox', { name: /Decimals kept in the score/ });
    await user.clear(precision);
    await user.type(precision, '7');
    await user.click(button('Save draft'));
    expect(await screen.findAllByText(/from 0 to 4/i)).not.toHaveLength(0);
    expect(updateSpy).not.toHaveBeenCalled();
  });

  it('refuses flagging after the limit and sends nothing', async () => {
    const user = userEvent.setup();
    await openDraft();
    const policy = region('Proctoring policy');
    const flag = within(policy).getByRole('textbox', { name: /Flag for review after/ });
    await user.clear(flag);
    await user.type(flag, '9');
    await user.click(button('Save draft'));
    expect(await screen.findAllByText(/cannot start after the limit/i)).not.toHaveLength(0);
    expect(updateSpy).not.toHaveBeenCalled();
  });

  it('stops on a 409: keeps the entries and asks to load the latest version', async () => {
    const user = userEvent.setup();
    updateSpy.mockRejectedValue(new ApiError('conflict', { status: 409 }));
    await openDraft();
    await user.type(field(region('Basic information'), /^Template name/), ' edited');
    fetchSpy.mockResolvedValue(
      template({ name: 'Renamed elsewhere', updatedAt: '2026-12-03T09:00:00.000Z' }),
    );
    await user.click(button('Save draft'));

    expect((await screen.findAllByText(/changed by someone else/)).length).toBeGreaterThan(0);
    expect(field(region('Basic information'), /^Template name/)).toHaveValue(
      'Junior Level 1 edited',
    );
    expect(button('Save draft')).toBeDisabled();
    expect(publication().getByRole('button', { name: 'Validate template' })).toBeDisabled();
    await waitFor(() => {
      expect(fetchSpy).toHaveBeenCalledTimes(2);
    });

    await user.click(await screen.findByRole('button', { name: 'Load the latest version' }));
    await waitFor(() => {
      expect(field(region('Basic information'), /^Template name/)).toHaveValue('Renamed elsewhere');
    });
    expect(
      screen.queryByRole('button', { name: 'Load the latest version' }),
    ).not.toBeInTheDocument();
  });

  it('shows the availability the backend returned and blocks publishing after a failed check', async () => {
    const user = userEvent.setup();
    const request = deferred<ExamTemplate>();
    validateSpy.mockReturnValue(request.promise);
    await openDraft();
    expect(publication().getByRole('button', { name: 'Publish template' })).toBeDisabled();
    expect(publication().getByText('Validate the template before publishing.')).toBeInTheDocument();

    await user.dblClick(publication().getByRole('button', { name: 'Validate template' }));
    expect(await publication().findByRole('button', { name: 'Validating…' })).toBeInTheDocument();
    await act(async () => {
      request.resolve(template({ validation: FAILED }));
      await request.promise;
    });
    const results = await screen.findByRole('group', { name: 'Validation results' });
    expect(validateSpy).toHaveBeenCalledTimes(1);
    expect(validateSpy).toHaveBeenCalledWith(ID, SAVED_AT);
    expect(results).toHaveTextContent('Failed');
    expect(results).toHaveTextContent(/Eligible for publication\s*No/);
    const rows = within(results).getAllByRole('row');
    expect(rows[1]).toHaveTextContent(/1\. Arithmetic\s*5\s*12\s*None/);
    expect(rows[2]).toHaveTextContent('2. Logic');
    expect(rows[2]).toHaveTextContent('Hard, any topic: needs 1, 0 available, 1 missing');
    expect(rows[2]).toHaveTextContent('2 missing');
    expect(results).toHaveTextContent('Section 2 needs 2 more approved questions.');

    expect(publication().getByRole('button', { name: 'Publish template' })).toBeDisabled();
    expect(
      publication().getByText('The last validation failed. Fix the problems and validate again.'),
    ).toBeInTheDocument();
    expect(publishSpy).not.toHaveBeenCalled();

    // The result links to the field that has to change.
    await user.click(within(results).getByRole('button', { name: 'Go to field' }));
    expect(field(sectionGroup(2), /^Easy/)).toHaveFocus();
  });

  it('points a short section to matching questions that wait for review', async () => {
    pendingSpy.mockResolvedValue(pendingPage(4));
    await openDraft(template({ validation: FAILED }));
    const results = await screen.findByRole('group', { name: 'Validation results' });
    const link = await within(results).findByRole('link', { name: 'Review them' });
    expect(results).toHaveTextContent('4 matching questions are pending review.');
    const target = new URL(link.getAttribute('href') ?? '', 'http://localhost');
    expect(target.pathname).toBe('/app/question-bank');
    expect(Object.fromEntries(target.searchParams)).toEqual({
      reviewStatus: 'PENDING_REVIEW',
      categoryId: JUNIOR,
      usableAtLevelId: LEVEL_1,
      difficulty: 'HARD',
    });
    expect(pendingSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        reviewStatus: 'PENDING_REVIEW',
        categoryId: JUNIOR,
        usableAtLevelId: LEVEL_1,
        difficulty: 'HARD',
        topic: null,
        pageSize: 1,
      }),
      expect.anything(),
    );
  });

  it('says nothing about review when no matching question waits', async () => {
    await openDraft(template({ validation: FAILED }));
    const results = await screen.findByRole('group', { name: 'Validation results' });
    await waitFor(() => {
      expect(pendingSpy).toHaveBeenCalled();
    });
    expect(within(results).queryByRole('link', { name: 'Review them' })).not.toBeInTheDocument();
  });

  it('treats a result as out of date once the form changes', async () => {
    const user = userEvent.setup();
    await openDraft(template({ validation: PASSED }));
    expect(publication().getByRole('button', { name: 'Publish template' })).toBeEnabled();

    await user.type(field(sectionGroup(1), /^Question count/), '0');
    expect(publication().getByText('This result is out of date')).toBeInTheDocument();
    expect(publication().getByRole('button', { name: 'Publish template' })).toBeDisabled();
    expect(publication().getByRole('button', { name: 'Validate template' })).toBeDisabled();
    expect(
      publication().getByText('Save your changes and validate again before publishing.'),
    ).toBeInTheDocument();
  });

  it('publishes once after confirmation and shows the status the server returned', async () => {
    const user = userEvent.setup();
    const request = deferred<ExamTemplate>();
    publishSpy.mockReturnValue(request.promise);
    await openDraft(template({ validation: PASSED }));
    await user.click(publication().getByRole('button', { name: 'Publish template' }));

    const dialog = await screen.findByRole('dialog', { name: 'Publish version 1?' });
    expect(publishSpy).not.toHaveBeenCalled();
    for (const text of [
      'Junior Level 1',
      'Actual exam',
      /Total questions\s*8/,
      '60 minutes',
      'Free navigation',
      'Overall 40%, minimum score in 1 section',
      /Question bank validation\s*Passed/,
    ]) {
      expect(dialog).toHaveTextContent(text);
    }
    await user.dblClick(within(dialog).getByRole('button', { name: 'Publish version 1' }));
    expect(await within(dialog).findByRole('button', { name: 'Publishing…' })).toHaveAttribute(
      'aria-disabled',
      'true',
    );
    expect(publishSpy).toHaveBeenCalledTimes(1);
    expect(publishSpy).toHaveBeenCalledWith(ID, SAVED_AT);
    // Still a draft on screen until the server confirms.
    expect(screen.queryByText('Template published')).not.toBeInTheDocument();

    await act(async () => {
      request.resolve(PUBLISHED);
      await request.promise;
    });
    expect(await screen.findByText('Template published')).toBeInTheDocument();
    expect(await screen.findByText('Version 1 is published and read-only')).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Save draft' })).not.toBeInTheDocument();
  });

  it('stays a draft when the server refuses to publish, and reloads the check', async () => {
    const user = userEvent.setup();
    publishSpy.mockRejectedValue(
      new ApiError('validation', { status: 422, code: 'EXAM_TEMPLATE_NOT_PUBLISHABLE' }),
    );
    await openDraft(template({ validation: PASSED }));
    fetchSpy.mockResolvedValue(template({ validation: FAILED }));
    await user.click(publication().getByRole('button', { name: 'Publish template' }));
    await user.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: 'Publish version 1' }),
    );

    expect((await screen.findAllByText('Template not published')).length).toBeGreaterThan(0);
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });
    expect(screen.queryByText('Template published')).not.toBeInTheDocument();
    expect(publication().getByText('Draft')).toBeInTheDocument();
    expect(
      await publication().findByText(
        'The last validation failed. Fix the problems and validate again.',
      ),
    ).toBeInTheDocument();
    expect(publication().getByRole('button', { name: 'Publish template' })).toBeDisabled();
  });
});

describe('published exam template', () => {
  it('is read-only and says that changes need a new version', async () => {
    await openDraft(PUBLISHED);
    expect(screen.getByText('Version 1 is published and read-only')).toBeInTheDocument();
    expect(screen.getByText(/Changes need a new version/)).toBeInTheDocument();
    for (const control of [
      ...screen.getAllByRole('textbox'),
      ...screen.getAllByRole('radio'),
      ...screen.getAllByRole('combobox'),
      screen.getByRole('switch', { name: /Negative marking/ }),
      screen.getByRole('switch', { name: /Allow students to resume/ }),
      screen.getByRole('switch', { name: /new tab or window/ }),
      screen.getByRole('switch', { name: /browser was closed or crashed/ }),
      screen.getByRole('switch', { name: /Allow negative scores/ }),
    ]) {
      expect(control).toBeDisabled();
    }
    for (const name of [
      'Save draft',
      'Add section',
      'Remove Section 1',
      'Move Section 1 down',
      'Validate template',
      'Publish template',
    ]) {
      expect(screen.queryByRole('button', { name })).not.toBeInTheDocument();
    }
    expect(region('Publication')).toHaveTextContent(/Statuss*Published/);
    expect(publication().getByRole('button', { name: 'Create new version' })).toBeEnabled();
  });

  it('starts a new version on the server and shows the draft it returned', async () => {
    const user = userEvent.setup();
    const draft = template({
      version: 2,
      latestVersion: 2,
      publishedVersion: 1,
      name: 'Junior Level 1',
      durationMinutes: 75,
      versions: [
        {
          versionId: 'ver-2',
          version: 2,
          status: 'DRAFT',
          publishedAt: null,
          createdAt: SAVED_AT,
          updatedAt: SAVED_AT,
          examCount: 0,
        },
        ...PUBLISHED.versions,
      ],
    });
    versionSpy.mockResolvedValue(draft);
    await openDraft(PUBLISHED);
    fetchSpy.mockResolvedValue(draft);
    await user.click(publication().getByRole('button', { name: 'Create new version' }));

    expect(await screen.findByText('New version created')).toBeInTheDocument();
    expect(versionSpy).toHaveBeenCalledTimes(1);
    expect(versionSpy).toHaveBeenCalledWith(ID);
    // The form is the server's copy: version 2, a draft, with the values it returned.
    await waitFor(() => {
      expect(screen.getByRole('textbox', { name: /^Exam duration/ })).toHaveValue('75');
    });
    expect(screen.getByRole('textbox', { name: /^Exam duration/ })).toBeEnabled();
    expect(publication().getByText('Version 2')).toBeInTheDocument();
    expect(publication().getByRole('link', { name: 'Version 1' })).toHaveAttribute(
      'href',
      `${DETAIL}?version=1`,
    );
  });

  it('opens an earlier version read-only with a way back to the latest', async () => {
    fetchSpy.mockResolvedValue({
      ...PUBLISHED,
      latestVersion: 2,
      allowedActions: PUBLISHED_ACTIONS,
    });
    await renderAt(`${DETAIL}?version=1`);
    expect(
      await screen.findByText('You are viewing version 1 (Published). It is read-only.'),
    ).toBeInTheDocument();
    expect(fetchSpy).toHaveBeenCalledWith(ID, 1, expect.anything());
    expect(screen.getByRole('link', { name: 'Open the latest version' })).toHaveAttribute(
      'href',
      DETAIL,
    );
    expect(screen.queryByRole('button', { name: 'Create new version' })).not.toBeInTheDocument();
  });

  it('explains a template that does not exist', async () => {
    fetchSpy.mockRejectedValue(new ApiError('notFound', { status: 404 }));
    await renderAt(DETAIL);
    expect(await screen.findByText('Exam template not found')).toBeInTheDocument();
  });
});

describe('capabilities the contract does not have', () => {
  it('follows the endpoint registry', async () => {
    const actual = await vi.importActual<typeof AccessModule>('./access');
    expect(actual.EXAM_TEMPLATE_CONTRACT).toEqual({
      browse: true,
      create: true,
      saveDraft: true,
      validate: true,
      publish: true,
      createVersion: true,
    });
  });

  it('requests nothing and says so when templates cannot be listed', async () => {
    Object.assign(contract, { browse: false, create: false });
    await renderAt(LIST);
    expect(await screen.findByText('Exam templates are not available yet')).toBeInTheDocument();
    expect(button('Create template')).toBeDisabled();
    expect(screen.getByText('Not available yet')).toBeInTheDocument();
    expect(listSpy).not.toHaveBeenCalled();
    expect(optionsSpy).not.toHaveBeenCalled();
  });

  it('disables validation, publishing and new versions with "Not available yet"', async () => {
    Object.assign(contract, { validate: false, publish: false, createVersion: false });
    await openDraft(template({ validation: PASSED }));
    expect(publication().getByRole('button', { name: 'Validate template' })).toBeDisabled();
    expect(publication().getByRole('button', { name: 'Publish template' })).toBeDisabled();
    expect(publication().getAllByText('Not available yet')).toHaveLength(2);
    expect(validateSpy).not.toHaveBeenCalled();
    expect(publishSpy).not.toHaveBeenCalled();
  });

  it('shows a draft read-only when drafts cannot be saved', async () => {
    Object.assign(contract, { saveDraft: false });
    await openDraft();
    expect(screen.getByText('Saving a draft is not available yet.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Save draft' })).not.toBeInTheDocument();
    expect(field(region('Basic information'), /^Template name/)).toBeDisabled();
  });
});

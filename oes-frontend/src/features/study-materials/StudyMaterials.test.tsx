import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { App } from '@/app/App';
import { queryClient } from '@/app/providers/app-services';
import { AppProviders } from '@/app/providers/AppProviders';
import { router } from '@/app/routes/router';
import { ApiError } from '@/services/api/api-error';
import { studyMaterialService } from '@/services/study-materials/study-material-service';
import { store } from '@/store';
import { sessionCleared, sessionEstablished } from '@/store/slices/auth-slice';
import {
  type MaterialAction,
  type MaterialOptions,
  type StudyMaterial,
} from '@/types/study-materials';

const OPTIONS: MaterialOptions = {
  levels: [{ id: 'l-1', name: 'Level 1' }],
  categories: [{ id: 'c-1', name: 'Junior' }],
  sections: [{ id: 's-1', name: 'Numbers', topics: [{ id: 't-1', name: 'Patterns' }] }],
  types: [],
  difficulties: [],
  visibilityTypes: [],
  statuses: [],
  videoProviders: ['youtube.com', 'vimeo.com'],
  limits: {
    maxFileBytes: 25 * 1024 * 1024,
    maxVideoBytes: 100 * 1024 * 1024,
    maxContentLength: 100_000,
  },
};

function material(overrides: Partial<StudyMaterial> = {}): StudyMaterial {
  return {
    id: 'm-1',
    title: 'Number patterns',
    description: 'Practice sheet',
    type: 'PDF',
    level: { id: 'l-1', name: 'Level 1' },
    category: { id: 'c-1', name: 'Junior' },
    section: { id: 's-1', name: 'Numbers' },
    topic: { id: 't-1', name: 'Patterns' },
    difficulty: 'EASY',
    visibility: { type: 'ALL_STUDENTS', categoryIds: [], categories: [] },
    downloadAllowed: true,
    status: 'DRAFT',
    hasSource: true,
    fileName: 'patterns.pdf',
    fileSize: 2048,
    contentType: 'application/pdf',
    externalUrl: null,
    videoProvider: null,
    content: null,
    publishedAt: null,
    updatedAt: '2026-12-11T05:00:00.000Z',
    createdAt: '2026-12-09T05:00:00.000Z',
    createdBy: 'Priya Nair',
    allowedActions: ['EDIT', 'PUBLISH', 'PREVIEW'],
    ...overrides,
  };
}

const page = <TItem,>(items: TItem[]) => ({
  items,
  page: { page: 1, pageSize: 20, totalItems: items.length, totalPages: 1 },
});

async function open(url: string, heading: string | RegExp) {
  await act(() => router.navigate(url));
  render(
    <AppProviders>
      <App />
    </AppProviders>,
  );
  return screen.findByRole('heading', { name: heading, level: 1 });
}

function signIn(permissions: string[]) {
  store.dispatch(
    sessionEstablished({
      id: 'u-1',
      displayName: 'Priya Nair',
      roles: ['PORTAL_ADMIN'],
      permissions,
      dashboard: 'PORTAL_ADMIN',
    }),
  );
}

const MANAGER = ['portal-admin-dashboard:view', 'study-materials:read', 'study-materials:manage'];

describe('Study material library (admin)', () => {
  beforeEach(() => {
    queryClient.clear();
    signIn(MANAGER);
    vi.spyOn(studyMaterialService, 'fetchOptions').mockResolvedValue(OPTIONS);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    store.dispatch(sessionCleared());
  });

  it('reads filters from the URL and offers only the actions the server allows', async () => {
    const fetch = vi.spyOn(studyMaterialService, 'fetchMaterials').mockResolvedValue(
      page([
        material(),
        material({
          id: 'm-2',
          title: 'Archived sheet',
          status: 'ARCHIVED',
          allowedActions: ['RESTORE'],
        }),
        material({ id: 'm-3', title: 'Locked sheet', allowedActions: [] as MaterialAction[] }),
      ]),
    );
    const user = userEvent.setup();
    await open('/app/study-materials?levelId=l-1&status=DRAFT&type=PDF', 'Study materials');
    expect(fetch).toHaveBeenLastCalledWith(
      expect.objectContaining({ levelId: 'l-1', status: 'DRAFT', type: 'PDF' }),
      expect.anything(),
    );

    const menu = async (title: string) => {
      const row = (await screen.findByRole('link', { name: title })).closest('tr');
      if (!row) throw new Error('row missing');
      await user.click(within(row).getByRole('button', { name: /actions/i }));
    };
    await menu('Number patterns');
    expect(screen.getByRole('menuitem', { name: 'Edit' })).toBeVisible();
    expect(screen.getByRole('menuitem', { name: 'Publish' })).toBeVisible();
    expect(screen.queryByRole('menuitem', { name: 'Archive' })).not.toBeInTheDocument();
    await user.keyboard('{Escape}');
    await menu('Archived sheet');
    expect(screen.getByRole('menuitem', { name: 'Restore' })).toBeVisible();
    expect(screen.queryByRole('menuitem', { name: 'Edit' })).not.toBeInTheDocument();
    await user.keyboard('{Escape}');
    await menu('Locked sheet');
    expect(screen.queryByRole('menuitem', { name: 'Edit' })).not.toBeInTheDocument();
    expect(screen.queryByRole('menuitem', { name: 'Publish' })).not.toBeInTheDocument();
  });

  it('publishes after confirmation and shows the server details when it is refused', async () => {
    vi.spyOn(studyMaterialService, 'fetchMaterials').mockResolvedValue(page([material()]));
    const change = vi
      .spyOn(studyMaterialService, 'changeStatus')
      .mockRejectedValueOnce(
        new ApiError('validation', {
          status: 422,
          code: 'STUDY_MATERIAL_NOT_PUBLISHABLE',
          fieldErrors: [{ field: 'level', issue: 'A level is required.' }],
        }),
      )
      .mockResolvedValueOnce(material({ status: 'PUBLISHED', allowedActions: ['UNPUBLISH'] }));
    const user = userEvent.setup();
    await open('/app/study-materials', 'Study materials');
    const row = (await screen.findByRole('link', { name: 'Number patterns' })).closest('tr');
    if (!row) throw new Error('row missing');
    await user.click(within(row).getByRole('button', { name: /actions/i }));
    await user.click(screen.getByRole('menuitem', { name: 'Publish' }));
    const dialog = await screen.findByRole('dialog');
    expect(change).not.toHaveBeenCalled();
    await user.click(within(dialog).getByRole('button', { name: 'Publish' }));
    expect(await within(dialog).findByText('Level: A level is required.')).toBeVisible();
    await user.click(within(dialog).getByRole('button', { name: 'Publish' }));
    await waitFor(() => {
      expect(change).toHaveBeenLastCalledWith('m-1', 'publish');
    });
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });
  });

  it('hides creating from an administrator who can only read', async () => {
    signIn(['portal-admin-dashboard:view', 'study-materials:read']);
    vi.spyOn(studyMaterialService, 'fetchMaterials').mockResolvedValue(page([material()]));
    await open('/app/study-materials', 'Study materials');
    await screen.findByRole('link', { name: 'Number patterns' });
    expect(screen.queryByRole('button', { name: 'New material' })).not.toBeInTheDocument();
  });

  it('validates the form before sending anything', async () => {
    const create = vi.spyOn(studyMaterialService, 'createMaterial');
    const user = userEvent.setup();
    await open('/app/study-materials/new', 'New study material');
    await user.click(await screen.findByRole('button', { name: 'Save draft' }));
    expect(await screen.findByText('Enter a title.')).toBeVisible();
    expect(screen.getByText('Choose the material type.')).toBeVisible();
    expect(create).not.toHaveBeenCalled();
  });

  it('shows the server details against the form fields and offers a reload on a stale save', async () => {
    const current = material();
    vi.spyOn(studyMaterialService, 'fetchMaterial').mockResolvedValue(current);
    const update = vi
      .spyOn(studyMaterialService, 'updateMaterial')
      .mockRejectedValueOnce(
        new ApiError('validation', {
          status: 422,
          code: 'STUDY_MATERIAL_CLASSIFICATION_INVALID',
          fieldErrors: [{ field: 'topicId', issue: 'The topic is not in this section.' }],
        }),
      )
      .mockRejectedValueOnce(
        new ApiError('conflict', { status: 409, code: 'STUDY_MATERIAL_CONFLICT' }),
      );
    const user = userEvent.setup();
    await open('/app/study-materials/m-1/edit', /Edit Number patterns/);
    await user.click(await screen.findByRole('button', { name: 'Save changes' }));
    expect(await screen.findByText('The topic is not in this section.')).toBeVisible();
    expect(update).toHaveBeenCalledWith(
      'm-1',
      expect.objectContaining({ expectedUpdatedAt: current.updatedAt, type: 'PDF' }),
    );
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    expect(await screen.findByText('Someone else changed this material')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Reload the latest version' })).toBeVisible();
  });

  it('does not let an archived material be edited', async () => {
    vi.spyOn(studyMaterialService, 'fetchMaterial').mockResolvedValue(
      material({ status: 'ARCHIVED', allowedActions: ['RESTORE'] }),
    );
    await open('/app/study-materials/m-1/edit', 'Edit study material');
    expect(await screen.findByText('This material cannot be edited')).toBeVisible();
  });
});

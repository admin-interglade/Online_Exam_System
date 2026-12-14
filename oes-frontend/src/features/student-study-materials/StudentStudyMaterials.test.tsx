import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { App } from '@/app/App';
import { queryClient } from '@/app/providers/app-services';
import { AppProviders } from '@/app/providers/AppProviders';
import { NAVIGATION_ITEMS } from '@/app/routes/feature-registry';
import { router } from '@/app/routes/router';
import { ApiError } from '@/services/api/api-error';
import { studentStudyMaterialService } from '@/services/study-materials/study-material-service';
import { store } from '@/store';
import { sessionCleared, sessionEstablished } from '@/store/slices/auth-slice';
import {
  type StudentMaterial,
  type StudentMaterialPage,
  type StudentMaterialSummary,
} from '@/types/study-materials';

const summary = (overrides: Partial<StudentMaterialSummary> = {}): StudentMaterialSummary => ({
  id: 'm-1',
  title: 'Number patterns',
  description: 'Practice sheet',
  type: 'PDF',
  level: { id: 'l-1', name: 'Level 1' },
  category: null,
  section: { id: 's-1', name: 'Numbers' },
  topic: { id: 't-1', name: 'Patterns' },
  difficulty: 'EASY',
  downloadAllowed: true,
  publishedAt: '2026-12-10T05:00:00.000Z',
  ...overrides,
});

const material = (overrides: Partial<StudentMaterial> = {}): StudentMaterial => ({
  ...summary(),
  content: null,
  accessUrl: 'https://files.example.com/view/m-1?sig=abc',
  expiresAt: new Date(Date.now() + 10 * 60_000).toISOString(),
  externalUrl: null,
  fileName: 'patterns.pdf',
  contentType: 'application/pdf',
  ...overrides,
});

const listPage = (items: StudentMaterialSummary[]): StudentMaterialPage => ({
  items,
  page: { page: 1, pageSize: 12, totalItems: items.length, totalPages: 1 },
  filters: {
    levels: [{ id: 'l-1', name: 'Level 1' }],
    categories: [],
    sections: [{ id: 's-1', name: 'Numbers', topics: [{ id: 't-1', name: 'Patterns' }] }],
    types: [{ code: 'PDF', label: null }],
    difficulties: [{ code: 'EASY', label: null }],
  },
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

function signIn(permissions: string[] = ['study-materials:view', 'student-dashboard:view']) {
  store.dispatch(
    sessionEstablished({
      id: 'student-1',
      displayName: 'Kavya Rao',
      roles: ['STUDENT'],
      permissions,
      dashboard: 'STUDENT',
    }),
  );
}

describe('Study materials (student)', () => {
  beforeEach(() => {
    queryClient.clear();
    signIn();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    store.dispatch(sessionCleared());
  });

  it('adds a sidebar link for students who can view study materials', () => {
    expect(NAVIGATION_ITEMS.some((item) => item.id === 'student-study-materials')).toBe(true);
  });

  it('lists materials, sends the URL filters and reads the options from meta.filters', async () => {
    const fetch = vi
      .spyOn(studentStudyMaterialService, 'fetchMaterials')
      .mockResolvedValue(
        listPage([summary(), summary({ id: 'm-2', title: 'Quiet sheet', downloadAllowed: false })]),
      );
    await open(
      '/app/student/study-materials?levelId=l-1&difficulty=EASY&search=pat',
      'Study materials',
    );
    expect(await screen.findByRole('link', { name: 'Number patterns' })).toBeVisible();
    expect(screen.getByRole('link', { name: 'Quiet sheet' })).toBeVisible();
    expect(screen.getByText('View only')).toBeVisible();
    expect(fetch).toHaveBeenLastCalledWith(
      expect.objectContaining({ levelId: 'l-1', difficulty: 'EASY', search: 'pat', pageSize: 12 }),
      expect.anything(),
    );
    expect(screen.getByRole('combobox', { name: 'Level' })).toHaveValue('Level 1');
  });

  it('shows an empty state when nothing matches', async () => {
    vi.spyOn(studentStudyMaterialService, 'fetchMaterials').mockResolvedValue(listPage([]));
    await open('/app/student/study-materials?type=PDF', 'Study materials');
    expect(await screen.findByText('No study materials match')).toBeVisible();
    expect(
      screen.getAllByRole('button', { name: 'Clear search and filters' }).length,
    ).toBeGreaterThan(0);
  });

  it('shows the viewer and a Download button that opens a fresh URL when downloads are allowed', async () => {
    vi.spyOn(studentStudyMaterialService, 'fetchMaterial').mockResolvedValue(material());
    const download = vi.spyOn(studentStudyMaterialService, 'download').mockResolvedValue({
      downloadUrl: 'https://files.example.com/dl/m-1?sig=zzz',
      fileName: 'patterns.pdf',
      expiresAt: null,
    });
    const click = vi
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(() => undefined);
    const user = userEvent.setup();
    await open('/app/student/study-materials/m-1', 'Number patterns');
    const frame = await screen.findByTitle('Number patterns');
    expect(frame).toHaveAttribute('src', 'https://files.example.com/view/m-1?sig=abc');
    await user.click(screen.getByRole('button', { name: 'Download' }));
    await waitFor(() => {
      expect(download).toHaveBeenCalledWith('m-1');
    });
    await waitFor(() => {
      expect(click).toHaveBeenCalled();
    });
  });

  it('hides the Download button when the material cannot be downloaded', async () => {
    vi.spyOn(studentStudyMaterialService, 'fetchMaterial').mockResolvedValue(
      material({ downloadAllowed: false }),
    );
    await open('/app/student/study-materials/m-1', 'Number patterns');
    await screen.findByTitle('Number patterns');
    expect(screen.queryByRole('button', { name: 'Download' })).not.toBeInTheDocument();
    expect(screen.getByText('View only')).toBeVisible();
  });

  it('tells the student when the server refuses a download', async () => {
    vi.spyOn(studentStudyMaterialService, 'fetchMaterial').mockResolvedValue(material());
    vi.spyOn(studentStudyMaterialService, 'download').mockRejectedValue(
      new ApiError('forbidden', { status: 403, code: 'STUDY_MATERIAL_DOWNLOAD_NOT_ALLOWED' }),
    );
    const user = userEvent.setup();
    await open('/app/student/study-materials/m-1', 'Number patterns');
    await user.click(await screen.findByRole('button', { name: 'Download' }));
    expect(await screen.findByText(/Downloading this material is not allowed/)).toBeVisible();
  });

  it('renders an article from sanitized HTML only', async () => {
    vi.spyOn(studentStudyMaterialService, 'fetchMaterial').mockResolvedValue(
      material({
        type: 'ARTICLE',
        downloadAllowed: false,
        accessUrl: null,
        expiresAt: null,
        content:
          '<h2>Counting</h2><p onclick="x()">Count <b>up</b></p><script>window.hacked = 1</script>',
      }),
    );
    await open('/app/student/study-materials/m-1', 'Number patterns');
    expect(await screen.findByRole('heading', { name: 'Counting', level: 2 })).toBeVisible();
    expect(document.querySelector('script')).toBeNull();
    expect(document.querySelector('[onclick]')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Download' })).not.toBeInTheDocument();
  });

  it('embeds a video link from a supported provider and links to it', async () => {
    vi.spyOn(studentStudyMaterialService, 'fetchMaterial').mockResolvedValue(
      material({
        type: 'VIDEO_LINK',
        downloadAllowed: false,
        accessUrl: null,
        expiresAt: null,
        externalUrl: 'https://www.youtube.com/watch?v=abcDEF12345',
      }),
    );
    await open('/app/student/study-materials/m-1', 'Number patterns');
    const frame = await screen.findByTitle('Number patterns');
    expect(frame).toHaveAttribute('src', 'https://www.youtube-nocookie.com/embed/abcDEF12345');
    expect(screen.getByRole('link', { name: /Open the video in a new tab/ })).toHaveAttribute(
      'href',
      'https://www.youtube.com/watch?v=abcDEF12345',
    );
  });

  it('asks to reload when the signed URL has expired, and reads the material again', async () => {
    const fetch = vi
      .spyOn(studentStudyMaterialService, 'fetchMaterial')
      .mockResolvedValueOnce(material({ expiresAt: new Date(Date.now() - 1000).toISOString() }))
      .mockResolvedValueOnce(material());
    const user = userEvent.setup();
    await open('/app/student/study-materials/m-1', 'Number patterns');
    expect(await screen.findByText('This view has expired')).toBeVisible();
    expect(screen.queryByTitle('Number patterns')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Reload the material' }));
    expect(await screen.findByTitle('Number patterns')).toBeVisible();
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('shows a friendly page for a material that is not available', async () => {
    vi.spyOn(studentStudyMaterialService, 'fetchMaterial').mockRejectedValue(
      new ApiError('notFound', { status: 404, code: 'STUDY_MATERIAL_NOT_FOUND' }),
    );
    await open('/app/student/study-materials/gone', 'Study material');
    expect(await screen.findByText('This material is not available')).toBeVisible();
    expect(screen.getByRole('link', { name: 'Back to study materials' })).toBeVisible();
  });

  it('keeps students without the permission out', async () => {
    store.dispatch(sessionCleared());
    signIn(['student-dashboard:view']);
    const fetch = vi.spyOn(studentStudyMaterialService, 'fetchMaterials');
    await act(() => router.navigate('/app/student/study-materials'));
    render(
      <AppProviders>
        <App />
      </AppProviders>,
    );
    await waitFor(() => {
      expect(router.state.location.pathname).not.toBe('/app/student/study-materials');
    });
    expect(fetch).not.toHaveBeenCalled();
  });
});

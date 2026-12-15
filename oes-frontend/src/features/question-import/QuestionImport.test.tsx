import { MemoryRouter } from 'react-router';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, type MockInstance, vi } from 'vitest';

import { App } from '@/app/App';
import { AppProviders } from '@/app/providers/AppProviders';
import { router } from '@/app/routes/router';
import { apiClient } from '@/services/api/api-client';
import { ApiError } from '@/services/api/api-error';
import {
  parseImportResult,
  questionImportService,
} from '@/services/question-import/question-import-service';
import { store } from '@/store';
import { sessionCleared, sessionEstablished } from '@/store/slices/auth-slice';
import { type ImportResult, type ImportRow } from '@/types/question-import';
import { saveBlob } from '@/utils/download';

import {
  QUESTION_IMPORT_CONTRACT,
  QUESTION_IMPORT_PATH,
  type QuestionImportContract,
} from './access';
import { checkFile, describeFailure, matchesFilter } from './import-model';
import { BulkImportScreen } from './pages/BulkImportPage';

vi.mock('@/utils/download', () => ({ saveBlob: vi.fn() }));

/** Every capability agreed, with a preview step. */
const FULL: QuestionImportContract = {
  templateDownload: true,
  templateFormats: ['xlsx', 'csv'],
  fileExtensions: ['.xlsx', '.csv'],
  maxFileBytes: 1024,
  imageZip: true,
  maxImageZipBytes: 4096,
  preview: true,
  importQuestions: true,
  errorReport: true,
  answerTypes: ['TEXT', 'NUMERIC'],
  complexityLevels: ['EASY', 'HARD'],
};
/** The import request validates by itself: no preview step. */
const IMPORT_ONLY: QuestionImportContract = { ...FULL, preview: false };

const row = (overrides: Partial<ImportRow>): ImportRow => ({
  rowNumber: 2,
  questionText: 'What is 7 × 8?',
  category: 'Junior',
  complexity: 'EASY',
  answerType: 'NUMERIC',
  validation: 'VALID',
  duplicate: 'NONE',
  duplicateReason: null,
  action: null,
  reviewStatus: null,
  issues: [],
  ...overrides,
});

const ROWS: ImportRow[] = [
  row({}),
  row({
    rowNumber: 3,
    questionText: null,
    validation: 'INVALID',
    issues: [{ field: 'question_text', message: 'Question text is required.' }],
  }),
  row({
    rowNumber: 4,
    questionText: 'Capital of France?',
    duplicate: 'EXACT',
    duplicateReason: 'Same text as an existing question.',
  }),
  row({
    rowNumber: 5,
    questionText: 'What is the capital of France?',
    duplicate: 'SIMILAR',
    duplicateReason: 'Close to an existing question.',
  }),
];

const PREVIEW: ImportResult = {
  stage: 'PREVIEW',
  importId: null,
  outcome: 'PARTIAL',
  summary: {
    totalRows: 4,
    importedCount: null,
    failedCount: 1,
    exactDuplicateCount: 1,
    similarDuplicateCount: 1,
    pendingReviewCount: null,
  },
  rows: ROWS,
  errorReportAvailable: false,
  replayed: false,
};

const PARTIAL_IMPORT: ImportResult = {
  stage: 'IMPORT',
  importId: 'IMP-7',
  outcome: 'PARTIAL',
  summary: {
    totalRows: 4,
    importedCount: 2,
    failedCount: 1,
    exactDuplicateCount: 1,
    similarDuplicateCount: 1,
    pendingReviewCount: 2,
  },
  rows: [
    row({ action: 'IMPORTED', reviewStatus: 'Pending Review' }),
    row({
      rowNumber: 3,
      validation: 'INVALID',
      action: 'REJECTED',
      issues: [{ field: 'marks', message: 'Marks must be a number.' }],
    }),
    row({
      rowNumber: 4,
      duplicate: 'EXACT',
      duplicateReason: 'Same text as an existing question.',
      action: 'SKIPPED',
    }),
  ],
  errorReportAvailable: true,
  replayed: false,
};

const csv = (name = 'questions.csv', bytes = 20) =>
  new File([new Uint8Array(bytes)], name, { type: 'text/csv' });
const zipFile = (name = 'images.zip') =>
  new File([new Uint8Array(30)], name, { type: 'application/zip' });

function renderScreen(contract: QuestionImportContract, client = new QueryClient()) {
  const view = render(
    <MemoryRouter>
      <QueryClientProvider client={client}>
        <BulkImportScreen contract={contract} />
      </QueryClientProvider>
    </MemoryRouter>,
  );
  return { ...view, client };
}

const button = (name: string | RegExp) => screen.getByRole('button', { name });
const metric = (label: string) =>
  within(screen.getByLabelText('Summary')).getByText(label).parentElement?.textContent;
const pick = (user: ReturnType<typeof userEvent.setup>, file: File) =>
  user.upload(screen.getByTestId('question-import-file'), file);
const confirmBox = () => screen.getByRole('checkbox', { name: /I have checked this file/ });

let previewSpy: MockInstance<typeof questionImportService.preview>;
let importSpy: MockInstance<typeof questionImportService.importQuestions>;

beforeEach(() => {
  previewSpy = vi.spyOn(questionImportService, 'preview').mockResolvedValue(PREVIEW);
  importSpy = vi.spyOn(questionImportService, 'importQuestions').mockResolvedValue(PARTIAL_IMPORT);
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.mocked(saveBlob).mockClear();
});

describe('question import model', () => {
  const rules = { extensions: ['.xlsx', '.csv'], maxBytes: 100 };

  it('checks the file type, emptiness and size', () => {
    expect(checkFile(csv('questions.xls'), rules)).toMatch(/not a supported file type/);
    expect(checkFile(csv('questions.csv', 0), rules)).toMatch(/is empty/);
    expect(checkFile(csv('questions.csv', 101), rules)).toMatch(/the limit is 100 B/);
    expect(checkFile(csv('QUESTIONS.CSV', 100), rules)).toBeNull();
    expect(checkFile(csv('questions.csv', 5000), { ...rules, maxBytes: null })).toBeNull();
  });

  it('describes authentication, authorization and file errors without backend text', () => {
    expect(
      describeFailure(new ApiError('unauthorized', { status: 401 }), 'IMPORT').message,
    ).toMatch(/session has ended/);
    expect(describeFailure(new ApiError('forbidden', { status: 403 }), 'IMPORT').message).toMatch(
      /do not have permission/,
    );
    expect(describeFailure(new ApiError('unknown', { status: 413 }), 'PREVIEW').message).toMatch(
      /larger than the server accepts/,
    );
    const missing = describeFailure(
      new ApiError('validation', {
        status: 422,
        fieldErrors: [
          { field: 'file.columns', issue: 'stack trace at /srv/app' },
          { field: 'file.columns', issue: 'another' },
        ],
      }),
      'PREVIEW',
    );
    expect(missing.fields).toEqual(['file.columns']);
    expect(JSON.stringify(missing)).not.toContain('/srv/app');
  });

  it('treats an unanswered import as uncertain, but not an unanswered validation', () => {
    expect(describeFailure(new ApiError('timeout'), 'IMPORT').uncertain).toBe(true);
    expect(describeFailure(new ApiError('server', { status: 500 }), 'IMPORT').uncertain).toBe(true);
    expect(describeFailure(new ApiError('timeout'), 'PREVIEW').uncertain).toBe(false);
    expect(describeFailure(new ApiError('forbidden', { status: 403 }), 'IMPORT').uncertain).toBe(
      false,
    );
  });

  it('keeps duplicates apart from valid and invalid rows', () => {
    const groups = (filter: Parameters<typeof matchesFilter>[1]) =>
      ROWS.filter((item) => matchesFilter(item, filter)).map((item) => item.rowNumber);
    expect(groups('VALID')).toEqual([2]);
    expect(groups('INVALID')).toEqual([3]);
    expect(groups('EXACT')).toEqual([4]);
    expect(groups('SIMILAR')).toEqual([5]);
    expect(groups(null)).toEqual([2, 3, 4, 5]);
  });
});

describe('question import service', () => {
  it('never reaches the network while the endpoints are not agreed', async () => {
    vi.restoreAllMocks();
    const request = vi.spyOn(apiClient, 'request');
    const files = { file: csv(), imageZip: null };
    await expect(questionImportService.importQuestions(files)).rejects.toBeInstanceOf(ApiError);
    await expect(questionImportService.preview(files)).rejects.toBeInstanceOf(ApiError);
    await expect(questionImportService.downloadTemplate('xlsx')).rejects.toBeInstanceOf(ApiError);
    await expect(questionImportService.downloadErrorReport('IMP-1')).rejects.toBeInstanceOf(
      ApiError,
    );
    expect(request).not.toHaveBeenCalled();
  });

  it('reads a result and refuses one with a missing count', () => {
    const { stage: _stage, ...wire } = PARTIAL_IMPORT;
    expect(parseImportResult({ data: wire }, 'IMPORT')).toEqual(PARTIAL_IMPORT);
    const broken = { ...wire, summary: { ...wire.summary, failedCount: undefined } };
    expect(() => parseImportResult({ data: broken }, 'IMPORT')).toThrow(ApiError);
  });
});

describe('Bulk import screen', () => {
  it('shows nothing as working while the backend contract is missing', () => {
    renderScreen(QUESTION_IMPORT_CONTRACT);
    expect(screen.getByText('Bulk import is not available yet')).toBeInTheDocument();
    expect(button('Download Excel template')).toBeDisabled();
    expect(button('Download CSV template')).toBeDisabled();
    expect(button('Choose question file')).toBeDisabled();
    expect(button('Validate file')).toBeDisabled();
    expect(button('Import questions')).toBeDisabled();
    expect(screen.getByText('Importing questions is not available yet.')).toBeInTheDocument();
    expect(screen.queryByTestId('question-import-zip')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Summary')).not.toBeInTheDocument();
    expect(screen.queryByText(/Import completed/)).not.toBeInTheDocument();
  });

  it('explains the template, answer types, images and the review workflow', () => {
    renderScreen(FULL);
    const guide = within(screen.getByRole('region', { name: 'Instructions' }));
    for (const column of ['category_id', 'question_text', 'answer_type', 'image_reference']) {
      expect(guide.getAllByText(column).length).toBeGreaterThan(0);
    }
    expect(guide.getByText(/use one of TEXT, NUMERIC/)).toBeInTheDocument();
    expect(guide.getByText(/Draft \/ Pending\s+Review/)).toBeInTheDocument();
  });

  it('downloads the template and reports a failed download', async () => {
    const blob = new Blob(['x']);
    const download = vi
      .spyOn(questionImportService, 'downloadTemplate')
      .mockResolvedValueOnce(blob)
      .mockRejectedValueOnce(new ApiError('server', { status: 500 }));
    renderScreen(FULL);
    const user = userEvent.setup();

    await user.click(button('Download Excel template'));
    await waitFor(() => {
      expect(saveBlob).toHaveBeenCalledWith(blob, 'question-import-template.xlsx');
    });
    expect(download).toHaveBeenCalledWith('xlsx');

    await user.click(button('Download CSV template'));
    expect(await screen.findByText('The template was not downloaded')).toBeInTheDocument();
    expect(saveBlob).toHaveBeenCalledTimes(1);
  });

  it('refuses an unsupported or oversized file and keeps the import off', async () => {
    renderScreen(FULL);
    const user = userEvent.setup({ applyAccept: false });

    await pick(user, csv('questions.pdf'));
    expect(await screen.findByText(/not a supported file type/)).toBeInTheDocument();
    await pick(user, csv('big.csv', 2000));
    expect(await screen.findByText(/the limit is 1\.0 KB/)).toBeInTheDocument();

    expect(screen.queryByText('questions.pdf')).not.toBeInTheDocument();
    expect(button('Validate file')).toBeDisabled();
    expect(button('Import questions')).toBeDisabled();
    expect(previewSpy).not.toHaveBeenCalled();
    expect(importSpy).not.toHaveBeenCalled();
  });

  it('selects, replaces and removes the file, warning once import options exist', async () => {
    renderScreen(FULL);
    const user = userEvent.setup();

    await pick(user, csv('first.csv'));
    expect(screen.getByText('first.csv')).toBeInTheDocument();
    expect(screen.getByText('20 B')).toBeInTheDocument();
    // Selecting a file sends nothing.
    expect(previewSpy).not.toHaveBeenCalled();
    expect(importSpy).not.toHaveBeenCalled();

    // No options entered yet: replaced without a warning.
    await pick(user, csv('second.csv'));
    expect(screen.getByText('second.csv')).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    // With an image ZIP chosen, replacing asks first.
    await user.upload(screen.getByTestId('question-import-zip'), zipFile());
    await pick(user, csv('third.csv'));
    const dialog = within(await screen.findByRole('dialog'));
    expect(dialog.getByText('Replace the question file?')).toBeInTheDocument();
    expect(screen.getByText('second.csv')).toBeInTheDocument();
    await user.click(dialog.getByRole('button', { name: 'Replace file' }));
    expect(await screen.findByText('third.csv')).toBeInTheDocument();
    expect(screen.getByText('images.zip')).toBeInTheDocument();

    await user.click(button('Remove question file'));
    await user.click(await screen.findByRole('button', { name: 'Remove file' }));
    await waitFor(() => {
      expect(screen.queryByText('third.csv')).not.toBeInTheDocument();
    });
    expect(button('Choose question file')).toBeEnabled();
  });

  it('takes an optional image ZIP and refuses other files', async () => {
    renderScreen(FULL);
    const user = userEvent.setup({ applyAccept: false });
    const input = screen.getByTestId('question-import-zip');

    await user.upload(input, csv('images.rar'));
    expect(await screen.findByText(/Choose a \.zip file/)).toBeInTheDocument();
    await user.upload(input, zipFile());
    expect(screen.getByText('images.zip')).toBeInTheDocument();
    await user.click(button('Remove image ZIP'));
    expect(screen.queryByText('images.zip')).not.toBeInTheDocument();
  });

  it('validates first, shows row results and duplicates, then imports on confirmation', async () => {
    renderScreen(FULL);
    const user = userEvent.setup();
    const file = csv();
    const images = zipFile();
    await pick(user, file);
    await user.upload(screen.getByTestId('question-import-zip'), images);

    expect(button('Import questions')).toBeDisabled();
    expect(confirmBox()).toBeDisabled();
    expect(screen.getByText('Validate the file first.')).toBeInTheDocument();

    await user.click(button('Validate file'));
    const results = within(await screen.findByRole('region', { name: 'Validation results' }));
    expect(previewSpy).toHaveBeenCalledWith({ file, imageZip: images });
    expect(results.getByText('Some rows have problems')).toBeInTheDocument();
    expect(metric('Total rows processed')).toContain('4');
    expect(metric('Failed rows')).toContain('1');
    expect(screen.queryByText('Successfully imported')).not.toBeInTheDocument();

    // Row-level feedback names the field; duplicates are labelled and explained.
    expect(results.getByText('question_text:')).toBeInTheDocument();
    expect(results.getByText('Question text is required.')).toBeInTheDocument();
    expect(results.getByText('Exact duplicate')).toBeInTheDocument();
    expect(results.getByText('Potentially similar', { selector: 'span' })).toBeInTheDocument();
    expect(results.getByText(/Same text as an existing question/)).toBeInTheDocument();
    expect(results.getByText(/Close to an existing question/)).toBeInTheDocument();

    await user.click(results.getByRole('button', { name: 'View validation errors' }));
    expect(results.queryByText('Capital of France?')).not.toBeInTheDocument();
    expect(results.getByText('Question text is required.')).toBeInTheDocument();

    // Still nothing imported until the author confirms.
    expect(importSpy).not.toHaveBeenCalled();
    expect(button('Import questions')).toBeDisabled();
    await user.click(confirmBox());
    await user.click(button('Import questions'));
    expect(await screen.findByText('Import partially completed')).toBeInTheDocument();
    expect(importSpy).toHaveBeenCalledWith({ file, imageZip: images });
  });

  it('does not offer an import for a file that failed validation', async () => {
    previewSpy.mockResolvedValue({ ...PREVIEW, outcome: 'FAILED' });
    renderScreen(FULL);
    const user = userEvent.setup();
    await pick(user, csv());
    await user.click(button('Validate file'));
    expect(await screen.findByText('The file failed validation')).toBeInTheDocument();
    expect(confirmBox()).toBeDisabled();
    expect(button('Import questions')).toBeDisabled();
  });

  it('shows progress, sends one request, and reports a partial import with review status', async () => {
    let finish: (result: ImportResult) => void = () => undefined;
    importSpy.mockReturnValue(
      new Promise<ImportResult>((resolve) => {
        finish = resolve;
      }),
    );
    renderScreen(IMPORT_ONLY);
    const user = userEvent.setup();
    await pick(user, csv());
    await user.click(confirmBox());

    await user.click(button('Import questions'));
    expect(await screen.findByText(/Importing questions… Keep this page open/)).toBeInTheDocument();
    await user.click(button('Import questions'));
    await user.click(button('Import questions'));
    expect(importSpy).toHaveBeenCalledTimes(1);

    act(() => {
      finish(PARTIAL_IMPORT);
    });
    const results = within(await screen.findByRole('region', { name: 'Import results' }));
    // The outcome is stated in words inside an alert, not by colour alone.
    expect(results.getByRole('alert')).toHaveTextContent('Import partially completed');
    expect(metric('Total rows processed')).toContain('4');
    expect(metric('Successfully imported')).toContain('2');
    expect(metric('Failed rows')).toContain('1');
    expect(metric('Exact duplicates')).toContain('1');
    expect(metric('Potentially similar')).toContain('1');
    expect(metric('Awaiting review')).toContain('2');
    expect(results.getByText('Imported')).toBeInTheDocument();
    expect(results.getByText('Rejected')).toBeInTheDocument();
    expect(results.getByText('Skipped')).toBeInTheDocument();
    expect(results.getByText('Review status: Pending Review')).toBeInTheDocument();
    expect(results.queryByText(/approved/i)).not.toBeInTheDocument();

    // The same file cannot be imported twice.
    expect(button('Import questions')).toBeDisabled();
    expect(screen.getByText(/has already been imported/)).toBeInTheDocument();
    expect(importSpy).toHaveBeenCalledTimes(1);
  });

  it('links the pending questions of an import to the review queue', async () => {
    renderScreen(IMPORT_ONLY);
    const user = userEvent.setup();
    await pick(user, csv());
    await user.click(confirmBox());
    await user.click(button('Import questions'));

    const link = await screen.findByRole('link', { name: 'Review now' });
    const href = new URL(link.getAttribute('href') ?? '', 'http://localhost');
    expect(href.pathname).toBe('/app/question-bank');
    expect(href.searchParams.get('importId')).toBe('IMP-7');
    expect(href.searchParams.get('reviewStatus')).toBe('PENDING_REVIEW');
    expect(screen.getByText('2 questions are pending review')).toBeInTheDocument();
  });

  it('offers no review link when nothing is pending', async () => {
    importSpy.mockResolvedValueOnce({
      ...PARTIAL_IMPORT,
      summary: { ...PARTIAL_IMPORT.summary, pendingReviewCount: 0 },
    });
    renderScreen(IMPORT_ONLY);
    const user = userEvent.setup();
    await pick(user, csv());
    await user.click(confirmBox());
    await user.click(button('Import questions'));

    await screen.findByRole('region', { name: 'Import results' });
    expect(screen.queryByRole('link', { name: 'Review now' })).not.toBeInTheDocument();
  });

  it('reports a successful and a failed import as the backend states them', async () => {
    importSpy.mockResolvedValueOnce({
      ...PARTIAL_IMPORT,
      outcome: 'SUCCESS',
      summary: {
        totalRows: 1,
        importedCount: 1,
        failedCount: 0,
        exactDuplicateCount: 0,
        similarDuplicateCount: null,
        pendingReviewCount: null,
      },
      rows: [row({ action: 'IMPORTED' })],
      errorReportAvailable: false,
    });
    importSpy.mockResolvedValueOnce({
      ...PARTIAL_IMPORT,
      outcome: 'FAILED',
      summary: { ...PARTIAL_IMPORT.summary, importedCount: 0, failedCount: 4 },
    });
    renderScreen(IMPORT_ONLY);
    const user = userEvent.setup();

    await pick(user, csv('good.csv'));
    await user.click(confirmBox());
    await user.click(button('Import questions'));
    expect(await screen.findByText('Import completed')).toBeInTheDocument();
    expect(metric('Successfully imported')).toContain('1');
    // Counts the backend did not report are left out, never shown as zero.
    expect(screen.queryByText('Awaiting review')).not.toBeInTheDocument();
    expect(screen.queryByText('Potentially similar')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Download error report' })).not.toBeInTheDocument();

    // A corrected file can be submitted afterwards.
    await pick(user, csv('corrected.csv'));
    await user.click(confirmBox());
    await user.click(button('Import questions'));
    expect(await screen.findByText('Import failed')).toBeInTheDocument();
    expect(metric('Successfully imported')).toContain('0');
    expect(metric('Failed rows')).toContain('4');
    expect(screen.getByText('File: corrected.csv')).toBeInTheDocument();
  });

  it('downloads the error report, and explains a failed download', async () => {
    const report = new Blob(['row,error'], { type: 'text/csv' });
    const download = vi
      .spyOn(questionImportService, 'downloadErrorReport')
      .mockRejectedValueOnce(new ApiError('network'))
      .mockResolvedValueOnce(report);
    renderScreen(IMPORT_ONLY);
    const user = userEvent.setup();
    await pick(user, csv());
    await user.click(confirmBox());
    await user.click(button('Import questions'));

    await user.click(await screen.findByRole('button', { name: 'Download error report' }));
    expect(await screen.findByText('The error report was not downloaded')).toBeInTheDocument();
    expect(saveBlob).not.toHaveBeenCalled();

    await user.click(button('Download error report'));
    await waitFor(() => {
      expect(saveBlob).toHaveBeenCalledWith(report, 'question-import-errors-IMP-7.csv');
    });
    expect(download).toHaveBeenCalledWith('IMP-7');
    expect(screen.queryByText('The error report was not downloaded')).not.toBeInTheDocument();
  });

  it('hides the error report while its download is not agreed', async () => {
    renderScreen({ ...IMPORT_ONLY, errorReport: false });
    const user = userEvent.setup();
    await pick(user, csv());
    await user.click(confirmBox());
    await user.click(button('Import questions'));
    await screen.findByText('Import partially completed');
    expect(screen.queryByRole('button', { name: 'Download error report' })).not.toBeInTheDocument();
  });

  it('explains authentication, authorization and file errors, and allows another try', async () => {
    importSpy
      .mockRejectedValueOnce(new ApiError('unauthorized', { status: 401 }))
      .mockRejectedValueOnce(new ApiError('forbidden', { status: 403 }))
      .mockRejectedValueOnce(
        new ApiError('validation', {
          status: 422,
          fieldErrors: [{ field: 'file.columns', issue: 'question_text' }],
        }),
      );
    renderScreen(IMPORT_ONLY);
    const user = userEvent.setup();
    await pick(user, csv());
    await user.click(confirmBox());

    await user.click(button('Import questions'));
    expect(await screen.findByText(/session has ended/)).toBeInTheDocument();
    await user.click(button('Import questions'));
    expect(await screen.findByText(/do not have permission to import/)).toBeInTheDocument();
    await user.click(button('Import questions'));
    expect(await screen.findByText(/Reported for: file\.columns/)).toBeInTheDocument();
    expect(screen.queryByLabelText('Summary')).not.toBeInTheDocument();
  });

  it('does not resend a file whose import result is unknown', async () => {
    importSpy.mockRejectedValue(new ApiError('timeout'));
    renderScreen(IMPORT_ONLY);
    const user = userEvent.setup();
    await pick(user, csv());
    await user.click(confirmBox());
    await user.click(button('Import questions'));

    expect(await screen.findByText('The import result is unknown')).toBeInTheDocument();
    expect(button('Import questions')).toBeDisabled();
    expect(confirmBox()).toBeDisabled();
    expect(screen.queryByLabelText('Summary')).not.toBeInTheDocument();
    expect(importSpy).toHaveBeenCalledTimes(1);

    await user.click(button(/I have checked the question bank/));
    expect(screen.queryByText('The import result is unknown')).not.toBeInTheDocument();
    expect(button('Choose question file')).toBeEnabled();
  });

  it('keeps the last import results for the session', async () => {
    const first = renderScreen(IMPORT_ONLY);
    const user = userEvent.setup();
    await pick(user, csv('kept.csv'));
    await user.click(confirmBox());
    await user.click(button('Import questions'));
    await screen.findByText('Import partially completed');
    first.unmount();

    renderScreen(IMPORT_ONLY, first.client);
    expect(screen.getByText('Import partially completed')).toBeInTheDocument();
    expect(screen.getByText('File: kept.csv')).toBeInTheDocument();
    expect(screen.getByText('Marks must be a number.')).toBeInTheDocument();
  });
});

describe('Bulk import route', () => {
  afterEach(() => {
    store.dispatch(sessionCleared());
  });

  const open = async (permissions: string[]) => {
    store.dispatch(
      sessionEstablished({
        id: 'u1',
        displayName: 'Author',
        roles: ['PORTAL_ADMIN'],
        permissions,
        dashboard: 'PORTAL_ADMIN',
      }),
    );
    await act(() => router.navigate(QUESTION_IMPORT_PATH));
    render(
      <AppProviders>
        <App />
      </AppProviders>,
    );
  };

  it('opens for users who may manage questions', async () => {
    await open(['questions:read', 'questions:manage']);
    expect(
      await screen.findByRole('heading', { name: 'Bulk import questions', level: 1 }),
    ).toBeInTheDocument();
  });

  it('turns away users who may only read questions', async () => {
    await open(['questions:read']);
    await waitFor(() => {
      expect(router.state.location.pathname).toBe('/app/unauthorized');
    });
  });
});

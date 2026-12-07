import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { questionImportService } from '@/services/question-import/question-import-service';
import { type ImportFiles, type ImportResult } from '@/types/question-import';

/*
 * Bulk question import. Neither request is ever retried automatically: a repeated import could
 * create duplicate questions. The screens render their own error UI.
 */
const OPTIONS = { retry: false, meta: { suppressErrorNotification: true } } as const;

/** The last finished import and the file it came from, kept until the session ends. */
export interface FinishedImport {
  fileName: string;
  result: ImportResult;
}

const LAST_IMPORT_KEY = ['question-import', 'last-import'] as const;

/** Checks a file on the backend without importing it. */
export function usePreviewQuestionImport() {
  return useMutation({
    mutationFn: (files: ImportFiles) => questionImportService.preview(files),
    ...OPTIONS,
  });
}

export function useImportQuestions() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (files: ImportFiles) => questionImportService.importQuestions(files),
    onSuccess: (result, files) => {
      queryClient.setQueryData<FinishedImport>(LAST_IMPORT_KEY, {
        fileName: files.file.name,
        result,
      });
    },
    ...OPTIONS,
  });
}

/**
 * The last import's results, so they survive leaving the page. Never fetched: the cache is the
 * only source, and it is cleared when the session ends.
 */
export function useLastQuestionImport(): FinishedImport | null {
  const { data } = useQuery<FinishedImport | null>({
    queryKey: LAST_IMPORT_KEY,
    queryFn: () => null,
    enabled: false,
    staleTime: Infinity,
    gcTime: Infinity,
  });
  return data ?? null;
}

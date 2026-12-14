import { useCallback, useRef, useState } from 'react';
import { useNavigate } from 'react-router';

import { useRefreshMyExams } from '@/hooks/use-my-exams';
import { useNotify } from '@/hooks/use-notify';
import { normalizeApiError } from '@/services/api/api-error';
import { myExamsService } from '@/services/my-exams/my-exams-service';
import { type UpcomingExam } from '@/types/my-exams';
import { saveBlob } from '@/utils/download';

import { calendarErrorText, resumeErrorText } from './my-exams-model';
import { MY_EXAMS_PATHS } from './paths';

/**
 * Start and Continue. Start opens the existing exam start page, where the declaration, the
 * system check and identity verification happen before it calls `POST /start`. Continue calls
 * `POST /start` directly (the consent of the running attempt is already recorded): the server
 * re-checks eligibility and returns the running attempt, never a second one. Repeated clicks
 * while a request runs are ignored, and a refusal refreshes the exam list.
 */
export function useStartExam() {
  const navigate = useNavigate();
  const refresh = useRefreshMyExams();
  const [pendingExamId, setPendingExamId] = useState<string | null>(null);
  const [error, setError] = useState<{ examId: string; message: string } | null>(null);
  const busy = useRef(false);

  const start = useCallback(
    async (exam: UpcomingExam, kind: 'START' | 'CONTINUE') => {
      if (busy.current) return;
      setError(null);
      if (kind === 'START') {
        void navigate(MY_EXAMS_PATHS.start(exam.examId));
        return;
      }
      busy.current = true;
      setPendingExamId(exam.examId);
      try {
        const attempt = await myExamsService.resumeExam(exam.examId, crypto.randomUUID());
        void navigate(MY_EXAMS_PATHS.attempt(attempt.attemptId));
      } catch (failure: unknown) {
        const apiError = normalizeApiError(failure);
        setError({ examId: exam.examId, message: resumeErrorText(apiError) });
        // The session flow handles 401 itself; anything else may mean the state moved on.
        if (apiError.kind !== 'unauthorized') void refresh();
      } finally {
        busy.current = false;
        setPendingExamId(null);
      }
    },
    [navigate, refresh],
  );

  return {
    start,
    pendingExamId,
    error,
    clearError: useCallback(() => setError(null), []),
  };
}

/**
 * Add to Calendar: the backend's .ics file (never built in the browser), saved under the name
 * the server chose. One download at a time; repeated clicks while it runs are ignored.
 */
export function useCalendarDownload() {
  const notify = useNotify();
  const [pendingExamId, setPendingExamId] = useState<string | null>(null);
  const busy = useRef(false);

  const download = useCallback(
    async (exam: UpcomingExam) => {
      if (busy.current) return;
      busy.current = true;
      setPendingExamId(exam.examId);
      try {
        const file = await myExamsService.downloadCalendar(exam.examId, exam.examName);
        saveBlob(file.blob, file.fileName);
        notify.success('Calendar event downloaded. Open it to add the exam to your calendar.');
      } catch (failure: unknown) {
        notify.error(calendarErrorText(normalizeApiError(failure)));
      } finally {
        busy.current = false;
        setPendingExamId(null);
      }
    },
    [notify],
  );

  return { download, pendingExamId };
}

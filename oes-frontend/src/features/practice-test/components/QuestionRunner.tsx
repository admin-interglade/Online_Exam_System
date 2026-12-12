import { useCallback, useEffect, useRef, useState } from 'react';
import { Hourglass, Timer } from 'lucide-react';

import { Alert } from '@/components/alerts/Alert';
import { Button } from '@/components/buttons/Button';
import { Card } from '@/components/common/Card';
import { normalizeApiError } from '@/services/api/api-error';
import {
  type AnswerInput,
  type AnswerResult,
  type PracticeAttempt,
  type PracticeQuestion,
} from '@/types/practice-test';

import { formatClock } from '../practice-model';
import { useCountdown } from '../use-countdown';
import { QuestionForm } from './QuestionForm';

import styles from '../PracticeTest.module.css';

/** The last seconds of a question are announced and marked with text, not colour alone. */
const LOW_SECONDS = 5;

export interface QuestionRunnerProps {
  attempt: PracticeAttempt;
  questions: readonly PracticeQuestion[];
  /** Saves an answer or skip; rejects with an ApiError. */
  saveAnswer: (input: AnswerInput) => Promise<AnswerResult>;
  /** Finishes the attempt and leaves the runner; rejects with an ApiError. */
  finish: () => Promise<void>;
  /** Re-reads the attempt from the server (after the server disagreed about our position). */
  resync: () => void;
}

/**
 * The exam runner: one question at a time, forward only. The overall clock is anchored on the
 * server's `remainingSeconds` every time the server answers, and the running question's clock on
 * `questionRemainingSeconds`, so neither restarts on a reload; the per-question clock skips the
 * question when it runs out; running out of overall time (or answering the last question)
 * submits the test. Every request is sent once at a time, so a double click cannot save an answer
 * twice. A failed request keeps the student on the same question to try again.
 */
export function QuestionRunner({
  attempt,
  questions,
  saveAnswer,
  finish,
  resync,
}: QuestionRunnerProps) {
  const total = questions.length;
  const [index, setIndex] = useState(attempt.currentQuestionIndex);
  const [clock, setClock] = useState({ seconds: attempt.remainingSeconds, version: 0 });
  const [busy, setBusy] = useState(false);
  const [finishing, setFinishing] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [needsSubmit, setNeedsSubmit] = useState(false);
  const busyRef = useRef(false);
  const finishingRef = useRef(false);

  const limited = attempt.timePerQuestionSeconds > 0;
  const question = questions[index];

  const finishTest = useCallback(async () => {
    if (finishingRef.current) return;
    finishingRef.current = true;
    setFinishing(true);
    setNeedsSubmit(false);
    try {
      await finish();
    } catch (error) {
      finishingRef.current = false;
      setFinishing(false);
      setNeedsSubmit(true);
      setNotice(`The test could not be submitted. ${normalizeApiError(error).userMessage}`);
    }
  }, [finish]);

  const send = useCallback(
    async (input: AnswerInput) => {
      if (busyRef.current || finishingRef.current) return;
      busyRef.current = true;
      setBusy(true);
      setNotice(null);
      try {
        const result = await saveAnswer(input);
        setClock((current) => ({ seconds: result.remainingSeconds, version: current.version + 1 }));
        if (result.finished || result.nextQuestionIndex >= total) {
          await finishTest();
        } else {
          setIndex(result.nextQuestionIndex);
        }
      } catch (error) {
        const failure = normalizeApiError(error);
        if (failure.kind === 'conflict') {
          setNotice('Your place in the test changed. Reloading it…');
          resync();
        } else {
          setNotice(
            `Your answer could not be saved, so you are still on this question. ${failure.userMessage}`,
          );
        }
      } finally {
        busyRef.current = false;
        setBusy(false);
      }
    },
    [finishTest, resync, saveAnswer, total],
  );

  // Out of overall time: the server finalizes the attempt; unanswered questions count as missed.
  const overall = useCountdown(clock.seconds, clock.version, () => void finishTest());
  // The question the server says is running continues from the server's time left (a reload
  // must not grant a fresh clock); every later question starts with its full time (M17).
  const questionSeconds =
    index === attempt.currentQuestionIndex && attempt.questionRemainingSeconds !== null
      ? Math.min(attempt.questionRemainingSeconds, attempt.timePerQuestionSeconds)
      : attempt.timePerQuestionSeconds;
  // Out of time for this question: skip it. A failed skip leaves the Skip button to retry.
  const perQuestion = useCountdown(questionSeconds, index, () => {
    if (limited && question) void send({ questionId: question.questionId, action: 'SKIP' });
  });

  // After an answer or skip the next question replaces the form, and the button that had focus
  // disappears with it: focus would fall to <body> and keyboard and screen-reader users would
  // lose their place. Move it to the "Question N of M" heading instead (M18). Not on first load.
  const progressHeading = useRef<HTMLHeadingElement>(null);
  const shownIndex = useRef(index);
  useEffect(() => {
    if (shownIndex.current === index) return;
    shownIndex.current = index;
    progressHeading.current?.focus();
  }, [index]);

  if (!question) {
    return (
      <Alert status="error" title="This test has no question to show">
        Reload the page. If this continues, start a new practice test.
      </Alert>
    );
  }

  const questionLow = limited && perQuestion <= LOW_SECONDS;

  return (
    <div className={styles.runner}>
      <div className={styles.runnerBar}>
        <div>
          {/* Focus target after each answer or skip (see the effect above). */}
          <h2
            ref={progressHeading}
            tabIndex={-1}
            className={`${styles.note} ${styles.questionHeading}`}
            id="runner-progress-label"
          >
            Question {index + 1} of {total}
          </h2>
          <progress
            className={styles.meter}
            max={total}
            value={index}
            aria-labelledby="runner-progress-label"
          />
        </div>
        <div className={styles.timers}>
          {limited && (
            <div className={styles.timer} role="timer" aria-label="Time left for this question">
              <Timer aria-hidden="true" />
              <span>Question</span>
              <span className={`${styles.timerValue} ${questionLow ? styles.timerLow : ''}`}>
                {formatClock(perQuestion)}
              </span>
              {questionLow && <span>Time almost up</span>}
            </div>
          )}
          <div className={styles.timer} role="timer" aria-label="Total time left">
            <Hourglass aria-hidden="true" />
            <span>Total</span>
            <span className={styles.timerValue}>{formatClock(overall)}</span>
          </div>
        </div>
      </div>

      {notice && (
        <Alert status="error" title="Something went wrong">
          {notice}
        </Alert>
      )}

      <Card as="section" aria-label={`Question ${String(index + 1)}`}>
        <QuestionForm
          key={question.questionId}
          question={question}
          disabled={busy || finishing}
          isLast={index === total - 1}
          onSubmit={(input) => void send(input)}
        />
      </Card>

      {needsSubmit && (
        <div className={styles.actions}>
          <Button loading={finishing} onClick={() => void finishTest()}>
            Submit test now
          </Button>
        </div>
      )}
      <p className={styles.srOnly} role="status" aria-live="polite">
        {finishing ? 'Submitting your test.' : ''}
      </p>
    </div>
  );
}

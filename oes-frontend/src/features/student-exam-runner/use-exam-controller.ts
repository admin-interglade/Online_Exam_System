import { useCallback, useEffect, useReducer, useRef, useState } from 'react';

import { useExamRunnerActions } from '@/hooks/use-exam-runner';
import { currentCorrelationId, logger } from '@/services/logger';
import { monitoring } from '@/services/observability';
import { examMonitoringService } from '@/services/student-exam-runner/exam-monitoring-service';
import { examRunnerService } from '@/services/student-exam-runner/exam-runner-service';
import { type SnapshotResult, type SnapshotUpload } from '@/types/exam-monitoring';
import {
  type AttemptData,
  type DeviceInfo,
  type NavigateResult,
  type PaletteStatus,
  type PausedState,
  type ProctorBatchResult,
  type ProctorEventInput,
  type RuleActionNotice,
  type RunnerAnswer,
  type RunnerAttemptStatus,
  type RunnerQuestion,
  type SubmissionSummary,
  type SubmissionType,
  type SubmitResult,
} from '@/types/exam-runner';

import { AnswerQueue, type PendingAnswer } from './answer-queue';
import { connectionType, NetworkEventLog } from './network-events';
import { RECOVERY_RETENTION_MS, recoveryStore } from './recovery-store';
import { isNetworkFailure, type RunnerError } from './runner-model';
import {
  backoffDelayMs,
  clockOffsetMs,
  mapRunnerError,
  numericAnswer,
  parseDeadline,
  reachedThreshold,
  remainingSeconds,
  replaceQuestion,
  restrictedSectionMessage,
  submissionTypeOfStatus,
  thresholdMessage,
} from './runner-model';

export interface FinishedAttempt {
  status: Exclude<RunnerAttemptStatus, 'IN_PROGRESS'>;
  /** How it ended; derived from the status until the server's own value is known. */
  submissionType: SubmissionType;
  submittedAt: string | null;
  autoSubmitted: boolean;
  submissionId: string | null;
  receiptNumber: string | null;
  /** The server's counts (known from the submit response or the loaded attempt). */
  counts: { answered: number; unanswered: number; marked: number } | null;
}

/** An attempt that is over, as far as one status tells (details come from the receipt). */
export function finishedFromStatus(
  status: Exclude<RunnerAttemptStatus, 'IN_PROGRESS'>,
  submittedAt: string | null = null,
): FinishedAttempt {
  return {
    status,
    submissionType: submissionTypeOfStatus(status),
    submittedAt,
    autoSubmitted: status !== 'SUBMITTED',
    submissionId: null,
    receiptNumber: null,
    counts: null,
  };
}

/** A finished attempt as `GET /questions` reports it (it may carry the recorded submission). */
function finishedFromAttempt(data: AttemptData): FinishedAttempt | null {
  if (data.status === 'IN_PROGRESS') return null;
  const base = finishedFromStatus(data.status);
  const submission = data.submission;
  if (!submission) return base;
  return {
    ...base,
    submissionType: submission.submissionType,
    submittedAt: submission.submittedAt,
    submissionId: submission.submissionId,
    receiptNumber: submission.receiptNumber,
    counts: {
      answered: submission.answered,
      unanswered: submission.unanswered,
      marked: submission.markedForReview,
    },
  };
}

interface State {
  data: AttemptData;
  activeId: string;
  finished: FinishedAttempt | null;
}

type Action =
  | { type: 'reset'; data: AttemptData; activeId: string }
  | { type: 'active'; questionId: string }
  | { type: 'status'; questionId: string; status: PaletteStatus; currentSectionId?: string | null }
  | {
      type: 'saved';
      questionId: string;
      answer: RunnerAnswer | null;
      status: PaletteStatus | null;
      markedForReview: boolean | null;
    }
  | { type: 'review'; questionId: string; markedForReview: boolean; status: PaletteStatus }
  | { type: 'finish'; finished: FinishedAttempt };

function reduce(state: State, action: Action): State {
  switch (action.type) {
    case 'reset':
      return {
        data: action.data,
        activeId: action.activeId,
        finished: finishedFromAttempt(action.data),
      };
    case 'active':
      return { ...state, activeId: action.questionId };
    case 'status': {
      const data = replaceQuestion(state.data, action.questionId, { status: action.status });
      return {
        ...state,
        data:
          action.currentSectionId === undefined
            ? data
            : { ...data, currentSectionId: action.currentSectionId },
      };
    }
    case 'saved':
      return {
        ...state,
        data: replaceQuestion(state.data, action.questionId, {
          answer: action.answer,
          ...(action.status === null ? {} : { status: action.status }),
          ...(action.markedForReview === null ? {} : { markedForReview: action.markedForReview }),
        }),
      };
    case 'review':
      return {
        ...state,
        data: replaceQuestion(state.data, action.questionId, {
          markedForReview: action.markedForReview,
          status: action.status,
        }),
      };
    case 'finish':
      return { ...state, finished: action.finished };
  }
}

/** Opens at the first question the student has not dealt with in the section the server names. */
export function initialQuestionId(data: AttemptData): string {
  const open = data.questions.filter((question) => question.accessible);
  const inSection = open.filter((question) => question.sectionId === data.currentSectionId);
  const pool = inSection.length > 0 ? inSection : open;
  const fresh = pool.find(
    (question) => question.status === 'NOT_VISITED' || question.status === 'NOT_ANSWERED',
  );
  return (fresh ?? pool[0] ?? data.questions[0])?.questionId ?? '';
}

const SYNC_INTERVAL_MS = 20_000;
const PAUSED_SYNC_INTERVAL_MS = 10_000;
const NUMERIC_DEBOUNCE_MS = 600;
const AUTO_SUBMIT_RETRY_MS = 3_000;
/** How a lost connection is retried during a submit (same idempotency key). Tests shorten it. */
export const submitRetry = {
  retries: 4,
  delayMs: (failures: number): number => backoffDelayMs(failures),
};

/** What the submit flow learned before showing the confirmation. */
export type PreparedSubmit =
  | { kind: 'READY'; summary: SubmissionSummary }
  /** Some answers never reached the server (offline or a failed save): do not submit. */
  | { kind: 'UNSYNCED'; pending: number }
  /** The attempt is already over on the server. */
  | { kind: 'FINISHED' };

export interface ExamController {
  data: AttemptData;
  active: RunnerQuestion | undefined;
  activeIndex: number;
  finished: FinishedAttempt | null;
  /** Whole seconds left on the server's clock. */
  remaining: number;
  timeUp: boolean;
  /** Banner text when a warning threshold was reached and not dismissed. */
  timeWarning: string | null;
  dismissTimeWarning: () => void;
  /** The browser is online and the server answers. */
  online: boolean;
  /** Another window took the exam over: this one is paused until the student takes it back. */
  replaced: boolean;
  takeOver: () => Promise<void>;
  /** The server refused to let this window continue (resume limit, policy, other window). */
  blocked: RunnerError | null;
  /** Answers saved on this device and not yet confirmed by the server. */
  pendingCount: number;
  /** False when the browser cannot keep answers across a reload (memory only). */
  offlineSavingAvailable: boolean;
  /** Message about a refused or failed action; cleared by the next action. */
  notice: string | null;
  dismissNotice: () => void;
  /** The last thing a proctoring rule did (a warning, a final warning, a flag). */
  ruleNotice: RuleActionNotice | null;
  dismissRuleNotice: () => void;
  /** Set while a proctoring rule holds the exam paused: the clock is frozen, answers wait. */
  paused: PausedState | null;
  pending: ReadonlyMap<string, PendingAnswer>;
  /** The answer to show for a question: the unsaved one while it is not saved yet. */
  answerOf: (question: RunnerQuestion) => RunnerAnswer | null;
  pendingMove: RunnerQuestion | null;
  cancelMove: () => void;
  confirmMove: () => Promise<void>;
  reviewBusy: boolean;
  goTo: (questionId: string) => Promise<void>;
  next: () => void;
  previous: () => void;
  choose: (optionId: string) => void;
  typeNumeric: (text: string) => void;
  clearAnswer: () => void;
  toggleReview: () => Promise<void>;
  retrySave: (questionId: string) => void;
  /** Sends every unsaved answer; true when all are saved. */
  saveAll: () => Promise<boolean>;
  /** Syncs the answers and asks the server for the counts (nothing is submitted yet). */
  prepareSubmit: () => Promise<PreparedSubmit>;
  /** The submit is being sent again after a lost connection. */
  submitRetrying: boolean;
  submit: () => Promise<SubmitResult>;
  /** The page asked to leave while something is unsaved or the exam runs. */
  protectsLeaving: boolean;
  /** Sends a batch of proctoring events; a forced submission it caused ends the exam on screen. */
  recordProctorEvents: (
    events: ProctorEventInput[],
    device: DeviceInfo,
  ) => Promise<ProctorBatchResult>;
  /** Uploads a webcam snapshot; a forced submission it caused ends the exam on screen. */
  recordSnapshot: (snapshot: SnapshotUpload) => Promise<SnapshotResult>;
}

interface ControllerInput {
  initial: AttemptData;
  /** Reads the attempt again from the server (after a section change). */
  reload: () => Promise<AttemptData>;
}

/**
 * Everything the exam screen does, in one place: the server clock, autosave, navigation and
 * submission. State only changes from what the server confirmed.
 */
export function useExamController({ initial, reload }: ControllerInput): ExamController {
  const attemptId = initial.attemptId;
  const actions = useExamRunnerActions(attemptId);
  const actionsRef = useRef(actions);
  const onSavedRef = useRef<
    (
      q: string,
      a: RunnerAnswer | null,
      status: PaletteStatus | null,
      marked: boolean | null,
    ) => void
  >(() => undefined);
  const onStaleRef = useRef<(q: string) => void>(() => undefined);
  const onFatalRef = useRef<(error: RunnerError) => void>(() => undefined);
  const onReachableRef = useRef<(reachable: boolean) => void>(() => undefined);
  const connectedRef = useRef(navigator.onLine);
  const [pending, setPending] = useState<ReadonlyMap<string, PendingAnswer>>(() => new Map());
  // The bridge refs are read only when a save runs, never while rendering.
  /* eslint-disable react-hooks/refs */
  const [queue] = useState(() => {
    const created = new AnswerQueue({
      attemptId: initial.attemptId,
      store: recoveryStore(),
      sendOne: (questionId, answer, clientVersion) =>
        examRunnerService.saveAnswer(initial.attemptId, questionId, answer, clientVersion),
      sendBatch: (items) => examRunnerService.syncAnswers(initial.attemptId, items),
      onSaved: (questionId, answer, status, marked) => {
        onSavedRef.current(questionId, answer, status, marked);
      },
      onStale: (questionId) => {
        onStaleRef.current(questionId);
      },
      onFatal: (error) => {
        onFatalRef.current(error);
      },
      onChange: setPending,
      onReachable: (reachable) => {
        onReachableRef.current(reachable);
      },
      isOnline: () => connectedRef.current,
    });
    created.seedVersions(initial.questions);
    return created;
  });
  const [networkLog] = useState(() => new NetworkEventLog());
  /* eslint-enable react-hooks/refs */
  const [replaced, setReplaced] = useState(false);
  const replacedRef = useRef(false);
  const [blocked, setBlocked] = useState<RunnerError | null>(null);
  const [offlineSavingAvailable, setOfflineSavingAvailable] = useState(true);
  const [state, dispatch] = useReducer(reduce, undefined, () => ({
    data: initial,
    activeId: initialQuestionId(initial),
    finished: finishedFromAttempt(initial),
  }));
  const stateRef = useRef(state);
  const [notice, setNotice] = useState<string | null>(null);
  const [pendingMove, setPendingMove] = useState<RunnerQuestion | null>(null);
  const [reviewBusy, setReviewBusy] = useState(false);
  const [online, setOnline] = useState(() => navigator.onLine);
  const browserOnlineRef = useRef(navigator.onLine);
  const reachableRef = useRef(true);
  const [warningDismissed, setWarningDismissed] = useState<number | null>(null);
  const [ruleNotice, setRuleNotice] = useState<RuleActionNotice | null>(null);
  const [paused, setPaused] = useState<PausedState | null>(initial.paused);
  const pausedRef = useRef(paused);
  useEffect(() => {
    pausedRef.current = paused;
  }, [paused]);

  // The player has its first paper on screen: its init time for the browser telemetry.
  useEffect(() => {
    monitoring.examPlayerReady();
  }, []);

  useEffect(() => {
    actionsRef.current = actions;
    stateRef.current = state;
  });

  // --- the server's clock --------------------------------------------------------------
  const [initialClock] = useState(() => ({
    offsetMs: clockOffsetMs(initial.serverTime, Date.now(), Date.now()),
    deadlineMs: parseDeadline(initial.expiresAt),
  }));
  const clock = useRef(initialClock);
  const [remaining, setRemaining] = useState(() =>
    remainingSeconds(initialClock.deadlineMs, Date.now(), initialClock.offsetMs),
  );
  const postProctorEventRef = useRef<(event: ProctorEventInput) => Promise<unknown>>(() =>
    Promise.resolve(),
  );
  const finishedRef = useRef(state.finished);
  useEffect(() => {
    finishedRef.current = state.finished;
  }, [state.finished]);

  const finish = useCallback(
    (finished: FinishedAttempt) => {
      queue.dispose();
      networkLog.clear();
      // The exam is over and the server confirmed it: the local copy has done its job.
      void recoveryStore()
        .clearAttempt(attemptId)
        .catch(() => undefined);
      // The window's exam session id is kept on purpose: the status and the receipt that follow
      // are asked for by the same window.
      dispatch({ type: 'finish', finished });
    },
    [queue, networkLog, attemptId],
  );

  /** Another window has the exam: stop sending from here (the unsent answers are kept, not sent). */
  const markReplaced = useCallback(() => {
    if (replacedRef.current) return;
    replacedRef.current = true;
    setReplaced(true);
    void queue.discardUnsent();
  }, [queue]);

  /** Something said the attempt is over: show that, then learn the details when possible. */
  const finishFromError = useCallback(
    (expired: boolean) => {
      if (finishedRef.current) return;
      finish(finishedFromStatus(expired ? 'AUTO_SUBMITTED' : 'SUBMITTED'));
      void examRunnerService
        .fetchStatus(attemptId)
        .then((status) => {
          if (status.status === 'IN_PROGRESS') return;
          dispatch({
            type: 'finish',
            finished: finishedFromStatus(status.status, status.submittedAt),
          });
        })
        .catch(() => undefined);
    },
    [attemptId, finish],
  );

  /** A proctor event can come back saying the server ended the attempt (a forced submission). */
  const postProctorEvent = useCallback(
    async (event: ProctorEventInput) => {
      const result = await actionsRef.current.proctorEvent.mutateAsync(event);
      if (result.attemptStatus !== null && result.attemptStatus !== 'IN_PROGRESS') {
        // The server ended the attempt (a forced submission): show how, without asking again.
        if (!finishedRef.current) finish(finishedFromStatus(result.attemptStatus));
      }
      return result;
    },
    [finish],
  );

  const recordProctorEvents = useCallback(
    async (events: ProctorEventInput[], device: DeviceInfo) => {
      const result = await examRunnerService.recordProctorEvents(attemptId, events, device);
      if (result.attemptStatus !== 'IN_PROGRESS' && !finishedRef.current) {
        finish(finishedFromStatus(result.attemptStatus));
      }
      // The submission screen explains an automatic submission; anything else is shown here.
      const shown = result.actions.filter((item) => item.action !== 'AUTO_SUBMIT').at(-1);
      if (shown) setRuleNotice(shown);
      if (result.paused && pausedRef.current === null) {
        const pause = result.actions.find((item) => item.action === 'PAUSE');
        setPaused({ since: new Date().toISOString(), reason: pause?.message ?? null });
      }
      return result;
    },
    [attemptId, finish],
  );

  const recordSnapshot = useCallback(
    async (snapshot: SnapshotUpload) => {
      const result = await examMonitoringService.uploadSnapshot(attemptId, snapshot);
      if (result.attemptStatus !== null && !finishedRef.current) {
        finish(finishedFromStatus(result.attemptStatus));
      }
      return result;
    },
    [attemptId, finish],
  );

  /** Updates what the screen knows about the connection; reports an outage once. */
  const recompute = useCallback(
    (reload?: () => void) => {
      const next = browserOnlineRef.current && reachableRef.current;
      if (next === connectedRef.current) return;
      connectedRef.current = next;
      setOnline(next);
      if (finishedRef.current) return;
      if (!next) {
        logger.warn('Network disconnected during the exam', {
          operation: 'network.disconnected',
          attemptId,
          correlationId: currentCorrelationId(`attempt:${attemptId}`),
          details: { pendingAnswers: queue.size },
        });
        networkLog.disconnected(new Date(), connectionType());
        queue.setOnline(false);
        return;
      }
      logger.info('Network reconnected during the exam', {
        operation: 'network.reconnected',
        attemptId,
        correlationId: currentCorrelationId(`attempt:${attemptId}`),
        details: { pendingAnswers: queue.size },
      });
      networkLog.reconnected(new Date(), queue.size, connectionType());
      queue.setOnline(true);
      reload?.();
    },
    [attemptId, networkLog, queue],
  );

  const sync = useCallback(async () => {
    if (finishedRef.current || replacedRef.current) return;
    const sentAt = Date.now();
    try {
      const status = await examRunnerService.fetchStatus(attemptId);
      reachableRef.current = true;
      recompute();
      clock.current = {
        offsetMs: clockOffsetMs(status.serverTime, sentAt, Date.now()),
        deadlineMs: parseDeadline(status.expiresAt),
      };
      setRemaining(remainingSeconds(clock.current.deadlineMs, Date.now(), clock.current.offsetMs));
      // The server decides when a pause ends (a reviewer lets the exam continue).
      setPaused(status.status === 'IN_PROGRESS' ? status.paused : null);
      if (status.status !== 'IN_PROGRESS') {
        finish(finishedFromStatus(status.status, status.submittedAt));
      }
      void networkLog.flush((event) => postProctorEventRef.current(event));
    } catch (error) {
      const mapped = mapRunnerError(error);
      if (mapped.kind === 'finished') finishFromError(mapped.code === 'EXAM_TIME_EXPIRED');
      else if (mapped.kind === 'sessionReplaced') markReplaced();
      else if (isNetworkFailure(error)) {
        reachableRef.current = false;
        recompute();
      }
    }
  }, [attemptId, finish, finishFromError, markReplaced, networkLog, recompute]);

  /** Back online and the queue is sent: read the attempt again so the palette is the server's. */
  const settleRef = useRef<() => Promise<void>>(() => Promise.resolve());

  useEffect(() => {
    void sync();
    const timer = setInterval(() => void sync(), SYNC_INTERVAL_MS);
    const onVisible = () => {
      if (document.visibilityState === 'visible') void sync();
    };
    const onOnline = () => {
      browserOnlineRef.current = true;
      // The browser says online: ask the server before trusting it.
      reachableRef.current = true;
      recompute(() => {
        void settleRef.current();
      });
      void sync();
    };
    const onOffline = () => {
      browserOnlineRef.current = false;
      recompute();
    };
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, [sync, recompute]);

  // --- autosave ------------------------------------------------------------------------
  useEffect(() => {
    postProctorEventRef.current = postProctorEvent;
    onSavedRef.current = (questionId, answer, status, markedForReview) => {
      dispatch({ type: 'saved', questionId, answer, status, markedForReview });
    };
    onStaleRef.current = () => {
      setNotice('A newer answer was already saved on the server. It has been loaded again.');
      void settleRef.current();
    };
    onFatalRef.current = (error) => {
      if (error.kind === 'finished') finishFromError(error.code === 'EXAM_TIME_EXPIRED');
      else if (error.kind === 'sessionReplaced') markReplaced();
      else setNotice(error.message);
    };
    onReachableRef.current = (reachable) => {
      reachableRef.current = reachable;
      recompute(() => {
        void settleRef.current();
      });
    };
  });
  useEffect(() => {
    // StrictMode mounts, cleans up and mounts again: the queue must work after that.
    queue.reopen();
    return () => {
      queue.dispose();
    };
  }, [queue]);

  // What an earlier page load or a crash left on this device: bring it back and send it.
  useEffect(() => {
    if (initial.status !== 'IN_PROGRESS') return;
    const lifetime = { cancelled: false };
    const store = recoveryStore();
    void (async () => {
      try {
        const [records, persistent] = await Promise.all([
          store.list(attemptId),
          store.isPersistent(),
        ]);
        if (lifetime.cancelled) return;
        setOfflineSavingAvailable(persistent);
        const serverVersions = new Map(
          initial.questions.map((item) => [item.questionId, item.clientVersion] as const),
        );
        if (queue.hydrate(records, serverVersions) > 0) queue.retryAll();
        await store.purgeOlderThan(RECOVERY_RETENTION_MS);
      } catch {
        if (!lifetime.cancelled) setOfflineSavingAvailable(false);
      }
    })();
    return () => {
      lifetime.cancelled = true;
    };
  }, [attemptId, initial.questions, initial.status, queue]);

  // --- submit --------------------------------------------------------------------------
  const applySubmit = useCallback(
    (result: SubmitResult) => {
      finish({
        status: result.status,
        submissionType: result.submissionType,
        submittedAt: result.submittedAt,
        autoSubmitted: result.autoSubmitted,
        submissionId: result.submissionId,
        receiptNumber: result.receiptNumber,
        counts: {
          answered: result.answeredCount,
          unanswered: result.unansweredCount,
          marked: result.markedForReviewCount,
        },
      });
    },
    [finish],
  );

  /**
   * Step 1 of a manual submit: make sure the server has every answer, then ask it for the counts.
   * Nothing is submitted here. Offline finalization is not supported: with answers that never
   * reached the server (or no connection) the student is told and nothing is sent.
   */
  const prepareSubmit = useCallback(async (): Promise<PreparedSubmit> => {
    // Always try: a flush is also how the queue finds out the connection is back.
    const saved = await queue.flush();
    if (!saved) return { kind: 'UNSYNCED', pending: queue.size };
    try {
      const summary = await examRunnerService.fetchSubmissionSummary(attemptId);
      if (!summary.canSubmit) {
        // Already over on the server (time, a proctor, another window): show how it ended.
        if (summary.status !== 'IN_PROGRESS') finish(finishedFromStatus(summary.status));
        else finishFromError(true);
        return { kind: 'FINISHED' };
      }
      return { kind: 'READY', summary };
    } catch (error) {
      const mapped = mapRunnerError(error);
      if (mapped.kind === 'finished') {
        finishFromError(mapped.code === 'EXAM_TIME_EXPIRED');
        return { kind: 'FINISHED' };
      }
      if (mapped.kind === 'sessionReplaced') {
        markReplaced();
        return { kind: 'FINISHED' };
      }
      return { kind: 'UNSYNCED', pending: queue.size };
    }
  }, [attemptId, finish, finishFromError, markReplaced, queue]);

  const [submitRetrying, setSubmitRetrying] = useState(false);

  /**
   * Step 2: send the submit. A lost connection is retried a few times with the SAME idempotency
   * key (kept by the service), so a retry can only ever return the one submission. After the
   * retries the error is thrown and the dialog offers "try again" with that same key.
   */
  const submit = useCallback(async (): Promise<SubmitResult> => {
    try {
      for (let failures = 0; ; failures += 1) {
        try {
          const result = await actionsRef.current.submit.mutateAsync('MANUAL');
          applySubmit(result);
          return result;
        } catch (error) {
          const mapped = mapRunnerError(error);
          if (mapped.kind === 'finished') {
            finishFromError(mapped.code === 'EXAM_TIME_EXPIRED');
            throw error;
          }
          if (mapped.kind === 'sessionReplaced') {
            markReplaced();
            throw error;
          }
          if (mapped.kind !== 'transient' || failures >= submitRetry.retries) throw error;
          setSubmitRetrying(true);
          await new Promise((resolve) => setTimeout(resolve, submitRetry.delayMs(failures + 1)));
        }
      }
    } finally {
      setSubmitRetrying(false);
    }
  }, [applySubmit, finishFromError, markReplaced]);

  const autoSubmitting = useRef(false);
  const timeUp = remaining === 0;
  const running = state.finished === null;

  // While paused the server's clock is frozen: ask it often whether the exam may continue.
  useEffect(() => {
    if (paused === null) return;
    const timer = setInterval(() => void sync(), PAUSED_SYNC_INTERVAL_MS);
    return () => {
      clearInterval(timer);
    };
  }, [paused, sync]);

  useEffect(() => {
    const timer = setInterval(() => {
      // Paused: the time left stays where the server froze it.
      if (pausedRef.current !== null) return;
      setRemaining(remainingSeconds(clock.current.deadlineMs, Date.now(), clock.current.offsetMs));
    }, 1000);
    return () => {
      clearInterval(timer);
    };
  }, []);

  useEffect(() => {
    if (!timeUp || !running || autoSubmitting.current) return;
    autoSubmitting.current = true;
    let cancelled = false;
    const attempt = async () => {
      while (!cancelled && !finishedRef.current) {
        try {
          applySubmit(await actionsRef.current.submit.mutateAsync('AUTO'));
          return;
        } catch (error) {
          const mapped = mapRunnerError(error);
          if (mapped.kind === 'finished') {
            finishFromError(true);
            return;
          }
          if (mapped.kind === 'sessionReplaced') {
            markReplaced();
            return;
          }
          await new Promise((resolve) => setTimeout(resolve, AUTO_SUBMIT_RETRY_MS));
        }
      }
    };
    void attempt();
    return () => {
      cancelled = true;
      autoSubmitting.current = false;
    };
  }, [timeUp, running, applySubmit, finishFromError, markReplaced]);

  // --- warnings ------------------------------------------------------------------------
  const threshold = reachedThreshold(remaining, state.data.warningThresholdsSeconds);
  const timeWarning =
    running && threshold !== null && threshold !== warningDismissed && remaining > 0
      ? thresholdMessage(threshold)
      : null;

  // --- navigation ----------------------------------------------------------------------
  const questions = state.data.questions;
  const activeIndex = questions.findIndex((question) => question.questionId === state.activeId);
  const active = activeIndex >= 0 ? questions[activeIndex] : undefined;
  const applyVisit = useCallback((result: NavigateResult) => {
    dispatch({
      type: 'status',
      questionId: result.questionId,
      status: result.status,
      currentSectionId: result.currentSectionId,
    });
  }, []);

  const handleActionError = useCallback(
    (error: unknown, fallback: string) => {
      const mapped = mapRunnerError(error);
      if (mapped.kind === 'finished') finishFromError(mapped.code === 'EXAM_TIME_EXPIRED');
      else if (mapped.kind === 'sessionReplaced') markReplaced();
      else if (mapped.kind === 'transient') setNotice(fallback);
      else setNotice(mapped.message);
    },
    [finishFromError, markReplaced],
  );

  const visit = useCallback(
    async (questionId: string) => {
      try {
        applyVisit(await actionsRef.current.navigate.mutateAsync(questionId));
      } catch (error) {
        // Not being able to record a visit must not stop the student from reading.
        const mapped = mapRunnerError(error);
        if (mapped.kind === 'finished') finishFromError(mapped.code === 'EXAM_TIME_EXPIRED');
        else if (mapped.kind === 'sessionReplaced') markReplaced();
        else if (mapped.kind === 'denied') setNotice(mapped.message);
      }
    },
    [applyVisit, finishFromError, markReplaced],
  );

  const reloadAt = useCallback(
    async (questionId: string | null) => {
      const data = await reload();
      const target = questionId && data.questions.some((q) => q.questionId === questionId);
      dispatch({
        type: 'reset',
        data,
        activeId: target ? questionId : initialQuestionId(data),
      });
    },
    [reload],
  );

  // After the connection is back (or a stale answer was found): the server's attempt wins.
  useEffect(() => {
    settleRef.current = async () => {
      if (finishedRef.current || replacedRef.current) return;
      const sent = await queue.flush();
      if (!sent) return;
      try {
        await reloadAt(stateRef.current.activeId);
        queue.seedVersions(stateRef.current.data.questions);
        await networkLog.flush((event) => postProctorEventRef.current(event));
      } catch (error) {
        handleActionError(error, 'We could not refresh your exam. Your answers are kept.');
      }
    };
  });

  /** "Use this window": takes the session back with a resume (the server counts it). */
  const takeOver = useCallback(async () => {
    try {
      await examRunnerService.resume(attemptId);
      replacedRef.current = false;
      setReplaced(false);
      setNotice(null);
      queue.reopen();
      await reloadAt(stateRef.current.activeId);
      queue.seedVersions(stateRef.current.data.questions);
      void sync();
    } catch (error) {
      const mapped = mapRunnerError(error);
      if (mapped.kind === 'finished') finishFromError(mapped.code === 'EXAM_TIME_EXPIRED');
      else if (mapped.kind === 'resumeBlocked') setBlocked(mapped);
      else if (mapped.kind === 'sessionReplaced') setNotice(mapped.message);
      else setNotice('We could not take the exam over. Check your connection and try again.');
    }
  }, [attemptId, finishFromError, queue, reloadAt, sync]);

  const goTo = useCallback(
    async (questionId: string) => {
      const current = stateRef.current;
      if (current.finished || questionId === current.activeId) return;
      const target = current.data.questions.find((q) => q.questionId === questionId);
      if (!target) return;
      setNotice(null);
      if (!target.accessible) {
        const targetOrder =
          current.data.sections.find((s) => s.sectionId === target.sectionId)?.order ?? 0;
        const currentOrder =
          current.data.sections.find((s) => s.sectionId === current.data.currentSectionId)?.order ??
          1;
        if (targetOrder === currentOrder + 1) setPendingMove(target);
        else setNotice(restrictedSectionMessage(targetOrder, currentOrder));
        return;
      }
      dispatch({ type: 'active', questionId });
      if (target.status === 'NOT_VISITED') await visit(questionId);
    },
    [visit],
  );

  // The question the screen opens on counts as visited.
  const firstQuestionId = useRef(state.activeId);
  useEffect(() => {
    const first = stateRef.current.data.questions.find(
      (q) => q.questionId === firstQuestionId.current,
    );
    if (first?.accessible && first.status === 'NOT_VISITED' && !stateRef.current.finished) {
      void visit(first.questionId);
    }
  }, [visit]);

  const confirmMove = useCallback(async () => {
    const target = pendingMove;
    if (!target) return;
    const saved = await queue.flush();
    if (!saved) {
      setPendingMove(null);
      setNotice('Some answers are not saved yet. Save them before you move to the next section.');
      return;
    }
    try {
      const result = await actionsRef.current.navigate.mutateAsync(target.questionId);
      setPendingMove(null);
      if (result.sectionChanged) await reloadAt(target.questionId);
      else {
        applyVisit(result);
        dispatch({ type: 'active', questionId: target.questionId });
      }
    } catch (error) {
      setPendingMove(null);
      handleActionError(error, 'We could not open the next section. Please try again.');
    }
  }, [queue, applyVisit, handleActionError, pendingMove, reloadAt]);

  const next = useCallback(() => {
    const target = questions[activeIndex + 1];
    if (target) void goTo(target.questionId);
  }, [activeIndex, goTo, questions]);

  const previous = useCallback(() => {
    const target = questions[activeIndex - 1];
    if (target) void goTo(target.questionId);
  }, [activeIndex, goTo, questions]);

  // --- answering -----------------------------------------------------------------------
  const choose = useCallback(
    (optionId: string) => {
      const question = stateRef.current.data.questions.find(
        (q) => q.questionId === stateRef.current.activeId,
      );
      if (!question || stateRef.current.finished) return;
      queue.save(question.questionId, { optionId });
    },
    [queue],
  );

  const typeNumeric = useCallback(
    (text: string) => {
      const question = stateRef.current.data.questions.find(
        (q) => q.questionId === stateRef.current.activeId,
      );
      if (!question || stateRef.current.finished) return;
      queue.save(question.questionId, numericAnswer(text), NUMERIC_DEBOUNCE_MS);
    },
    [queue],
  );

  const clearAnswer = useCallback(() => {
    const question = stateRef.current.data.questions.find(
      (q) => q.questionId === stateRef.current.activeId,
    );
    if (!question || stateRef.current.finished) return;
    queue.save(question.questionId, null);
  }, [queue]);

  const toggleReview = useCallback(async () => {
    const current = stateRef.current;
    const question = current.data.questions.find((q) => q.questionId === current.activeId);
    if (!question || current.finished) return;
    setReviewBusy(true);
    setNotice(null);
    try {
      const result = await actionsRef.current.setReview.mutateAsync({
        questionId: question.questionId,
        markedForReview: !question.markedForReview,
      });
      dispatch({
        type: 'review',
        questionId: result.questionId,
        markedForReview: result.markedForReview,
        status: result.status,
      });
    } catch (error) {
      handleActionError(error, 'We could not update the review mark. Please try again.');
    } finally {
      setReviewBusy(false);
    }
  }, [handleActionError]);

  const answerOf = (question: RunnerQuestion) => {
    const entry = pending.get(question.questionId);
    return entry ? entry.answer : question.answer;
  };

  // Leaving only costs something while an answer is not on the server yet.
  const protectsLeaving = pending.size > 0;

  useEffect(() => {
    if (!protectsLeaving) return;
    const onUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      // eslint-disable-next-line @typescript-eslint/no-deprecated -- Chrome and Safari still need it
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', onUnload);
    return () => {
      window.removeEventListener('beforeunload', onUnload);
    };
  }, [protectsLeaving]);

  return {
    data: state.data,
    active,
    activeIndex,
    finished: state.finished,
    remaining,
    timeUp,
    timeWarning,
    dismissTimeWarning: () => {
      setWarningDismissed(threshold);
    },
    online,
    replaced,
    takeOver,
    blocked,
    pendingCount: pending.size,
    offlineSavingAvailable,
    notice,
    dismissNotice: () => {
      setNotice(null);
    },
    ruleNotice,
    dismissRuleNotice: () => {
      setRuleNotice(null);
    },
    paused,
    pending,
    answerOf,
    pendingMove,
    cancelMove: () => {
      setPendingMove(null);
    },
    confirmMove,
    reviewBusy,
    goTo,
    next,
    previous,
    choose,
    typeNumeric,
    clearAnswer,
    toggleReview,
    retrySave: (questionId: string) => queue.retry(questionId),
    saveAll: () => queue.flush(),
    prepareSubmit,
    submitRetrying,
    submit,
    protectsLeaving,
    recordProctorEvents,
    recordSnapshot,
  };
}

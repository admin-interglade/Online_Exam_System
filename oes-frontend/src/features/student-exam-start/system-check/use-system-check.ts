import { useCallback, useEffect, useRef, useState } from 'react';

import { logger } from '@/services/logger';
import {
  SYSTEM_CHECK_NAMES,
  type SystemCheckLog,
  type TechnicalRequirements,
} from '@/types/exam-eligibility';

import { CHECK_ORDER, type CheckSummary, summarize } from './aggregate';
import { systemCheckEnvironment } from './environment';
import { evaluateFullscreen, type FullscreenState } from './fullscreen';
import { buildLog, newCheckSessionId } from './log';
import { runCheck } from './run-checks';
import { type CheckOutcome, type CheckRow, type SystemCheckName } from './types';

type RowMap = Record<SystemCheckName, CheckRow>;

const CHECKING: CheckOutcome = { status: 'CHECKING', message: 'Checking…', action: null };

const initialRows = (): RowMap =>
  Object.fromEntries(
    SYSTEM_CHECK_NAMES.map((check): [SystemCheckName, CheckRow] => [check, { check, ...CHECKING }]),
  ) as RowMap;

export interface SystemCheckState {
  rows: readonly CheckRow[];
  summary: CheckSummary;
  running: boolean;
  /** A readable note when the result could not be saved. It never blocks the exam. */
  logNote: string | null;
  /** Fullscreen is being tested (waiting for the browser to confirm it). */
  fullscreenPending: boolean;
  /** Runs every check again with a new check session. */
  runAll: () => void;
  /** Runs one check again. */
  retry: (check: SystemCheckName) => void;
  /** Must be called from a click: asks the browser for fullscreen and waits for its confirmation. */
  enterFullscreen: () => void;
}

/**
 * The system check. The requirements come from the server; the browser only measures. Each run
 * has its own session id, and a run that is replaced while it is still going is ignored. After a
 * run completes the result is reported once (best effort): a failure to report never blocks the
 * student, and a check that is still running is never reported.
 */
export function useSystemCheck(
  requirements: TechnicalRequirements,
  report: (log: SystemCheckLog) => Promise<unknown>,
): SystemCheckState {
  const [rows, setRows] = useState<RowMap>(initialRows);
  const [logNote, setLogNote] = useState<string | null>(null);
  const [fullscreenPending, setFullscreenPending] = useState(false);
  const run = useRef(0);
  const latest = useRef({ requirements, report });
  const rowsRef = useRef<RowMap>(rows);
  const fullscreenState = useRef<FullscreenState | null>(null);

  useEffect(() => {
    latest.current = { requirements, report };
  });
  const update = useCallback((runId: number, check: SystemCheckName, outcome: CheckOutcome) => {
    if (run.current !== runId) return; // a newer run replaced this one
    // The ref is written synchronously so the report reads exactly what the table shows.
    rowsRef.current = { ...rowsRef.current, [check]: { check, ...outcome } };
    setRows(rowsRef.current);
  }, []);

  /** Reports the finished results of a run, once, with a fresh session id. */
  const finish = useCallback(async (runId: number) => {
    if (run.current !== runId) return;
    const log = buildLog(newCheckSessionId(), Object.values(rowsRef.current));
    if (log === null || Object.values(rowsRef.current).some((row) => row.status === 'CHECKING')) {
      return;
    }
    const failedChecks = Object.values(rowsRef.current)
      .filter((row) => row.status === 'FAILED')
      .map((row) => row.check);
    if (failedChecks.length > 0) {
      logger.warn('System compatibility check failed', {
        operation: 'exam.system_check',
        errorCode: 'SYSTEM_CHECK_FAILED',
        details: { failedChecks },
      });
    }
    try {
      await latest.current.report(log);
      if (run.current === runId) setLogNote(null);
    } catch (error) {
      logger.warn('System check result could not be saved', {
        operation: 'exam.system_check',
        errorCode: 'SYSTEM_CHECK_REPORT_FAILED',
        error,
      });
      if (run.current === runId) {
        setLogNote('We could not save the result of this check. This does not affect your exam.');
      }
    }
  }, []);

  const runChecks = useCallback(
    async (names: readonly SystemCheckName[]) => {
      run.current += 1;
      const runId = run.current;
      const environment = systemCheckEnvironment.create();
      const reset = { ...rowsRef.current };
      for (const check of names) reset[check] = { check, ...CHECKING };
      rowsRef.current = reset;
      setRows(reset);
      await Promise.all(
        names.map(async (check) => {
          let outcome: CheckOutcome;
          try {
            outcome = await runCheck(check, environment, latest.current.requirements, {
              fullscreen: fullscreenState.current,
            });
          } catch {
            outcome = {
              status: 'FAILED',
              message: 'This check could not be completed.',
              action: 'Run the check again.',
            };
          }
          update(runId, check, outcome);
        }),
      );
      await finish(runId);
    },
    [finish, update],
  );

  const runAll = useCallback(() => {
    fullscreenState.current = null;
    void runChecks(CHECK_ORDER);
  }, [runChecks]);

  const retry = useCallback(
    (check: SystemCheckName) => {
      void runChecks([check]);
    },
    [runChecks],
  );

  const enterFullscreen = useCallback(() => {
    const environment = systemCheckEnvironment.create();
    if (!environment.fullscreen.supported()) return;
    setFullscreenPending(true);
    const level = latest.current.requirements.fullscreen;
    const confirm = new Promise<boolean>((resolve) => {
      const stop = environment.fullscreen.onChange(() => {
        if (environment.fullscreen.isActive()) {
          stop();
          resolve(true);
        }
      });
      // The request must start right here, inside the click.
      try {
        environment.fullscreen.request().catch(() => {
          stop();
          resolve(false);
        });
      } catch {
        stop();
        resolve(false);
      }
    });
    void confirm.then(async (entered) => {
      fullscreenState.current = entered ? 'CONFIRMED' : 'BLOCKED';
      if (entered) {
        // Support is confirmed: leave fullscreen again, this page is not the exam.
        await environment.fullscreen.exit().catch(() => undefined);
      }
      run.current += 1;
      const runId = run.current;
      update(runId, 'FULLSCREEN', evaluateFullscreen(level, fullscreenState.current));
      setFullscreenPending(false);
      await finish(runId);
    });
  }, [finish, update]);

  useEffect(() => {
    runAll();
    return () => {
      // Whatever is still running when the page goes away is ignored.
      run.current += 1;
    };
  }, [runAll]);

  const ordered = CHECK_ORDER.map((check) => rows[check]);
  return {
    rows: ordered,
    summary: summarize(ordered, requirements),
    running: ordered.some((row) => row.status === 'CHECKING'),
    logNote,
    fullscreenPending,
    runAll,
    retry,
    enterFullscreen,
  };
}

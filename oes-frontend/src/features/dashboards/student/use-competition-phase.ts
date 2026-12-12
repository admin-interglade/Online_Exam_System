import { useEffect } from 'react';

import { useSecondsLeft } from '@/hooks/use-seconds-left';
import { type DashboardUpcomingExam } from '@/types/student-dashboard';

export type CompetitionPhase = 'NONE' | 'NOT_OPEN' | 'OPEN' | 'CLOSED';

export interface CompetitionPhaseState {
  phase: CompetitionPhase;
  /** Seconds until the window opens / closes, ticking from the server's relative seconds. */
  opensIn: number | null;
  closesIn: number | null;
  /** The window was open when the data arrived and has closed on screen since. */
  windowClosedOnScreen: boolean;
  /** The backend's `canStart`, withdrawn as soon as the window closes on screen. */
  canStart: boolean;
}

/**
 * The exam window as the competition banners show it: the backend's window status, with
 * server-clock countdowns. When a window opens or closes on screen it asks for fresh data, so
 * eligibility is always the backend's decision.
 */
export function useCompetitionPhase(
  exam: DashboardUpcomingExam | null,
  receivedAt: number,
  onWindowChange: () => void,
): CompetitionPhaseState {
  const opensIn = useSecondsLeft(
    exam?.windowStatus === 'NOT_OPEN' ? exam.startsInSeconds : null,
    receivedAt,
  );
  const closesIn = useSecondsLeft(
    exam?.windowStatus === 'OPEN' ? exam.endsInSeconds : null,
    receivedAt,
  );

  useEffect(() => {
    if (opensIn === 0 || closesIn === 0) onWindowChange();
  }, [opensIn, closesIn, onWindowChange]);

  const windowClosedOnScreen = exam?.windowStatus === 'OPEN' && closesIn === 0;
  const phase: CompetitionPhase = !exam
    ? 'NONE'
    : windowClosedOnScreen
      ? 'CLOSED'
      : exam.windowStatus;
  return {
    phase,
    opensIn,
    closesIn,
    windowClosedOnScreen,
    canStart: Boolean(exam?.canStart) && !windowClosedOnScreen,
  };
}

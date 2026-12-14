import { AppError } from '../../common/errors/app-error.js';
import type { Principal } from '../../common/security/principal.js';
import type { Level3Deps } from '../level3/index.js';

import type { ConfigRow, Level3ResultsRepository } from './level3-results.repository.js';
import { DEFAULT_QUALIFYING_PERCENTAGE, round2 } from './level3-results.rules.js';

/** What every Level 3 results service needs: the Level 3 dependencies. */
export type ResultsDeps = Level3Deps;

export const CORRECTION_PERMISSION = 'level3:correct';

/** Whether the caller may use the correction workflow (finalized records). */
export function canCorrect(principal: Principal): boolean {
  return principal.permissions.some((permission) => permission === CORRECTION_PERMISSION);
}

export interface EffectiveConfig {
  readonly examId: string;
  readonly maximumMarks: number;
  readonly qualifyingPercentage: number;
  readonly opensAt: Date | null;
  readonly closesAt: Date | null;
  readonly tieBreaker: ConfigRow['tie_breaker'];
  readonly winnerCount: number;
  readonly runnerUpCount: number;
  readonly leaderboardVisibility: ConfigRow['leaderboard_visibility'];
  readonly allowPartialImport: boolean;
  readonly certificateTypes: ConfigRow['certificate_types'];
  readonly pendingAttendancePolicy: ConfigRow['pending_attendance_policy'];
  readonly rankingStatus: ConfigRow['ranking_status'];
  readonly rankingVersion: number;
  readonly rankingCalculatedAt: Date | null;
  readonly resultsFinalizedAt: Date | null;
  readonly resultsPublishedAt: Date | null;
}

/**
 * The configuration of an exam with its defaults: maximum marks from the exam, the qualifying
 * percentage from the exam's pass marks (else 40) and the other settings from the schema defaults.
 */
export async function effectiveConfig(
  repository: Level3ResultsRepository,
  examId: string,
  stored?: ConfigRow,
): Promise<EffectiveConfig> {
  const config = stored ?? (await repository.config(examId));
  const marks = await repository.examMarks(examId);
  if (!marks) throw AppError.notFound('exam');
  const passPercentage =
    marks.pass_marks !== null && marks.total_marks > 0
      ? round2((marks.pass_marks / marks.total_marks) * 100)
      : DEFAULT_QUALIFYING_PERCENTAGE;
  return {
    examId,
    maximumMarks: config?.maximum_marks ?? marks.total_marks,
    qualifyingPercentage: config?.qualifying_percentage ?? passPercentage,
    opensAt: config?.result_entry_opens_at ?? null,
    closesAt: config?.result_entry_closes_at ?? null,
    tieBreaker: config?.tie_breaker ?? 'NONE',
    winnerCount: config?.winner_count ?? 3,
    runnerUpCount: config?.runner_up_count ?? 0,
    leaderboardVisibility: config?.leaderboard_visibility ?? 'STUDENTS',
    allowPartialImport: config?.allow_partial_import ?? false,
    certificateTypes: config?.certificate_types ?? 'QUALIFIED',
    pendingAttendancePolicy: config?.pending_attendance_policy ?? 'MARK_ABSENT',
    rankingStatus: config?.ranking_status ?? 'NOT_CALCULATED',
    rankingVersion: config?.ranking_version ?? 0,
    rankingCalculatedAt: config?.ranking_calculated_at ?? null,
    resultsFinalizedAt: config?.results_finalized_at ?? null,
    resultsPublishedAt: config?.results_published_at ?? null,
  };
}

/** Whether result entry is open at `now` (null bounds are open). */
export function entryOpen(config: EffectiveConfig, now: Date): boolean {
  if (config.opensAt && now < config.opensAt) return false;
  if (config.closesAt && now > config.closesAt) return false;
  return true;
}

export function requireEntryOpen(config: EffectiveConfig, now: Date): void {
  if (!entryOpen(config, now)) {
    throw new AppError('RESULT_ENTRY_CLOSED', {
      details: [{ field: 'examId', issue: 'Result entry is outside its configured window.' }],
    });
  }
}

export const isoOrNull = (value: Date | null): string | null =>
  value ? value.toISOString() : null;

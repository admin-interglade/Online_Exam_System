import type { Selectable } from 'kysely';

import type { DbExecutor } from '../../database/transaction.js';

import { ReattemptRepository } from './reattempt.repository.js';
import { DEFAULT_RULE, type ResolvedRule, type RuleSource } from './reattempt.rules.js';
import type { RuleDto } from './reattempt.schemas.js';
import type { ExamReattemptRulesTable } from './reattempt.tables.js';

type RuleRow = Selectable<ExamReattemptRulesTable>;

/** A stored rule version as the rules module uses it. */
export function toResolvedRule(row: RuleRow, source: RuleSource): ResolvedRule {
  return {
    ruleId: row.id,
    version: row.version,
    source,
    examId: row.exam_id,
    maxAttempts: row.max_attempts,
    coolingPeriodDays: row.cooling_period_days,
    minimumGapDays: row.minimum_gap_days,
    eligibilityCycleMode: row.eligibility_cycle_mode,
    reattemptFee: Number(row.reattempt_fee),
    freeReattempt: row.free_reattempt,
    questionReusePolicy: row.question_reuse_policy,
    reuseFallback: row.reuse_fallback,
    limitedReuseCount: row.limited_reuse_count,
    autoEligibleAfterFail: row.auto_eligible_after_fail,
    effectiveFrom: row.effective_from,
    updatedAt: row.created_at,
    updatedBy: row.created_by,
  };
}

export function toRuleDto(rule: ResolvedRule): RuleDto {
  return {
    ruleId: rule.ruleId,
    version: rule.version,
    source: rule.source,
    examId: rule.examId,
    maxAttempts: rule.maxAttempts,
    coolingPeriodDays: rule.coolingPeriodDays,
    minimumGapDays: rule.minimumGapDays,
    eligibilityCycleMode: rule.eligibilityCycleMode,
    reattemptFee: rule.reattemptFee,
    freeReattempt: rule.freeReattempt,
    questionReusePolicy: rule.questionReusePolicy,
    reuseFallback: rule.reuseFallback,
    limitedReuseCount: rule.limitedReuseCount,
    autoEligibleAfterFail: rule.autoEligibleAfterFail,
    effectiveFrom: rule.effectiveFrom?.toISOString() ?? null,
    updatedAt: rule.updatedAt?.toISOString() ?? null,
    updatedBy: rule.updatedBy,
  };
}

/**
 * The rule in force for a level: the exam's own active row wins over the level's row, which wins
 * over the built-in defaults (decision 2). Pass `examId = null` for the level-wide rule.
 */
export async function resolveRule(
  db: DbExecutor,
  organizationId: string,
  levelId: string,
  examId: string | null,
): Promise<ResolvedRule> {
  const repository = new ReattemptRepository(db);
  if (examId) {
    const own = await repository.activeRule(organizationId, levelId, examId);
    if (own) return toResolvedRule(own, 'EXAM');
  }
  const level = await repository.activeRule(organizationId, levelId, null);
  return level ? toResolvedRule(level, 'LEVEL') : DEFAULT_RULE;
}

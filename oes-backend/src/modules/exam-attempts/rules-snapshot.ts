import { z } from 'zod';

/**
 * The rules an attempt runs under, captured when it starts (docs/level-eligibility-api.md,
 * decision 7): the template version, scoring and qualification criteria, navigation, duration,
 * policies and the question pool selection rules. The runner, the proctoring evaluation and the
 * evaluation engine read these instead of the live template, so editing a template after an
 * attempt started never changes that attempt (attempts started before this existed have none and
 * fall back to the live template).
 */

const snapshotSectionSchema = z.object({
  position: z.number().int(),
  name: z.string(),
  questionCount: z.number().int(),
  marksPerQuestion: z.number(),
  topics: z.array(z.string()),
  easyCount: z.number().int().nullable(),
  mediumCount: z.number().int().nullable(),
  hardCount: z.number().int().nullable(),
  minimumScore: z.number().nullable(),
});

export const rulesSnapshotSchema = z.object({
  version: z.literal(1),
  templateVersionId: z.uuid().nullable(),
  templateVersionNumber: z.number().int().nullable(),
  durationMinutes: z.number().int(),
  navigationMode: z.enum(['FREE', 'LOCKED_SEQUENTIAL']),
  negativeMarking: z.object({ enabled: z.boolean(), marks: z.number().nullable() }),
  /** The template's pass percentage; null with no template or none configured. */
  overallPassPercentage: z.number().nullable(),
  progression: z.object({
    type: z.enum(['NONE', 'RANK', 'PERCENTILE']),
    value: z.number().nullable(),
  }),
  /** The template's scoring configuration as stored (parsed again by the evaluation engine). */
  scoringConfig: z.unknown(),
  proctoringPolicy: z.unknown(),
  resumePolicy: z.unknown(),
  answerKeyVersion: z.number().int(),
  questionPool: z.object({
    selectionMode: z.literal('RANDOM'),
    sections: z.array(snapshotSectionSchema),
  }),
  capturedAt: z.string(),
});
export type RulesSnapshot = z.infer<typeof rulesSnapshotSchema>;

/** What the start flow knows about the template version (null fields: no template). */
export interface SnapshotTemplate {
  readonly versionId: string;
  readonly versionNumber: number;
  readonly navigationMode: 'FREE' | 'LOCKED_SEQUENTIAL';
  readonly negativeMarkingEnabled: boolean;
  readonly negativeMarks: number | null;
  readonly overallPassPercentage: number | null;
  readonly progression: { type: 'NONE' | 'RANK' | 'PERCENTILE'; value: number | null };
  readonly scoringConfig: unknown;
  readonly sections: readonly {
    position: number;
    name: string;
    questionCount: number;
    marksPerQuestion: number;
    topics: readonly string[];
    easyCount: number | null;
    mediumCount: number | null;
    hardCount: number | null;
    minimumScore: number | null;
  }[];
}

export function buildRulesSnapshot(input: {
  readonly template: SnapshotTemplate | null;
  readonly durationMinutes: number;
  readonly answerKeyVersion: number;
  readonly proctoringPolicy: unknown;
  readonly resumePolicy: unknown;
  readonly now: Date;
}): RulesSnapshot {
  const { template } = input;
  return {
    version: 1,
    templateVersionId: template?.versionId ?? null,
    templateVersionNumber: template?.versionNumber ?? null,
    durationMinutes: input.durationMinutes,
    navigationMode: template?.navigationMode ?? 'FREE',
    negativeMarking: {
      enabled: template?.negativeMarkingEnabled ?? false,
      marks: template?.negativeMarkingEnabled ? (template.negativeMarks ?? null) : null,
    },
    overallPassPercentage: template?.overallPassPercentage ?? null,
    progression: template?.progression ?? { type: 'NONE', value: null },
    scoringConfig: template?.scoringConfig ?? null,
    proctoringPolicy: input.proctoringPolicy,
    resumePolicy: input.resumePolicy,
    answerKeyVersion: input.answerKeyVersion,
    questionPool: {
      selectionMode: 'RANDOM',
      sections: (template?.sections ?? []).map((section) => ({
        position: section.position,
        name: section.name,
        questionCount: section.questionCount,
        marksPerQuestion: section.marksPerQuestion,
        topics: [...section.topics],
        easyCount: section.easyCount,
        mediumCount: section.mediumCount,
        hardCount: section.hardCount,
        minimumScore: section.minimumScore,
      })),
    },
    capturedAt: input.now.toISOString(),
  };
}

/** The stored snapshot, or null when the attempt has none (or it cannot be read). */
export function readRulesSnapshot(value: unknown): RulesSnapshot | null {
  if (value === null || value === undefined) return null;
  const parsed = rulesSnapshotSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

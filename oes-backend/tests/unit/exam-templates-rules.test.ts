import { describe, expect, it } from 'vitest';

import {
  checkAvailability,
  configurationIssues,
  publicationIssues,
  type QuestionPool,
  type SectionConfig,
  type TemplateConfig,
  templateTotals,
} from '../../src/modules/exam-templates/exam-templates.rules.js';

const section = (overrides: Partial<SectionConfig> = {}): SectionConfig => ({
  name: 'Algebra',
  questionCount: 5,
  topics: [],
  difficultyMix: null,
  marksPerQuestion: 2,
  durationMinutes: null,
  minimumScore: null,
  ...overrides,
});

const config = (overrides: Partial<TemplateConfig> = {}): TemplateConfig => ({
  templateType: 'ACTUAL',
  durationMinutes: 60,
  negativeMarking: { enabled: false, marksPerWrongAnswer: null },
  passing: { overallPercentage: 40 },
  progression: { type: 'NONE', value: null },
  sections: [section()],
  ...overrides,
});

const pool = (topic: string | null, difficulty: QuestionPool['difficulty'], count: number) => ({
  topic,
  difficulty,
  count,
});

const fields = (issues: { field: string | null }[]) => issues.map((issue) => issue.field);

describe('exam template configuration rules', () => {
  it('accepts a consistent configuration and totals its questions and marks', () => {
    const sections = Array.from({ length: 7 }, (_, index) =>
      section({ name: `Section ${String(index + 1)}`, marksPerQuestion: 1.5 }),
    );
    expect(configurationIssues(config({ sections }))).toEqual([]);
    expect(templateTotals(sections)).toEqual({ totalQuestions: 35, totalMarks: 52.5 });
  });

  it('requires the difficulty mix to add up to the question count', () => {
    const issues = configurationIssues(
      config({
        sections: [
          section({ difficultyMix: { easy: 2, medium: 2, hard: 1 } }),
          section({ difficultyMix: { easy: 1, medium: 1, hard: 1 } }),
        ],
      }),
    );
    expect(fields(issues)).toEqual(['sections.1.difficultyMix']);
    expect(issues[0]?.message).toContain('add up to 3');
  });

  it('allows section durations that do not add up to the exam, but not a longer section', () => {
    const sections = [section({ durationMinutes: 10 }), section({ durationMinutes: 20 })];
    expect(configurationIssues(config({ sections }))).toEqual([]);
    expect(
      fields(configurationIssues(config({ sections: [section({ durationMinutes: 61 })] }))),
    ).toEqual(['sections.0.durationMinutes']);
  });

  it('keeps a section minimum score within the marks of the section', () => {
    expect(configurationIssues(config({ sections: [section({ minimumScore: 10 })] }))).toEqual([]);
    expect(
      fields(configurationIssues(config({ sections: [section({ minimumScore: 10.5 })] }))),
    ).toEqual(['sections.0.minimumScore']);
  });

  it('rejects a topic listed twice, ignoring case', () => {
    expect(
      fields(configurationIssues(config({ sections: [section({ topics: ['Sets', 'sets '] })] }))),
    ).toEqual(['sections.0.topics']);
  });

  it('needs a penalty exactly when negative marking is enabled', () => {
    const penalty = (enabled: boolean, marksPerWrongAnswer: number | null) =>
      fields(configurationIssues(config({ negativeMarking: { enabled, marksPerWrongAnswer } })));
    expect(penalty(true, 0.25)).toEqual([]);
    expect(penalty(false, null)).toEqual([]);
    expect(penalty(true, null)).toEqual(['negativeMarking.marksPerWrongAnswer']);
    expect(penalty(false, 0.25)).toEqual(['negativeMarking.marksPerWrongAnswer']);
  });

  it('validates the rank or percentile needed to progress', () => {
    const progression = (type: TemplateConfig['progression']['type'], value: number | null) =>
      fields(configurationIssues(config({ progression: { type, value } })));
    expect(progression('NONE', null)).toEqual([]);
    expect(progression('NONE', 5)).toEqual(['progression.value']);
    expect(progression('RANK', 100)).toEqual([]);
    expect(progression('RANK', 1.5)).toEqual(['progression.value']);
    expect(progression('RANK', null)).toEqual(['progression.value']);
    expect(progression('PERCENTILE', 90.5)).toEqual([]);
    expect(progression('PERCENTILE', 100.01)).toEqual(['progression.value']);
  });

  it('needs passing criteria to publish an actual exam, but not a practice exam', () => {
    const none = { passing: { overallPercentage: null } };
    expect(fields(publicationIssues(config(none)))).toEqual(['passing.overallPercentage']);
    expect(publicationIssues(config({ ...none, templateType: 'PRACTICE' }))).toEqual([]);
    expect(
      publicationIssues(config({ ...none, sections: [section({ minimumScore: 4 })] })),
    ).toEqual([]);
  });
});

describe('question bank availability', () => {
  it('passes when every section has enough approved questions', () => {
    const result = checkAvailability(
      [section({ topics: ['Algebra'], difficultyMix: { easy: 2, medium: 2, hard: 1 } })],
      [pool('algebra', 'EASY', 4), pool('algebra', 'MEDIUM', 2), pool('algebra', 'HARD', 1)],
    );
    expect(result.errors).toEqual([]);
    expect(result.sections).toEqual([
      {
        position: 1,
        name: 'Algebra',
        requiredCount: 5,
        availableCount: 7,
        missingCount: 0,
        shortfalls: [],
      },
    ]);
  });

  it('names the section, difficulty and topics of a shortfall (5 needed, 3 available)', () => {
    const result = checkAvailability(
      [
        section(),
        section({
          name: 'Geometry',
          topics: ['Triangles'],
          difficultyMix: { easy: 0, medium: 0, hard: 5 },
        }),
      ],
      [pool('triangles', 'HARD', 3), pool('triangles', 'EASY', 40), pool(null, 'EASY', 20)],
    );
    expect(result.sections[0]?.missingCount).toBe(0);
    expect(result.sections[1]).toMatchObject({
      position: 2,
      name: 'Geometry',
      requiredCount: 5,
      availableCount: 3,
      missingCount: 2,
      shortfalls: [
        { difficulty: 'HARD', topics: ['Triangles'], required: 5, available: 3, missing: 2 },
      ],
    });
  });

  it('counts any difficulty when a section has no mix, and reports a single shortfall', () => {
    const result = checkAvailability(
      [section({ questionCount: 6 })],
      [pool('a', 'EASY', 2), pool(null, 'HARD', 1)],
    );
    expect(result.sections[0]?.shortfalls).toEqual([
      { difficulty: null, topics: [], required: 6, available: 3, missing: 3 },
    ]);
  });

  it('reports a topic that no approved question has', () => {
    const result = checkAvailability(
      [section({ topics: ['Algebra', 'Runes'] })],
      [pool('algebra', 'EASY', 9)],
    );
    expect(result.errors).toEqual([
      {
        field: 'sections.0.topics',
        message: 'Section "Algebra": no approved question has the topic "Runes".',
      },
    ]);
    expect(result.sections[0]?.missingCount).toBe(0);
  });

  it('does not use one question in two sections', () => {
    const sections = [
      section({ name: 'A', topics: ['Sets'] }),
      section({ name: 'B', topics: ['Sets'] }),
    ];
    // Each section alone finds 6 questions, but together they need 10.
    const short = checkAvailability(sections, [pool('sets', 'EASY', 6)]);
    expect(short.sections.map((item) => item.missingCount)).toEqual([0, 0]);
    expect(short.errors).toHaveLength(1);
    expect(short.errors[0]).toMatchObject({ field: null });
    expect(short.errors[0]?.message).toContain('need 10');
    expect(short.errors[0]?.message).toContain('only 6');

    expect(checkAvailability(sections, [pool('sets', 'EASY', 10)]).errors).toEqual([]);
  });

  it('shares overlapping pools between a restricted and an unrestricted section', () => {
    // The open section must take the 5 "other" questions so the restricted one keeps "sets".
    const result = checkAvailability(
      [section({ name: 'Open' }), section({ name: 'Sets only', topics: ['Sets'] })],
      [pool('sets', 'MEDIUM', 5), pool('other', 'HARD', 5)],
    );
    expect(result.errors).toEqual([]);
  });
});

import { describe, expect, it } from 'vitest';

import { ApiError } from '@/services/api/api-error';

import { describeFailure } from './failure-messages';
import { DEFAULT_QUERY, hasFilters, readQuery, writeQuery } from './list-model';
import {
  defaultSections,
  emptySection,
  emptyTemplate,
  fieldLabel,
  levelDefault,
  normalizeLevelCode,
  orderedErrors,
  sameValues,
  sectionTotals,
  type SectionValues,
  serverErrors,
  type TemplateValues,
  toConfiguration,
  toFormField,
  validateTemplate,
} from './template-model';

const CATEGORY = '11111111-1111-4111-8111-111111111111';
const LEVEL = '22222222-2222-4222-8222-222222222222';

const section = (overrides: Partial<SectionValues> = {}): SectionValues => ({
  ...emptySection('Arithmetic'),
  questionCount: '5',
  marksPerQuestion: '2',
  ...overrides,
});

const valid = (overrides: Partial<TemplateValues> = {}): TemplateValues => ({
  ...emptyTemplate(),
  name: 'Level 1 actual',
  categoryId: CATEGORY,
  examLevelId: LEVEL,
  templateType: 'ACTUAL',
  durationMinutes: '60',
  navigationMode: 'FREE',
  sections: [section()],
  ...overrides,
});

const sectionError = (overrides: Partial<SectionValues>, field: string) =>
  validateTemplate(valid({ sections: [section(overrides)] }))[`sections.0.${field}`];

describe('exam template model', () => {
  it('accepts a complete template and requires the basic fields', () => {
    expect(validateTemplate(valid())).toEqual({});
    expect(validateTemplate(emptyTemplate())).toMatchObject({
      name: 'Enter a template name.',
      categoryId: 'Choose an exam category.',
      examLevelId: 'Choose an exam level.',
      templateType: 'Choose practice or actual exam.',
      durationMinutes: 'Enter the exam duration.',
      navigationMode: 'Choose how students move between sections.',
      'sections.0.name': 'Enter a section name.',
      'sections.0.questionCount': 'Enter the number of questions.',
      'sections.0.marksPerQuestion': 'Enter the marks for each question.',
    });
    expect(validateTemplate(valid({ sections: [] })).sections).toBe('Add at least one section.');
  });

  it('validates question counts', () => {
    expect(sectionError({ questionCount: '0' }, 'questionCount')).toMatch(/1 or more/);
    expect(sectionError({ questionCount: '2.5' }, 'questionCount')).toMatch(/whole number/);
    expect(sectionError({ questionCount: '-3' }, 'questionCount')).toMatch(/whole number/);
    expect(sectionError({ questionCount: '201' }, 'questionCount')).toMatch(/at most 200/);
  });

  it('validates durations: above zero, and no rule that sections add up to the exam', () => {
    expect(validateTemplate(valid({ durationMinutes: '0' })).durationMinutes).toMatch(/1 or more/);
    expect(validateTemplate(valid({ durationMinutes: '1.5' })).durationMinutes).toMatch(
      /whole minutes/,
    );
    expect(sectionError({ durationMinutes: '0' }, 'durationMinutes')).toMatch(/1 or more/);
    expect(sectionError({ durationMinutes: '61' }, 'durationMinutes')).toMatch(
      /longer than the whole exam/,
    );
    // Two sections of 10 minutes in a 60 minute exam, and two of 40: both are accepted.
    for (const minutes of ['10', '40']) {
      const sections = [
        section({ durationMinutes: minutes }),
        section({ durationMinutes: minutes }),
      ];
      expect(validateTemplate(valid({ sections }))).toEqual({});
    }
  });

  it('validates the difficulty mix against the question count', () => {
    expect(sectionError({ easy: '2' }, 'difficultyMix')).toMatch(/all three/);
    expect(sectionError({ easy: '2', medium: 'x', hard: '1' }, 'difficultyMix')).toMatch(
      /whole numbers/,
    );
    expect(sectionError({ easy: '2', medium: '2', hard: '2' }, 'difficultyMix')).toBe(
      'Easy, medium and hard add up to 6, but the section has 5 questions.',
    );
    expect(sectionError({ easy: '2', medium: '2', hard: '1' }, 'difficultyMix')).toBeUndefined();
    expect(sectionError({}, 'difficultyMix')).toBeUndefined();
  });

  it('validates topics', () => {
    expect(sectionError({ topics: 'Addition, addition' }, 'topics')).toMatch(/listed twice/);
    expect(sectionError({ topics: 'x'.repeat(101) }, 'topics')).toMatch(/at most 100 characters/);
    expect(
      sectionError(
        { topics: Array.from({ length: 21 }, (_, i) => `T${String(i)}`).join(',') },
        'topics',
      ),
    ).toMatch(/at most 20 topics/);
    expect(sectionError({ topics: ' Addition , Fractions ,' }, 'topics')).toBeUndefined();
  });

  it('validates negative marking only when it is on', () => {
    expect(validateTemplate(valid({ negativeMarks: 'abc' })).negativeMarks).toBeUndefined();
    const on = (negativeMarks: string) =>
      validateTemplate(valid({ negativeEnabled: true, negativeMarks })).negativeMarks;
    expect(on('')).toMatch(/Enter the marks deducted/);
    expect(on('0')).toMatch(/above 0/);
    expect(on('0.255')).toMatch(/two decimals/);
    expect(on('0.25')).toBeUndefined();
  });

  it('validates the passing percentage, section minimums and progression inputs', () => {
    const pass = (passPercentage: string) =>
      validateTemplate(valid({ passPercentage })).passPercentage;
    expect(pass('101')).toMatch(/0 to 100/);
    expect(pass('-1')).toMatch(/0 to 100/);
    expect(pass('40.555')).toMatch(/two decimals/);
    expect(pass('')).toBeUndefined();
    expect(pass('100')).toBeUndefined();
    expect(sectionError({ minimumScore: '11' }, 'minimumScore')).toMatch(/section's 10 marks/);
    expect(sectionError({ minimumScore: '10' }, 'minimumScore')).toBeUndefined();
    expect(
      validateTemplate(valid({ progressionType: 'RANK', progressionValue: '0' })).progressionValue,
    ).toMatch(/whole number of 1 or more/);
    expect(
      validateTemplate(valid({ progressionType: 'PERCENTILE', progressionValue: '101' }))
        .progressionValue,
    ).toMatch(/up to 100/);
  });

  it('builds the request body from the entries, without status, version or validation', () => {
    const body = toConfiguration(
      valid({
        name: '  Level 1 actual ',
        negativeEnabled: true,
        negativeMarks: '0.25',
        passPercentage: '40',
        progressionType: 'PERCENTILE',
        progressionValue: '90',
        sections: [
          section({ topics: 'Addition, Fractions', easy: '2', medium: '2', hard: '1' }),
          section({ name: 'Logic', durationMinutes: '15', minimumScore: '4' }),
        ],
      }),
    );
    expect(body).toEqual({
      name: 'Level 1 actual',
      categoryId: CATEGORY,
      examLevelId: LEVEL,
      templateType: 'ACTUAL',
      durationMinutes: 60,
      navigationMode: 'FREE',
      negativeMarking: { enabled: true, marksPerWrongAnswer: 0.25 },
      passing: { overallPercentage: 40 },
      progression: { type: 'PERCENTILE', value: 90 },
      resumePolicy: {
        enabled: true,
        maxResumes: 5,
        allowNewTabResume: true,
        allowBrowserRestart: true,
        timerContinuesWhileOffline: true,
      },
      proctoringPolicy: {
        enabled: true,
        maxViolations: 5,
        flagAfter: 3,
        action: 'FLAG_FOR_REVIEW',
      },
      violationRules: null,
      scoringConfig: {
        scorePrecision: 2,
        percentagePrecision: 2,
        allowNegativeScores: false,
        multipleChoice: null,
        sectionMinimumPercentage: null,
        tieBreakers: [],
        qualification: { nextLevel: null },
        sections: [],
      },
      sections: [
        {
          name: 'Arithmetic',
          questionCount: 5,
          topics: ['Addition', 'Fractions'],
          difficultyMix: { easy: 2, medium: 2, hard: 1 },
          marksPerQuestion: 2,
          durationMinutes: null,
          minimumScore: null,
        },
        {
          name: 'Logic',
          questionCount: 5,
          topics: [],
          difficultyMix: null,
          marksPerQuestion: 2,
          durationMinutes: 15,
          minimumScore: 4,
        },
      ],
    });
    expect(toConfiguration(valid({ negativeMarks: '3' })).negativeMarking).toEqual({
      enabled: false,
      marksPerWrongAnswer: null,
    });
  });

  it('offers the level default from the backend options and totals it', () => {
    const options = { defaults: [{ examLevelId: LEVEL, sectionCount: 7, questionsPerSection: 5 }] };
    expect(levelDefault(options, CATEGORY)).toBeNull();
    const entry = levelDefault(options, LEVEL);
    expect(entry).not.toBeNull();
    const sections = defaultSections(entry ?? options.defaults[0]!);
    expect(sections).toHaveLength(7);
    expect(sections.map((item) => item.questionCount)).toEqual(Array(7).fill('5'));
    expect(sectionTotals(sections)).toEqual({ totalQuestions: 35, totalMarks: 0 });
    expect(sectionTotals([section(), section({ questionCount: 'x' })])).toEqual({
      totalQuestions: 5,
      totalMarks: 10,
    });
  });

  it('compares forms without the section keys', () => {
    const a = valid();
    expect(sameValues(a, { ...a, sections: a.sections.map((s) => ({ ...s, key: 'other' })) })).toBe(
      true,
    );
    expect(sameValues(a, { ...a, name: 'Changed' })).toBe(false);
  });

  it('maps backend field errors to form fields and keeps the rest as general problems', () => {
    const mapped = serverErrors(
      new ApiError('validation', {
        status: 422,
        fieldErrors: [
          { field: 'sections.1.topics', issue: 'No approved question has the topic "Sets".' },
          { field: 'categoryId', issue: 'is not a known category' },
          { field: 'negativeMarking.marksPerWrongAnswer', issue: 'The penalty is too high.' },
          { field: 'sections.9.name', issue: 'Section 10 does not exist.' },
        ],
      }),
      2,
    );
    expect(mapped.fields).toEqual({
      'sections.1.topics': 'No approved question has the topic "Sets".',
      categoryId: 'This category is not available. Choose a category from the list.',
      negativeMarks: 'The penalty is too high.',
    });
    expect(mapped.general).toEqual(['Section 10 does not exist.']);
    expect(fieldLabel('sections.1.topics')).toBe('Section 2: Topics');
    expect(
      orderedErrors({ durationMinutes: 'a', 'sections.0.name': 'b', name: 'c' }).map(([p]) => p),
    ).toEqual(['name', 'sections.0.name', 'durationMinutes']);
  });

  it('describes failures with screen copy, never backend text', () => {
    const of = (kind: ConstructorParameters<typeof ApiError>[0], status?: number, code?: string) =>
      describeFailure(new ApiError(kind, { status, code }), 'save');
    expect(of('unauthorized', 401).message).toMatch(/session has ended.*still in the form/);
    expect(of('forbidden', 403).message).toMatch(/do not have permission/);
    expect(of('network').message).toMatch(/Unable to reach the server.*still in the form/);
    expect(of('timeout').message).toMatch(/took too long/);
    expect(of('notFound', 404).message).toMatch(/no longer exists/);
    expect(of('conflict', 409)).toMatchObject({ reload: true, conflict: true });
    expect(of('conflict', 409, 'EXAM_TEMPLATE_LOCKED').message).toMatch(/published and is locked/);
    const refused = describeFailure(
      new ApiError('validation', { status: 422, code: 'EXAM_TEMPLATE_NOT_PUBLISHABLE' }),
      'publish',
    );
    expect(refused).toMatchObject({
      title: 'Template not published',
      reload: true,
      conflict: false,
    });
    expect(describeFailure(new ApiError('conflict', { status: 409 }), 'version')).toMatchObject({
      reload: true,
      conflict: false,
    });
  });

  it('keeps list filters in the URL and drops malformed values', () => {
    const query = {
      ...DEFAULT_QUERY,
      q: 'level',
      categoryId: CATEGORY,
      templateType: 'ACTUAL' as const,
      status: 'PUBLISHED',
      page: 3,
      sort: { field: 'name' as const, direction: 'asc' as const },
    };
    expect(readQuery(writeQuery(query))).toEqual(query);
    expect(hasFilters(query)).toBe(true);
    expect(
      readQuery(
        new URLSearchParams('categoryId=1%20or%201&templateType=MOCK&status=x&page=-2&sort=id'),
      ),
    ).toEqual(DEFAULT_QUERY);
    expect(hasFilters(DEFAULT_QUERY)).toBe(false);
  });
});

describe('resume policy', () => {
  it('starts with the default policy and sends it with the configuration', () => {
    const values = valid();
    expect(values).toMatchObject({
      resumeEnabled: true,
      maxResumes: '5',
      allowNewTabResume: true,
      allowBrowserRestart: true,
    });
    expect(toConfiguration(values).resumePolicy).toEqual({
      enabled: true,
      maxResumes: 5,
      allowNewTabResume: true,
      allowBrowserRestart: true,
      timerContinuesWhileOffline: true,
    });
  });

  it('accepts 0 to 20 whole resumes and refuses anything else while resuming is on', () => {
    const limit = (maxResumes: string) => validateTemplate(valid({ maxResumes })).maxResumes;
    expect(limit('0')).toBeUndefined();
    expect(limit('20')).toBeUndefined();
    expect(limit('21')).toMatch(/0 to 20/);
    expect(limit('-1')).toMatch(/0 to 20/);
    expect(limit('2.5')).toMatch(/0 to 20/);
    expect(limit('')).toMatch(/Enter how many/);
  });

  it('ignores the limit and sends 0 when resuming is off', () => {
    const off = valid({ resumeEnabled: false, maxResumes: 'abc' });
    expect(validateTemplate(off).maxResumes).toBeUndefined();
    expect(toConfiguration(off).resumePolicy).toMatchObject({ enabled: false, maxResumes: 0 });
  });

  it('maps a backend error on the policy to the limit field', () => {
    expect(toFormField('resumePolicy.maxResumes')).toBe('maxResumes');
  });
});

describe('proctoring policy', () => {
  it('starts with the default policy and sends it with the configuration', () => {
    const values = valid();
    expect(values).toMatchObject({
      proctorEnabled: true,
      maxViolations: '5',
      flagAfter: '3',
      proctorAction: 'FLAG_FOR_REVIEW',
    });
    expect(toConfiguration(values).proctoringPolicy).toEqual({
      enabled: true,
      maxViolations: 5,
      flagAfter: 3,
      action: 'FLAG_FOR_REVIEW',
    });
  });

  it('accepts 1 to 50 whole violations and refuses anything else', () => {
    const limit = (maxViolations: string) =>
      validateTemplate(valid({ maxViolations })).maxViolations;
    expect(limit('1')).toBeUndefined();
    expect(limit('50')).toBeUndefined();
    expect(limit('0')).toMatch(/1 to 50/);
    expect(limit('51')).toMatch(/1 to 50/);
    expect(limit('2.5')).toMatch(/1 to 50/);
    expect(limit('')).toMatch(/Enter the number/);
  });

  it('does not let flagging start after the limit', () => {
    const errors = validateTemplate(valid({ maxViolations: '4', flagAfter: '5' }));
    expect(errors.flagAfter).toMatch(/cannot start after the limit/);
    expect(
      validateTemplate(valid({ maxViolations: '4', flagAfter: '4' })).flagAfter,
    ).toBeUndefined();
  });

  it('ignores the numbers when the policy is off', () => {
    const off = valid({ proctorEnabled: false, maxViolations: 'abc', flagAfter: '' });
    expect(validateTemplate(off).maxViolations).toBeUndefined();
    expect(toConfiguration(off).proctoringPolicy).toMatchObject({ enabled: false });
  });

  it('maps backend errors on the policy to its fields', () => {
    expect(toFormField('proctoringPolicy.maxViolations')).toBe('maxViolations');
    expect(toFormField('proctoringPolicy.flagAfter')).toBe('flagAfter');
  });
});

describe('scoring configuration', () => {
  it('starts with the default scoring and sends it with the configuration', () => {
    const values = valid();
    expect(values).toMatchObject({
      scorePrecision: '2',
      percentagePrecision: '2',
      allowNegativeScores: false,
      multipleChoice: '',
      sectionMinPercent: '',
      tieBreakers: [],
      nextLevel: '',
    });
    expect(toConfiguration(values).scoringConfig).toEqual({
      scorePrecision: 2,
      percentagePrecision: 2,
      allowNegativeScores: false,
      multipleChoice: null,
      sectionMinimumPercentage: null,
      tieBreakers: [],
      qualification: { nextLevel: null },
      sections: [],
    });
  });

  it('accepts 0 to 4 decimals and refuses anything else', () => {
    const score = (scorePrecision: string) =>
      validateTemplate(valid({ scorePrecision })).scorePrecision;
    expect(score('0')).toBeUndefined();
    expect(score('4')).toBeUndefined();
    expect(score('5')).toMatch(/0 to 4/);
    expect(score('1.5')).toMatch(/0 to 4/);
    expect(score('')).toMatch(/Enter the decimals/);
    expect(validateTemplate(valid({ percentagePrecision: '9' })).percentagePrecision).toMatch(
      /0 to 4/,
    );
  });

  it('keeps the section minimum percentage between 0 and 100, and optional', () => {
    const minimum = (sectionMinPercent: string) =>
      validateTemplate(valid({ sectionMinPercent })).sectionMinPercent;
    expect(minimum('')).toBeUndefined();
    expect(minimum('40')).toBeUndefined();
    expect(minimum('100')).toBeUndefined();
    expect(minimum('101')).toMatch(/0 to 100/);
    expect(minimum('abc')).toMatch(/0 to 100/);
    expect(
      toConfiguration(valid({ sectionMinPercent: '40' })).scoringConfig.sectionMinimumPercentage,
    ).toBe(40);
  });

  it('writes the next level as the backend stores level codes', () => {
    expect(normalizeLevelCode(' level 2 ')).toBe('LEVEL_2');
    expect(normalizeLevelCode('Level-3')).toBe('LEVEL_3');
    expect(toConfiguration(valid({ nextLevel: 'level 2' })).scoringConfig.qualification).toEqual({
      nextLevel: 'LEVEL_2',
    });
    expect(validateTemplate(valid({ nextLevel: '2nd' })).nextLevel).toMatch(
      /starting with a letter/,
    );
    expect(validateTemplate(valid({ nextLevel: 'Level 2' })).nextLevel).toBeUndefined();
    expect(validateTemplate(valid({ nextLevel: 'A'.repeat(41) })).nextLevel).toBeDefined();
  });

  it('sends the tie-breakers in the order chosen and keeps the section overrides untouched', () => {
    const overrides = [{ position: 2, negativeMarks: 0.5 }];
    const config = toConfiguration(
      valid({
        tieBreakers: ['EARLIER_SUBMISSION', 'MORE_CORRECT'],
        multipleChoice: 'PARTIAL_MARKING',
        allowNegativeScores: true,
        scoringSections: overrides,
      }),
    ).scoringConfig;
    expect(config.tieBreakers).toEqual(['EARLIER_SUBMISSION', 'MORE_CORRECT']);
    expect(config.multipleChoice).toBe('PARTIAL_MARKING');
    expect(config.allowNegativeScores).toBe(true);
    expect(config.sections).toEqual(overrides);
  });

  it('maps backend errors on the scoring configuration to its fields', () => {
    expect(toFormField('scoringConfig.scorePrecision')).toBe('scorePrecision');
    expect(toFormField('scoringConfig.sectionMinimumPercentage')).toBe('sectionMinPercent');
    expect(toFormField('scoringConfig.qualification.nextLevel')).toBe('nextLevel');
    expect(toFormField('scoringConfig.tieBreakers.0')).toBe('tieBreakers');
  });
});

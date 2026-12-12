import { describe, expect, it } from 'vitest';

import { DEFAULT_MATERIAL_LIMITS } from '@/constants/study-materials';
import { ApiError } from '@/services/api/api-error';

import {
  checkFile,
  EMPTY_VALUES,
  isAllowedVideoUrl,
  isStaleUpdate,
  type MaterialFormValues,
  serverProblems,
  toMetadata,
  validateMaterialForm,
  videoChanged,
  visibilityChanged,
  wrapSelection,
} from './form-model';
import { readQuery, writeQuery } from './list-model';

const CONTEXT = {
  limits: { ...DEFAULT_MATERIAL_LIMITS },
  providers: ['youtube.com', 'youtu.be', 'vimeo.com'],
  material: null,
};
const valid = (changes: Partial<MaterialFormValues> = {}): MaterialFormValues => ({
  ...EMPTY_VALUES,
  title: 'Number patterns',
  type: 'PDF',
  ...changes,
});
const file = (name: string, size = 1000) => new File([new Uint8Array(size)], name);

describe('validateMaterialForm', () => {
  it('accepts a minimal draft with no content yet', () => {
    expect(validateMaterialForm(valid(), CONTEXT)).toEqual({});
  });

  it('requires a title and a type', () => {
    const errors = validateMaterialForm({ ...EMPTY_VALUES }, CONTEXT);
    expect(errors.title).toBe('Enter a title.');
    expect(errors.type).toBe('Choose the material type.');
  });

  it('needs a section before a topic', () => {
    expect(validateMaterialForm(valid({ topicId: 't-1' }), CONTEXT).topicId).toMatch(/section/);
    expect(validateMaterialForm(valid({ topicId: 't-1', sectionId: 's-1' }), CONTEXT)).toEqual({});
  });

  it('checks the visibility rule', () => {
    expect(
      validateMaterialForm(valid({ visibilityType: 'SPECIFIC_CATEGORIES' }), CONTEXT).categoryIds,
    ).toMatch(/at least one/);
    expect(
      validateMaterialForm(
        valid({ visibilityType: 'SPECIFIC_CATEGORIES', categoryIds: ['c-1'] }),
        CONTEXT,
      ),
    ).toEqual({});
    expect(
      validateMaterialForm(valid({ visibilityType: 'NON_QUALIFIED_STUDENTS' }), CONTEXT).levelId,
    ).toMatch(/level/);
    expect(
      validateMaterialForm(
        valid({ visibilityType: 'NON_QUALIFIED_STUDENTS', levelId: 'l-1' }),
        CONTEXT,
      ),
    ).toEqual({});
  });

  it('limits the article length', () => {
    const long = valid({ type: 'ARTICLE', content: 'x'.repeat(100_001) });
    expect(validateMaterialForm(long, CONTEXT).content).toMatch(/at most 100,000/);
  });

  it('only accepts an https link from an allowed provider', () => {
    const link = (videoUrl: string) => valid({ type: 'VIDEO_LINK', videoUrl });
    expect(validateMaterialForm(link('https://www.youtube.com/watch?v=abc'), CONTEXT)).toEqual({});
    expect(
      validateMaterialForm(link('http://www.youtube.com/watch?v=abc'), CONTEXT).videoUrl,
    ).toBeDefined();
    expect(validateMaterialForm(link('https://example.com/v'), CONTEXT).videoUrl).toBeDefined();
    expect(validateMaterialForm(link('javascript:alert(1)'), CONTEXT).videoUrl).toBeDefined();
    expect(isAllowedVideoUrl('https://evilyoutube.com/x', ['youtube.com'])).toBe(false);
    expect(isAllowedVideoUrl('https://user:pw@youtube.com/x', ['youtube.com'])).toBe(false);
  });

  it('prechecks the chosen file', () => {
    expect(validateMaterialForm(valid({ file: file('a.pdf') }), CONTEXT)).toEqual({});
    expect(validateMaterialForm(valid({ file: file('a.mp4') }), CONTEXT).file).toMatch(
      /not an accepted/,
    );
  });
});

describe('checkFile', () => {
  it('applies the extension and size rules of the type', () => {
    expect(checkFile(file('a.docx'), 'PDF')).toBeNull();
    expect(checkFile(file('a.png'), 'PDF')).not.toBeNull();
    expect(checkFile(file('a.png'), 'WORKSHEET')).toBeNull();
    expect(checkFile(file('a.mp4', 30 * 1024 * 1024), 'VIDEO')).toBeNull();
    expect(checkFile(file('a.mp4', 30 * 1024 * 1024), 'WORKSHEET')).not.toBeNull();
    expect(checkFile(file('a.pdf', 26 * 1024 * 1024), 'PDF')).toMatch(/limit is 25.0 MB/);
    expect(checkFile(file('a.pdf', 0), 'PDF')).toMatch(/empty/);
    expect(checkFile(file('a.pdf'), 'ARTICLE')).toMatch(/type/);
  });
});

describe('request bodies', () => {
  it('builds the metadata and drops the topic without a section', () => {
    const body = toMetadata(
      valid({ description: ' Practice ', topicId: 't-1', difficulty: 'HARD' }),
    );
    expect(body).toMatchObject({
      title: 'Number patterns',
      description: 'Practice',
      type: 'PDF',
      topicId: null,
      difficulty: 'HARD',
      downloadAllowed: true,
    });
    expect('content' in body).toBe(false);
    expect(toMetadata(valid({ type: 'ARTICLE', content: '<p>x</p>' })).content).toBe('<p>x</p>');
  });

  it('sends the visibility and video calls only when they changed', () => {
    expect(visibilityChanged(valid(), null)).toBe(false);
    expect(visibilityChanged(valid({ visibilityType: 'NON_QUALIFIED_STUDENTS' }), null)).toBe(true);
    expect(videoChanged(valid({ type: 'VIDEO_LINK', videoUrl: '' }), null)).toBe(false);
    expect(videoChanged(valid({ type: 'VIDEO_LINK', videoUrl: 'https://vimeo.com/1' }), null)).toBe(
      true,
    );
  });
});

describe('server errors', () => {
  const rejected = (
    code: string,
    status: number,
    fields: Array<{ field: string; issue: string }>,
  ) =>
    new ApiError(status === 409 ? 'conflict' : 'validation', { status, code, fieldErrors: fields });

  it('keeps 422 details against their fields and the rest in a list', () => {
    const problems = serverProblems(
      rejected('STUDY_MATERIAL_NOT_PUBLISHABLE', 422, [
        { field: 'level', issue: 'Level is required.' },
        { field: 'visibility.categoryIds', issue: 'Choose a category.' },
        { field: 'unknown', issue: 'Something else.' },
      ]),
    );
    expect(problems.fields.levelId).toBe('Level is required.');
    expect(problems.fields.categoryIds).toBe('Choose a category.');
    expect(problems.other).toEqual(['unknown: Something else.']);
  });

  it('recognises a stale update', () => {
    expect(isStaleUpdate(rejected('STUDY_MATERIAL_CONFLICT', 409, []))).toBe(true);
    expect(isStaleUpdate(rejected('STUDY_MATERIAL_TYPE_LOCKED', 409, []))).toBe(false);
  });
});

describe('article editor helper', () => {
  it('wraps the selection, or inserts a placeholder', () => {
    expect(wrapSelection('Hello world', 6, 11, '<em>', '</em>', 'x')).toEqual({
      value: 'Hello <em>world</em>',
      start: 10,
      end: 15,
    });
    expect(wrapSelection('', 0, 0, '<strong>', '</strong>', 'bold').value).toBe(
      '<strong>bold</strong>',
    );
  });
});

describe('list query', () => {
  it('round-trips filters through the URL and drops invalid values', () => {
    const params = new URLSearchParams(
      'levelId=l-1&sectionId=s-1&topicId=t-1&difficulty=EASY&type=PDF&status=DRAFT&visibility=ALL_STUDENTS&page=3&sort=title',
    );
    const query = readQuery(params);
    expect(query).toMatchObject({
      levelId: 'l-1',
      topicId: 't-1',
      page: 3,
      sort: { field: 'title', direction: 'asc' },
    });
    expect(readQuery(writeQuery(query))).toEqual(query);
    const bad = readQuery(new URLSearchParams('difficulty=X&type=Y&topicId=t-1&page=-2&sort=hack'));
    expect(bad).toMatchObject({ difficulty: null, type: null, topicId: null, page: 1 });
    expect(bad.sort).toEqual({ field: 'updatedAt', direction: 'desc' });
  });
});

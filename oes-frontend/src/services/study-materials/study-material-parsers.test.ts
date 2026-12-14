import { describe, expect, it } from 'vitest';

import { ApiError } from '@/services/api/api-error';

import {
  parseDownload,
  parseMaterial,
  parseMaterialOptions,
  parseMaterialPage,
  parseMaterialPreview,
  parseStudentMaterial,
  parseStudentMaterialPage,
} from './study-material-parsers';
import { materialListParams, studentMaterialParams } from './study-material-service';

const ROW = {
  id: 'm-1',
  title: 'Number patterns',
  description: null,
  type: 'PDF',
  level: { id: 'l-1', name: 'Level 1' },
  category: null,
  section: { id: 's-1', name: 'Numbers' },
  topic: { id: 't-1', name: 'Patterns' },
  difficulty: 'EASY',
  visibility: {
    type: 'SPECIFIC_CATEGORIES',
    categoryIds: ['c-1'],
    categories: [{ id: 'c-1', name: 'Junior' }],
  },
  downloadAllowed: false,
  status: 'PUBLISHED',
  hasSource: true,
  fileName: 'patterns.pdf',
  fileSize: 2048,
  contentType: 'application/pdf',
  externalUrl: null,
  videoProvider: null,
  publishedAt: '2026-12-10T05:00:00Z',
  updatedAt: '2026-12-11T05:00:00Z',
  createdAt: '2026-12-09T05:00:00Z',
  createdBy: { name: 'Priya Nair' },
  allowedActions: ['EDIT', 'UNPUBLISH', 'PREVIEW'],
};
const PAGINATION = { page: 1, pageSize: 20, totalItems: 1, totalPages: 1 };

describe('admin parsers', () => {
  it('reads a list row, the visibility rule and the allowed actions', () => {
    const page = parseMaterialPage({ data: [ROW], meta: { pagination: PAGINATION } });
    const item = page.items[0];
    expect(item?.title).toBe('Number patterns');
    expect(item?.visibility.categoryIds).toEqual(['c-1']);
    expect(item?.allowedActions).toEqual(['EDIT', 'UNPUBLISH', 'PREVIEW']);
    expect(item?.createdBy).toBe('Priya Nair');
    expect(item?.downloadAllowed).toBe(false);
    expect(page.page.totalItems).toBe(1);
  });

  it('reads the article body on the detail only', () => {
    const material = parseMaterial({ data: { ...ROW, type: 'ARTICLE', content: '<p>Hi</p>' } });
    expect(material.content).toBe('<p>Hi</p>');
    expect(parseMaterial({ data: ROW }).content).toBeNull();
  });

  it('accepts legacy types but rejects an unknown type or action', () => {
    expect(parseMaterial({ data: { ...ROW, type: 'LINK' } }).type).toBe('LINK');
    expect(() => parseMaterial({ data: { ...ROW, type: 'AUDIO' } })).toThrow(ApiError);
    expect(() => parseMaterial({ data: { ...ROW, allowedActions: ['DELETE'] } })).toThrow(ApiError);
  });

  it('fails on a missing status or a malformed page', () => {
    expect(() => parseMaterial({ data: { ...ROW, status: undefined } })).toThrow(ApiError);
    expect(() => parseMaterialPage({ data: [ROW] })).toThrow(ApiError);
    expect(() => parseMaterialPage({ data: 'x', meta: { pagination: PAGINATION } })).toThrow(
      ApiError,
    );
  });

  it('reads options with plain or coded lists and falls back to the documented limits', () => {
    const options = parseMaterialOptions({
      data: {
        levels: [{ id: 'l-1', name: 'Level 1' }],
        categories: [],
        sections: [{ id: 's-1', name: 'Numbers', topics: [{ id: 't-1', name: 'Patterns' }] }],
        types: ['PDF', { code: 'ARTICLE', label: 'Article' }],
        difficulties: [{ value: 'EASY' }],
        visibilityTypes: ['ALL_STUDENTS'],
        statuses: ['DRAFT'],
        videoProviders: ['youtube.com', { host: 'vimeo.com' }],
        limits: { maxFileBytes: 1000 },
      },
    });
    expect(options.sections[0]?.topics[0]?.name).toBe('Patterns');
    expect(options.types.map((item) => item.code)).toEqual(['PDF', 'ARTICLE']);
    expect(options.videoProviders).toEqual(['youtube.com', 'vimeo.com']);
    expect(options.limits.maxFileBytes).toBe(1000);
    expect(options.limits.maxVideoBytes).toBe(100 * 1024 * 1024);
    expect(options.limits.maxContentLength).toBe(100_000);
  });

  it('reads the preview', () => {
    const preview = parseMaterialPreview({
      data: {
        accessUrl: 'https://files.example.com/a',
        content: null,
        externalUrl: null,
        expiresAt: '2026-12-11T05:10:00Z',
      },
    });
    expect(preview.accessUrl).toBe('https://files.example.com/a');
  });
});

describe('student parsers', () => {
  const SUMMARY = {
    id: 'm-1',
    title: 'Number patterns',
    description: 'Practice',
    type: 'WORKSHEET',
    level: null,
    category: null,
    section: null,
    topic: null,
    difficulty: null,
    downloadAllowed: true,
    publishedAt: null,
  };

  it('reads the page with the available filters', () => {
    const page = parseStudentMaterialPage({
      data: [SUMMARY],
      meta: {
        pagination: PAGINATION,
        filters: {
          levels: [{ id: 'l-1', name: 'Level 1' }],
          categories: [],
          sections: [{ id: 's-1', name: 'Numbers', topics: [] }],
          types: ['PDF'],
          difficulties: ['EASY', 'HARD'],
        },
      },
    });
    expect(page.items[0]?.type).toBe('WORKSHEET');
    expect(page.filters.levels).toHaveLength(1);
    expect(page.filters.difficulties.map((item) => item.code)).toEqual(['EASY', 'HARD']);
  });

  it('treats absent filters as empty lists', () => {
    const page = parseStudentMaterialPage({ data: [], meta: { pagination: PAGINATION } });
    expect(page.filters.sections).toEqual([]);
  });

  it('reads the content, signed URL or link of one material', () => {
    const file = parseStudentMaterial({
      data: { ...SUMMARY, accessUrl: 'https://f.example.com/x', expiresAt: '2026-12-11T05:10:00Z' },
    });
    expect(file.accessUrl).toBe('https://f.example.com/x');
    expect(file.content).toBeNull();
    const article = parseStudentMaterial({
      data: { ...SUMMARY, type: 'ARTICLE', content: '<p>x</p>' },
    });
    expect(article.content).toBe('<p>x</p>');
    expect(() => parseStudentMaterial({ data: { ...SUMMARY, downloadAllowed: 'yes' } })).toThrow(
      ApiError,
    );
  });

  it('requires a download URL', () => {
    expect(
      parseDownload({
        data: { downloadUrl: 'https://f.example.com/d', fileName: 'a.pdf', expiresAt: null },
      }).downloadUrl,
    ).toBe('https://f.example.com/d');
    expect(() => parseDownload({ data: { fileName: 'a.pdf' } })).toThrow(ApiError);
  });
});

describe('request parameters', () => {
  it('sends only the filters that are set, with the sort and page', () => {
    expect(
      materialListParams({
        search: ' patterns ',
        levelId: 'l-1',
        categoryId: null,
        sectionId: 's-1',
        topicId: null,
        difficulty: 'EASY',
        type: null,
        status: 'DRAFT',
        visibility: null,
        page: 2,
        pageSize: 20,
        sort: { field: 'updatedAt', direction: 'desc' },
      }),
    ).toEqual({
      page: '2',
      pageSize: '20',
      sort: '-updatedAt',
      search: 'patterns',
      levelId: 'l-1',
      sectionId: 's-1',
      difficulty: 'EASY',
      status: 'DRAFT',
    });
    expect(
      studentMaterialParams({
        search: '',
        levelId: null,
        categoryId: 'c-1',
        sectionId: null,
        topicId: null,
        difficulty: null,
        type: 'PDF',
        page: 1,
        pageSize: 12,
      }),
    ).toEqual({ page: '1', pageSize: '12', categoryId: 'c-1', type: 'PDF' });
  });
});

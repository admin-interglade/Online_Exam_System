import { describe, expect, it } from 'vitest';

import {
  effectiveExportStatus,
  exportFileName,
  guardCell,
  type LevelRef,
  metricValue,
  nextLevel,
  rankSchools,
  round2,
  type SchoolFigures,
  toCsv,
} from '../../src/modules/school-performance/school-performance.rules.js';

const school = (
  name: string,
  figures: Partial<Omit<SchoolFigures, 'schoolId' | 'name'>> = {},
): SchoolFigures => ({
  schoolId: `id-${name}`,
  name,
  registered: 0,
  appeared: 0,
  results: 0,
  passed: 0,
  averageScore: null,
  qualifiers: 0,
  ...figures,
});

describe('metricValue', () => {
  it('returns null, never 0, when there is nothing to compute from', () => {
    const empty = school('Empty');
    expect(metricValue('AVERAGE_SCORE', empty).value).toBeNull();
    expect(metricValue('PASS_RATE', empty).value).toBeNull();
    expect(metricValue('QUALIFIERS', empty).value).toBeNull();
    expect(metricValue('PARTICIPATION', empty).value).toBeNull();
  });

  it('bases result metrics on results and participation on registrations', () => {
    const figures = school('A', {
      registered: 8,
      appeared: 6,
      results: 6,
      passed: 4,
      averageScore: 61.5,
      qualifiers: 0,
    });
    expect(metricValue('AVERAGE_SCORE', figures)).toEqual({
      value: 61.5,
      sampleSize: 6,
      minimumSample: 5,
    });
    expect(metricValue('PASS_RATE', figures).value).toBe(66.7);
    // Results but no qualifier is a real 0.
    expect(metricValue('QUALIFIERS', figures).value).toBe(0);
    expect(metricValue('PARTICIPATION', figures)).toEqual({
      value: 75,
      sampleSize: 8,
      minimumSample: 5,
    });
  });
});

describe('rankSchools', () => {
  it('uses competition ranking: ties share a rank and the next rank skips', () => {
    const ranked = rankSchools('PASS_RATE', [
      school('Cedar', { results: 10, passed: 5 }),
      school('Birch', { results: 6, passed: 6 }),
      school('Aspen', { results: 8, passed: 8 }),
      school('Dune', { results: 5, passed: 5 }),
    ]);
    expect(ranked.map((item) => [item.name, item.rank, item.value])).toEqual([
      // Equal values: larger sample first, then name — display order only.
      ['Aspen', 1, 100],
      ['Birch', 1, 100],
      ['Dune', 1, 100],
      ['Cedar', 4, 50],
    ]);
  });

  it('leaves small samples unranked (INSUFFICIENT_DATA) and silent schools NO_DATA', () => {
    const ranked = rankSchools('AVERAGE_SCORE', [
      school('Tiny', { results: 4, passed: 4, averageScore: 99 }),
      school('None'),
      school('Real', { results: 5, passed: 3, averageScore: 40 }),
    ]);
    expect(ranked.map((item) => [item.name, item.rank, item.status])).toEqual([
      ['Real', 1, 'RANKED'],
      ['Tiny', null, 'INSUFFICIENT_DATA'],
      ['None', null, 'NO_DATA'],
    ]);
  });

  it('ranks participation by registrations, not results', () => {
    const ranked = rankSchools('PARTICIPATION', [
      school('Few', { registered: 4, appeared: 4 }),
      school('Many', { registered: 10, appeared: 9 }),
    ]);
    expect(ranked.map((item) => [item.name, item.rank, item.value, item.status])).toEqual([
      ['Many', 1, 90, 'RANKED'],
      ['Few', null, 100, 'INSUFFICIENT_DATA'],
    ]);
  });

  it('returns an empty list for no schools', () => {
    expect(rankSchools('QUALIFIERS', [])).toEqual([]);
  });
});

describe('nextLevel', () => {
  const levels: LevelRef[] = [
    { id: '3', name: 'Level 3', sequence: 3, isActive: true },
    { id: '1', name: 'Level 1', sequence: 1, isActive: true },
    { id: '2', name: 'Level 2', sequence: 2, isActive: false },
  ];
  const level = (seq: number) => levels.find((item) => item.sequence === seq) as LevelRef;

  it('is the active level with the next higher sequence', () => {
    // Level 2 is inactive, so a Level 1 pass qualifies for Level 3.
    expect(nextLevel(level(1), levels)?.id).toBe('3');
  });

  it('is null at the top level', () => {
    expect(nextLevel(level(3), levels)).toBeNull();
  });
});

describe('formatting helpers', () => {
  it('rounds to two decimals and keeps null', () => {
    expect(round2(72.857)).toBe(72.86);
    expect(round2(null)).toBeNull();
    expect(round2(Number.NaN)).toBeNull();
  });

  it('guards cells a spreadsheet would run as formulas', () => {
    for (const value of ['=1+1', '+1', '-1', '@SUM(A1)', '\tx', '\rx']) {
      expect(guardCell(value)).toBe(`'${value}`);
    }
    expect(guardCell('Green School')).toBe('Green School');
  });

  it('writes CSV with a byte-order mark, quoting and formula guards', () => {
    const text = toCsv([
      ['School', 'Score'],
      ['Green, "North"', 72.5],
      ['=HYPERLINK("x")', null],
    ]).toString('utf8');
    expect(text).toBe('﻿School,Score\r\n"Green, ""North""",72.5\r\n"\'=HYPERLINK(""x"")",\r\n');
  });

  it('names export files without user text and expires completed files', () => {
    expect(exportFileName('HEATMAP', 'CSV', '2026-12-04')).toBe(
      'section-performance-2026-12-04.csv',
    );
    const now = new Date('2026-12-04T10:00:00Z');
    expect(effectiveExportStatus('COMPLETED', new Date('2026-12-04T09:00:00Z'), now)).toBe(
      'EXPIRED',
    );
    expect(effectiveExportStatus('COMPLETED', new Date('2026-12-04T11:00:00Z'), now)).toBe(
      'COMPLETED',
    );
    expect(effectiveExportStatus('PENDING', null, now)).toBe('PENDING');
  });
});

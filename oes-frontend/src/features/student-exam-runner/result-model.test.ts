import { describe, expect, it } from 'vitest';

import {
  barWidth,
  formatMarks,
  formatNumber,
  formatPercent,
  levelLabel,
  rankCards,
  rankOfText,
  rankText,
} from './result-model';

describe('result model', () => {
  it('shows marks with at most two decimals and no trailing zeros', () => {
    expect(formatNumber(52.5)).toBe('52.5');
    expect(formatNumber(75)).toBe('75');
    expect(formatNumber(91.4286)).toBe('91.43');
    expect(formatMarks(52.5, 70)).toBe('52.5 / 70');
    expect(formatPercent(75)).toBe('75%');
  });

  it('turns a level code into a name without hardcoding levels', () => {
    expect(levelLabel('LEVEL_2')).toBe('Level 2');
    expect(levelLabel('Senior-Round 3')).toBe('Senior Round 3');
    expect(levelLabel('')).toBe('');
  });

  it('builds the three rank cards in a fixed order, "Not ranked" when absent', () => {
    const cards = rankCards(
      { overall: 125, category: null, school: 4 },
      { overall: 1250, category: null, school: 35 },
    );
    expect(cards.map((card) => card.key)).toEqual(['overall', 'category', 'school']);
    expect(rankText(cards[0]!)).toBe('#125');
    expect(rankOfText(cards[0]!)).toBe('of 1250');
    expect(rankText(cards[1]!)).toBe('Not ranked');
    expect(rankOfText(cards[1]!)).toBeNull();
  });

  it('keeps a section bar inside its track', () => {
    expect(barWidth(55)).toBe('55%');
    expect(barWidth(-3)).toBe('0%');
    expect(barWidth(180)).toBe('100%');
  });
});

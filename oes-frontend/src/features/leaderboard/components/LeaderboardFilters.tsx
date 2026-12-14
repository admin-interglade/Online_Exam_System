import { RotateCcw } from 'lucide-react';

import { Button } from '@/components/buttons/Button';
import { Select } from '@/components/inputs/Select';
import {
  type Leaderboard,
  LEADERBOARD_SCOPES,
  type LeaderboardOptions,
  type LeaderboardQuery,
  type LeaderboardScope,
} from '@/types/leaderboard';

import { cyclesOf, levelsOf, SCOPE_FILTER, SCOPE_LABELS } from '../leaderboard-model';

import styles from '../Leaderboard.module.css';

type Patch = Partial<Omit<LeaderboardQuery, 'page'>>;

export interface LeaderboardFiltersProps {
  query: LeaderboardQuery;
  /** The filters the server applied (it resolves the defaults); shown when the query is empty. */
  applied: Leaderboard['filters'] | undefined;
  options: LeaderboardOptions | undefined;
  disabled?: boolean;
  onChange: (patch: Patch) => void;
  onReset: () => void;
}

const nameOf = (items: readonly { id: string; name: string }[], id: string | null) =>
  id === null ? 'All' : (items.find((item) => item.id === id)?.name ?? 'Selected');

/**
 * Exam cycle, level, ranking scope and the category, school and state/region filters. Values
 * come from the published leaderboards the server lists; every change refreshes the ranking
 * from page 1. Whether the student belongs to a group is decided by the server alone.
 */
export function LeaderboardFilters({
  query,
  applied,
  options,
  disabled = false,
  onChange,
  onReset,
}: LeaderboardFiltersProps) {
  const cycle = query.examCycleId ?? applied?.examCycleId ?? options?.selected?.examCycleId ?? null;
  const level = query.level ?? applied?.level ?? options?.selected?.level ?? null;
  const categoryId = query.categoryId ?? applied?.categoryId ?? null;
  const schoolId = query.schoolId ?? applied?.schoolId ?? null;
  const regionId = query.regionId ?? applied?.regionId ?? null;
  const categories = options?.categories ?? [];
  const schools = options?.schools ?? [];
  const regions = options?.regions ?? [];
  const scopes = options?.scopes ?? LEADERBOARD_SCOPES;
  const levels = levelsOf(options, cycle);
  const toOptions = (items: readonly { id: string; name: string }[]) =>
    items.map((item) => ({ value: item.id, label: item.name }));
  const grouped = SCOPE_FILTER[query.scope];

  const changeCycle = (value: string | null) => {
    if (value === null) return;
    const nextLevels = levelsOf(options, value);
    const keepLevel = nextLevels.some((item) => item.value === level);
    onChange({ examCycleId: value, level: keepLevel ? level : (nextLevels[0]?.value ?? null) });
  };

  return (
    <section className={styles.filters} aria-label="Leaderboard filters">
      <div className={styles.filterGrid}>
        <Select
          label="Exam cycle"
          options={cyclesOf(options)}
          value={cycle}
          placeholder="Latest"
          disabled={disabled}
          onChange={changeCycle}
        />
        <Select
          label="Exam level"
          options={levels}
          value={level}
          placeholder="Latest"
          disabled={disabled || levels.length === 0}
          onChange={(value) => value !== null && onChange({ examCycleId: cycle, level: value })}
        />
        <Select
          label="Ranking scope"
          options={scopes.map((scope) => ({ value: scope, label: SCOPE_LABELS[scope] }))}
          value={query.scope}
          disabled={disabled}
          onChange={(value) => onChange({ scope: (value ?? 'OVERALL') as LeaderboardScope })}
          helperText={
            grouped ? 'Your own group is used until you choose another.' : 'All ranked students.'
          }
        />
        <Select
          label="Category"
          options={toOptions(categories)}
          value={categoryId}
          placeholder="All categories"
          clearable={grouped !== 'categoryId'}
          searchable={categories.length > 8}
          disabled={disabled || categories.length === 0}
          onChange={(value) => onChange({ categoryId: value })}
        />
        {schools.length > 0 && (
          <Select
            label="School"
            options={toOptions(schools)}
            value={schoolId}
            placeholder="All schools"
            clearable={grouped !== 'schoolId'}
            searchable={schools.length > 8}
            disabled={disabled}
            onChange={(value) => onChange({ schoolId: value })}
          />
        )}
        <Select
          label="State/Region"
          options={toOptions(regions)}
          value={regionId}
          placeholder="All states/regions"
          clearable={grouped !== 'regionId'}
          searchable={regions.length > 8}
          disabled={disabled || regions.length === 0}
          onChange={(value) => onChange({ regionId: value })}
        />
      </div>
      <div className={styles.filterSummary}>
        <p aria-live="polite">
          <span className={styles.muted}>Showing: </span>
          {[
            cycle ?? 'Latest cycle',
            applied?.levelName ?? level ?? 'Latest level',
            `${SCOPE_LABELS[query.scope]} ranking`,
            `Category: ${nameOf(categories, categoryId)}`,
            ...(schools.length > 0 ? [`School: ${nameOf(schools, schoolId)}`] : []),
            `State/Region: ${nameOf(regions, regionId)}`,
          ].join(' · ')}
        </p>
        <Button
          variant="tertiary"
          size="sm"
          leadingIcon={<RotateCcw aria-hidden="true" />}
          disabled={disabled}
          onClick={onReset}
        >
          Reset filters
        </Button>
      </div>
    </section>
  );
}

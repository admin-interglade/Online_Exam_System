import { MultiSelect } from '@/components/inputs/MultiSelect';
import { RadioGroup } from '@/components/inputs/RadioGroup';
import { type FilterOption, type PublicationScope } from '@/types/result-review';

import { formatCount, SCOPE_LABELS } from '../review-model';

import styles from '../ResultReview.module.css';

interface CategoryMultiSelectProps {
  readonly categories: readonly FilterOption[] | null;
  readonly value: readonly string[];
  readonly onChange: (value: string[]) => void;
  readonly error?: string | undefined;
  readonly disabled?: boolean;
}

/** The exam's categories (with attempt counts from the server). */
export function CategoryMultiSelect({
  categories,
  value,
  onChange,
  error,
  disabled,
}: CategoryMultiSelectProps) {
  return (
    <MultiSelect
      label="Categories"
      searchable
      clearable
      placeholder={categories ? 'Choose categories' : 'Loading categories…'}
      emptyText="This exam has no categories."
      disabled={disabled === true || !categories}
      value={value}
      error={error}
      options={(categories ?? []).map((category) => ({
        value: category.id,
        label: `${category.name} (${formatCount(category.count)})`,
      }))}
      onChange={onChange}
    />
  );
}

interface PublicationScopeSelectorProps {
  readonly scope: PublicationScope;
  readonly categoryIds: readonly string[];
  readonly categories: readonly FilterOption[] | null;
  readonly onChange: (scope: PublicationScope, categoryIds: readonly string[]) => void;
  readonly categoryError?: string | undefined;
  readonly disabled?: boolean;
}

/** Publish the whole exam, or only some categories. */
export function PublicationScopeSelector({
  scope,
  categoryIds,
  categories,
  onChange,
  categoryError,
  disabled,
}: PublicationScopeSelectorProps) {
  return (
    <div className={styles.column}>
      <RadioGroup
        legend="What to publish"
        name="publication-scope"
        orientation="horizontal"
        disabled={disabled}
        value={scope}
        options={[
          { value: 'ALL', label: SCOPE_LABELS.ALL },
          { value: 'CATEGORY', label: SCOPE_LABELS.CATEGORY },
        ]}
        onChange={(value) => onChange(value === 'CATEGORY' ? 'CATEGORY' : 'ALL', categoryIds)}
      />
      {scope === 'CATEGORY' && (
        <CategoryMultiSelect
          categories={categories}
          value={categoryIds}
          error={categoryError}
          disabled={disabled}
          onChange={(value) => onChange('CATEGORY', value)}
        />
      )}
    </div>
  );
}

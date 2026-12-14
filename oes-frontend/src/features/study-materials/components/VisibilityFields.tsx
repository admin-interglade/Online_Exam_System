import { MultiSelect } from '@/components/inputs/MultiSelect';
import { RadioGroup } from '@/components/inputs/RadioGroup';
import { Toggle } from '@/components/inputs/Toggle';
import { VISIBILITY_LABEL, VISIBILITY_TYPES } from '@/constants/study-materials';
import { type MaterialOptions, type VisibilityType } from '@/types/study-materials';

import { type MaterialForm } from '../form-model';

import styles from '../StudyMaterials.module.css';

const VISIBILITY_OPTIONS = VISIBILITY_TYPES.map((value) => ({
  value,
  label: VISIBILITY_LABEL[value],
}));

/** Who sees the material, the category list for the category rule, and the download switch. */
export function VisibilityFields({
  form,
  options,
  canDownload,
  disabled,
}: {
  form: MaterialForm;
  options: MaterialOptions;
  /** False for articles and video links: they can never be downloaded. */
  canDownload: boolean;
  disabled: boolean;
}) {
  const type = form.getFieldProps('visibilityType');
  const categories = form.getFieldProps('categoryIds');
  const level = form.values.levelId;

  return (
    <div className={styles.column}>
      <RadioGroup
        legend="Who can see it"
        options={VISIBILITY_OPTIONS}
        name={type.name}
        value={type.value}
        error={type.error}
        disabled={disabled}
        helperText={
          type.value === 'NON_QUALIFIED_STUDENTS'
            ? level === null
              ? 'Choose the level above: students who have not qualified for it can see this material.'
              : 'Visible to students who have not qualified for the chosen level, including those who never attempted it.'
            : 'The school restriction, if any, still applies.'
        }
        onChange={(value) => {
          type.onChange(value as VisibilityType);
        }}
      />
      {type.value === 'SPECIFIC_CATEGORIES' && (
        <MultiSelect
          label="Categories"
          required
          options={options.categories.map((item) => ({ value: item.id, label: item.name }))}
          value={categories.value}
          error={categories.error}
          disabled={disabled}
          placeholder="Choose up to 20 categories"
          helperText="Only students in these categories can see it."
          onChange={categories.onChange}
          onBlur={categories.onBlur}
        />
      )}
      <Toggle
        label="Students may download it"
        description={
          canDownload
            ? 'When off, students can read it on the page but cannot download the file.'
            : 'Articles and video links are viewed on the page and are never downloadable.'
        }
        checked={canDownload && form.values.downloadAllowed}
        disabled={!canDownload}
        onChange={(event) => {
          form.setFieldValue('downloadAllowed', event.target.checked);
        }}
      />
    </div>
  );
}
